// 매장 정보 및 계정 설정.
import { useEffect, useRef, useState } from 'react'
import { useAuth, useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { Button, Card, Field, Input, PageHeader, Textarea, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { LINK_LABEL_MAX, LINK_LIMIT, cleanLinks, isHttpUrl, normalizeUrl } from '../../data/promos'
import type { StoreLink } from '../../data/types'
import { removeImage, uploadImage } from '../../data/store-api'
import { rpc, unwrap, userError } from '../../lib/api'
import { ACCENTS } from '../../lib/accent'
import { env } from '../../lib/env'
import { PASSWORD_MIN_LENGTH, loginEmail } from '../../lib/login-id'
import { assetUrl, passwordMatches, staff } from '../../lib/supabase'

interface Usage {
  used_bytes: number
  quota_bytes: number
}

const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes >= 10 * 1048576 ? 0 : 1)

/** 바깥 링크 편집: 이름과 주소를 한 줄씩 */
function LinksEditor({ links, onChange }: { links: StoreLink[]; onChange(next: StoreLink[]): void }) {
  const set = (index: number, patch: Partial<StoreLink>) => onChange(links.map((l, i) => (i === index ? { ...l, ...patch } : l)))
  return (
    <div className="sm:col-span-2">
      <span className="mb-1.5 block text-sm font-medium text-ink-200">바로 가기 링크 (선택)</span>
      <ul className="space-y-2">
        {links.map((l, index) => {
          const url = normalizeUrl(l.url)
          const bad = url !== '' && !isHttpUrl(url)
          return (
            <li key={index} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_auto] gap-2" data-testid="link-row">
              <Input value={l.label} maxLength={LINK_LABEL_MAX} onChange={(e) => set(index, { label: e.target.value })} placeholder="이름 (예: 인스타그램)" aria-label={`링크 ${index + 1} 이름`} />
              <Input
                value={l.url} maxLength={300} onChange={(e) => set(index, { url: e.target.value })} placeholder="https://…" aria-label={`링크 ${index + 1} 주소`}
                aria-invalid={bad || undefined} inputMode="url" autoCapitalize="none" spellCheck={false} className={bad ? 'border-red-400' : undefined}
              />
              <Button variant="ghost" onClick={() => onChange(links.filter((_, i) => i !== index))} aria-label={`링크 ${index + 1} 빼기`}>빼기</Button>
            </li>
          )
        })}
      </ul>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={links.length >= LINK_LIMIT} onClick={() => onChange([...links, { label: '', url: '' }])} data-testid="link-add">링크 추가</Button>
        <span className="text-xs text-ink-400">인스타그램, 카카오톡 채널·오픈채팅, 예약 주소 등 {LINK_LIMIT}개까지. 손님 화면의 매장 정보에 버튼으로 보입니다.</span>
      </div>
    </div>
  )
}

function StoreInfo() {
  const store = useMyStore()
  const auth = useAuth()
  const feedback = useFeedback()
  const fileRef = useRef<HTMLInputElement>(null)
  const initial = () => ({
    name: store.name, description: store.description, address: store.address, phone: store.phone ?? '', hours: store.hours ?? '',
    links: cleanLinks(store.links), is_listed: store.is_listed, logo_path: store.logo_path, accent: store.accent ?? '',
  })
  const [form, setForm] = useState(initial)
  const [run, busy] = useAction()

  // 다른 기기에서 고쳤을 때, 내가 고치는 중이 아니면 따라간다
  const baseline = JSON.stringify(initial())
  const lastBaseline = useRef(baseline)
  const dirty = JSON.stringify(form) !== baseline
  useEffect(() => {
    if (lastBaseline.current === baseline) return
    lastBaseline.current = baseline
    setForm(initial())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseline])

  const pick = (file: File | undefined) => run(async () => {
    if (!file) return
    const path = await uploadImage(store.id, file, 'store')
    // 아직 저장하지 않은 채 다시 고른 이미지는 바로 지운다
    if (form.logo_path && form.logo_path !== store.logo_path) void removeImage(form.logo_path)
    setForm((f) => ({ ...f, logo_path: path }))
  })

  const save = () => run(async () => {
    const name = form.name.trim()
    if (name === '') throw userError('매장 이름을 입력해 주세요.')
    // 비워 둔 줄은 버리고, 주소 앞부분을 빼고 적었으면 https:// 를 붙인다
    const links = form.links
      .map((l) => ({ label: l.label.trim(), url: normalizeUrl(l.url) }))
      .filter((l) => l.label !== '' || l.url !== '')
    for (const l of links) {
      if (l.label === '') throw userError('링크의 이름을 적어 주세요.')
      if (!isHttpUrl(l.url)) throw userError(`“${l.label}” 링크의 주소를 확인해 주세요. https:// 로 시작하는 주소만 쓸 수 있습니다.`)
    }
    const before = store.logo_path
    unwrap(await staff().from('stores').update({
      name, description: form.description.trim(), address: form.address.trim(), phone: form.phone.trim(), hours: form.hours.trim(), links,
      is_listed: form.is_listed, logo_path: form.logo_path, accent: form.accent,
    }).eq('id', store.id).select('id'))
    await auth.reload()
    if (before && before !== form.logo_path) void removeImage(before)
    feedback.ok('매장 정보를 저장했습니다.')
  })

  const logoUrl = assetUrl('images', form.logo_path)

  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-base font-bold text-white">매장 정보</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="매장 이름"><Input value={form.name} maxLength={60} name="store_name" onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="주소 (선택)" hint="손님 화면에서 지도 앱으로 바로 열 수 있습니다.">
          <Input value={form.address} maxLength={120} name="store_address" onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="예: 서울 강남구 테헤란로 1, 3층" />
        </Field>
        <Field label="전화 (선택)" hint="손님이 눌러서 바로 걸 수 있습니다.">
          <Input value={form.phone} maxLength={40} name="store_phone" inputMode="tel" onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="예: 02-123-4567" />
        </Field>
        <Field label="영업 시간 (선택)" hint="여러 줄로 적을 수 있습니다. 첫 줄은 전체 목록의 매장 카드에도 보입니다.">
          <Textarea value={form.hours} maxLength={300} name="store_hours" onChange={(e) => setForm({ ...form, hours: e.target.value })} className="min-h-16" placeholder={'예: 매일 18:00 ~ 04:00\n월요일 휴무'} />
        </Field>
        <Field label="매장 소개 (선택)" className="sm:col-span-2">
          <Textarea value={form.description} maxLength={500} name="store_description" onChange={(e) => setForm({ ...form, description: e.target.value })} className="min-h-16" />
        </Field>
        <LinksEditor links={form.links} onChange={(links) => setForm({ ...form, links })} />
        <Field label="매장 로고" hint="PNG · JPG · WEBP · GIF, 5MB 이하. 손님 화면의 매장 이름 옆에 보입니다." className="sm:col-span-2">
          <div className="flex flex-wrap items-center gap-3">
            {logoUrl ? <img src={logoUrl} alt="매장 로고" className="size-16 rounded-lg bg-ink-800 object-contain p-1" /> : (
              <span className="flex size-16 items-center justify-center rounded-lg border border-dashed border-ink-600 text-xs text-ink-400">없음</span>
            )}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
            <Button disabled={busy} onClick={() => fileRef.current?.click()}>{logoUrl ? '바꾸기' : '이미지 올리기'}</Button>
            {logoUrl && <Button variant="ghost" disabled={busy} onClick={() => setForm({ ...form, logo_path: null })}>빼기</Button>}
          </div>
        </Field>
      </div>
      <div data-testid="accent-field">
        <span className="mb-1.5 block text-sm font-medium text-ink-200">매장 색</span>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="매장 색">
          {ACCENTS.map((a) => (
            <button
              key={a.id}
              type="button"
              role="radio"
              aria-checked={form.accent === a.id}
              onClick={() => setForm({ ...form, accent: a.id })}
              className={cx('flex items-center gap-2 rounded-full border-2 py-1 pr-3 pl-1 text-sm font-bold', form.accent === a.id ? 'border-[color:var(--line)] bg-ink-800 text-white' : 'border-[color:var(--line-soft)] text-ink-200 hover:bg-ink-800')}
            >
              <span className="size-6 rounded-full border-2 border-[color:var(--line)]" style={{ background: a.color }} aria-hidden="true" />
              {a.label}
            </button>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-ink-400">손님 화면에서 우리 매장 칸과 매장 화면 위쪽에 이 색 띠가 보입니다.</p>
      </div>
      <Toggle
        checked={form.is_listed}
        onChange={(v) => setForm({ ...form, is_listed: v })}
        label="손님 화면의 매장 목록에 표시"
        hint="끄면 전체 매장 목록과 검색에 나오지 않습니다. 매장 주소를 아는 손님은 계속 볼 수 있습니다."
      />
      <div className="flex justify-end">
        <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()} data-testid="store-save">저장</Button>
      </div>
    </Card>
  )
}

function GuestLinks() {
  const store = useMyStore()
  const feedback = useFeedback()
  const base = `${location.origin}${location.pathname}`
  const links = [
    { label: '우리 매장 손님 화면', url: `${base}#/s/${store.slug}` },
    { label: '전체 매장 화면', url: `${base}#/` },
  ]
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      feedback.ok('주소를 복사했습니다.')
    } catch {
      feedback.info('복사하지 못했습니다. 주소를 직접 선택해 복사해 주세요.')
    }
  }
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-base font-bold text-white">손님 화면 주소</h2>
      <p className="text-sm text-ink-300">로그인 없이 볼 수 있는 주소입니다. QR 코드나 매장 안내문에 넣어 주세요. 운영 버튼은 이 화면에 나오지 않습니다.</p>
      <ul className="space-y-2">
        {links.map((l) => (
          <li key={l.url} className="flex flex-wrap items-center gap-2">
            <span className="w-36 flex-none text-sm text-ink-200">{l.label}</span>
            <input readOnly value={l.url} aria-label={l.label} onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-lg border-2 border-ink-600 bg-ink-900 px-2 font-mono text-xs text-ink-100" />
            <Button size="sm" onClick={() => void copy(l.url)}>복사</Button>
            <a href={l.url} target="_blank" rel="noreferrer" className="text-sm text-gold-300 hover:underline">열기</a>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function StorageUsage() {
  const q = useQuery('storage-usage', () => rpc<Usage | null>(staff(), 'my_storage_usage'))
  const usage = q.data
  const ratio = usage && usage.quota_bytes > 0 ? Math.min(1, usage.used_bytes / usage.quota_bytes) : 0
  return (
    <Card className="space-y-3 p-5">
      <h2 className="text-base font-bold text-white">저장 공간</h2>
      {!usage ? (
        <p className="text-sm text-ink-400">{q.error ?? '확인하는 중…'}</p>
      ) : (
        <>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(ratio * 100)} aria-label="저장 공간 사용량">
            <div className={ratio >= 0.9 ? 'h-full bg-red-400' : 'h-full bg-gold-400'} style={{ width: `${Math.max(ratio * 100, usage.used_bytes > 0 ? 1 : 0)}%` }} />
          </div>
          <p className="font-num text-sm text-ink-100" data-testid="storage-usage">{mb(usage.used_bytes)}MB / {mb(usage.quota_bytes)}MB 사용</p>
          <p className="text-xs text-ink-400">
            로고·배경·홍보물 이미지가 차지하는 용량입니다. 한도를 넘으면 새 파일을 올릴 수 없습니다. 한도는 서비스 관리자가 정합니다.
          </p>
        </>
      )}
    </Card>
  )
}

function Account() {
  const auth = useAuth()
  const feedback = useFeedback()
  const user = auth.user!
  const [name, setName] = useState(user.display_name)
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [run, busy] = useAction()

  const saveName = () => run(async () => {
    await rpc(staff(), 'update_my_profile', { p_display_name: name.trim() })
    await auth.reload()
    feedback.ok('표시 이름을 저장했습니다.')
  })

  const changePassword = () => run(async () => {
    if (next.length < PASSWORD_MIN_LENGTH || next.length > 72) throw userError(`새 비밀번호는 ${PASSWORD_MIN_LENGTH}자 이상 72자 이하로 입력해 주세요.`)
    if (next !== again) throw userError('새 비밀번호가 서로 다릅니다.')
    if (next === current) throw userError('지금 비밀번호와 다른 비밀번호를 입력해 주세요.')
    // 자리를 비운 사이 다른 사람이 바꾸지 못하게, 지금 비밀번호를 다시 확인한다
    if (!(await passwordMatches(loginEmail(user.login_id, env.loginEmailDomain), current))) throw userError('지금 비밀번호가 맞지 않습니다.')
    const { error } = await staff().auth.updateUser({ password: next })
    if (error) {
      if (/weak|at least|should be/i.test(error.message)) throw userError('비밀번호가 너무 단순합니다. 더 길게 입력해 주세요.')
      if (/same|different from the old/i.test(error.message)) throw userError('지금 비밀번호와 다른 비밀번호를 입력해 주세요.')
      throw error
    }
    setCurrent('')
    setNext('')
    setAgain('')
    feedback.ok('비밀번호를 바꿨습니다.')
  })

  return (
    <Card className="space-y-5 p-5">
      <h2 className="text-base font-bold text-white">계정</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="아이디" hint="아이디는 바꿀 수 없습니다."><Input value={user.login_id} readOnly disabled /></Field>
        <Field label="표시 이름" hint={user.role === 'store_staff' ? '운영 기록에 이 이름과 아이디가 함께 남습니다.' : '운영 기록에 누가 조작했는지 이 이름으로 남습니다.'}>
          <div className="flex gap-2">
            <Input value={name} maxLength={40} name="display_name" onChange={(e) => setName(e.target.value)} />
            <Button busy={busy} disabled={name.trim() === user.display_name} onClick={() => void saveName()}>저장</Button>
          </div>
        </Field>
      </div>
      <form
        className="space-y-4 border-t border-ink-700 pt-5"
        onSubmit={(e) => {
          e.preventDefault()
          void changePassword()
        }}
      >
        <h3 className="text-sm font-semibold text-ink-100">비밀번호 변경</h3>
        {/* 비밀번호 관리 프로그램이 어느 계정인지 알 수 있게 아이디를 함께 둔다 */}
        <input type="text" name="username" autoComplete="username" value={user.login_id} readOnly hidden />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="지금 비밀번호"><Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="새 비밀번호" hint={`${PASSWORD_MIN_LENGTH}자 이상`}><Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <Field label="새 비밀번호 확인"><Input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-400">{user.role === 'store_staff' ? '비밀번호를 잊었다면 매장 운영자에게 재설정을 요청해 주세요.' : '비밀번호를 잊었다면 서비스 관리자에게 재설정을 요청해 주세요.'}</p>
          <Button type="submit" variant="primary" busy={busy} disabled={current === '' || next === '' || again === ''} data-testid="password-save">비밀번호 변경</Button>
        </div>
      </form>
    </Card>
  )
}

export default function Settings() {
  // 직원: 매장 정보는 보거나 고칠 수 없고, 자기 이름과 비밀번호만 바꾼다
  if (!useIsOperator()) {
    return (
      <div className="space-y-5">
        <PageHeader title="내 계정" description="운영 기록에 남는 이름과 비밀번호를 바꿉니다." />
        <Account />
      </div>
    )
  }
  return (
    <div className="space-y-5">
      <PageHeader title="매장·계정 설정" description="손님에게 보이는 매장 정보와 로그인 계정을 관리합니다." />
      <StoreInfo />
      <GuestLinks />
      <StorageUsage />
      <Account />
    </div>
  )
}
