// 관리자: 매장 한 곳의 정보 수정·계정 관리·이용 현황·삭제.
import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, Modal, PageHeader, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { PromoPoster, PromoViewer } from '../../components/Promo'
import { useQuery } from '../../data/hooks'
import { periodLabel, promoState, seoulDate } from '../../data/promos'
import { loadPromosOf, type PromoRow } from '../../data/store-api'
import { adminUsers, generatePassword } from '../../lib/admin-api'
import { rpc, userError } from '../../lib/api'
import { LOGIN_ID_PATTERN, PASSWORD_MIN_LENGTH, STORE_SLUG_PATTERN, normalizeLoginId } from '../../lib/login-id'
import { serverNow } from '../../lib/server-time'
import { staff } from '../../lib/supabase'
import { PROMO_STATE } from '../store/Promos'
import { IssuedAccount, formatWhen, loadAdminStores, operatorsOf, type AdminAccount, type AdminStore } from './Stores'

function AccountDialog({ storeId, account, onClose, onDone }: {
  storeId: string
  /** 있으면 비밀번호 재설정, 없으면 새 계정 */
  account: AdminAccount | null
  onClose(): void
  onDone(loginId: string, password: string): void
}) {
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [run, busy] = useAction()
  const idOk = account !== null || LOGIN_ID_PATTERN.test(normalizeLoginId(loginId))
  const pwOk = password.length >= PASSWORD_MIN_LENGTH && password.length <= 72

  const submit = () => run(async () => {
    if (!idOk || !pwOk) throw userError('입력한 값을 확인해 주세요.')
    if (account) {
      await adminUsers({ action: 'reset_password', user_id: account.id, password })
      onDone(account.login_id, password)
    } else {
      const id = normalizeLoginId(loginId)
      await adminUsers({ action: 'create_account', store_id: storeId, login_id: id, password })
      onDone(id, password)
    }
  })

  return (
    <Modal
      title={account ? `${account.login_id} 비밀번호 재설정` : '계정 추가'}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!idOk || !pwOk} onClick={() => void submit()}>{account ? '비밀번호 바꾸기' : '계정 만들기'}</Button></>}
    >
      <div className="space-y-4">
        {!account && (
          <Field label="로그인 아이디" hint="영문 소문자·숫자로 시작하는 3~30자" error={loginId !== '' && !idOk ? '아이디 형식이 맞지 않습니다.' : null}>
            <Input value={loginId} onChange={(e) => setLoginId(e.target.value)} maxLength={30} autoCapitalize="none" spellCheck={false} autoComplete="off" autoFocus />
          </Field>
        )}
        <Field label="새 비밀번호" error={!pwOk ? `${PASSWORD_MIN_LENGTH}자 이상 72자 이하로 입력해 주세요.` : null}>
          <div className="flex gap-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} autoComplete="off" spellCheck={false} className="font-mono" />
            <Button onClick={() => setPassword(generatePassword())}>새로 만들기</Button>
          </div>
        </Field>
      </div>
    </Modal>
  )
}

/** 이 매장이 올린 홍보물. 부적절한 것은 내릴 수 있다 (매장은 내려진 것을 되살릴 수 없다). */
function PromoModeration({ storeId }: { storeId: string }) {
  const feedback = useFeedback()
  const q = useQuery(`admin-promos:${storeId}`, () => loadPromosOf(storeId))
  const [preview, setPreview] = useState<PromoRow | null>(null)
  const [run, busy] = useAction()
  const today = seoulDate(serverNow())
  const rows = q.data ?? []

  const setBlocked = (p: PromoRow, blocked: boolean) => run(async () => {
    await rpc(staff(), 'admin_set_promo_blocked', { p_id: p.id, p_blocked: blocked })
    await q.reload()
    feedback.ok(blocked ? '홍보물을 내렸습니다. 손님 화면에서 사라집니다.' : '홍보물을 다시 올렸습니다.')
  })

  return (
    <Card className="p-5">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-base font-bold text-white">홍보물 <span className="ml-1 font-num text-sm font-normal text-ink-300">{rows.length}</span></h2>
        <button type="button" className="text-sm text-ink-300 underline underline-offset-2 hover:text-white" onClick={() => void q.reload()}>새로 고침</button>
      </div>
      {q.error && !q.data ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : !q.data ? <Loading /> : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-ink-600 px-4 py-6 text-center text-sm text-ink-400">이 매장이 올린 홍보물이 없습니다.</p>
      ) : (
        <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
          {rows.map((p) => {
            const meta = PROMO_STATE[promoState(p, today)]
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="admin-promo-row">
                <div className="w-12 flex-none"><PromoPoster promo={p} onOpen={() => setPreview(p)} className="rounded-md" /></div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">{p.title}</p>
                  <p className="truncate text-xs text-ink-300">{periodLabel(p) || '기간 제한 없음'}{p.link_url ? ` · ${p.link_url}` : ''}</p>
                </div>
                <Badge tone={meta.tone}>{meta.label}</Badge>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setPreview(p)}>보기</Button>
                  {p.is_blocked
                    ? <Button size="sm" disabled={busy} onClick={() => void setBlocked(p, false)}>다시 올리기</Button>
                    : <Button size="sm" variant="danger" disabled={busy} onClick={() => void setBlocked(p, true)}>내리기</Button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-ink-400">내린 홍보물은 손님 화면에 보이지 않고, 매장 화면에는 “관리자가 내림”으로 표시됩니다.</p>
      {preview && <PromoViewer promo={preview} onClose={() => setPreview(null)} />}
    </Card>
  )
}

function InfoForm({ store, onSaved }: { store: AdminStore; onSaved(): void }) {
  const feedback = useFeedback()
  const [form, setForm] = useState({
    name: store.name, slug: store.slug, description: store.description, address: store.address,
    is_active: store.is_active, is_listed: store.is_listed, storage_quota_mb: String(store.storage_quota_mb),
  })
  const [run, busy] = useAction()
  // 다른 곳에서 바뀐 값이 오면 폼도 맞춘다 (편집 중이 아닐 때)
  const signature = JSON.stringify([store.name, store.slug, store.description, store.address, store.is_active, store.is_listed, store.storage_quota_mb])
  useEffect(() => {
    setForm({
      name: store.name, slug: store.slug, description: store.description, address: store.address,
      is_active: store.is_active, is_listed: store.is_listed, storage_quota_mb: String(store.storage_quota_mb),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  const quota = Number(form.storage_quota_mb)
  const slugOk = STORE_SLUG_PATTERN.test(form.slug)
  const quotaOk = Number.isInteger(quota) && quota >= 0 && quota <= 100000
  const dirty = JSON.stringify([form.name, form.slug, form.description, form.address, form.is_active, form.is_listed, quota]) !== signature

  const save = () => run(async () => {
    if (form.name.trim() === '' || !slugOk || !quotaOk) throw userError('입력한 값을 확인해 주세요.')
    if (!form.is_active && store.is_active) {
      const sure = await feedback.confirm({
        title: '매장 사용을 중지할까요?',
        body: '이 매장의 계정은 바로 아무 작업도 할 수 없게 되고, 손님 화면에서도 매장과 게임이 사라집니다. 데이터는 지워지지 않으며 다시 켤 수 있습니다.',
        confirmLabel: '사용 중지',
        danger: true,
      })
      if (!sure) return
    }
    await rpc(staff(), 'admin_update_store', {
      p_id: store.id,
      p: { name: form.name.trim(), slug: form.slug, description: form.description, address: form.address, is_active: form.is_active, is_listed: form.is_listed, storage_quota_mb: quota },
    })
    feedback.ok('저장했습니다.')
    onSaved()
  })

  return (
    <Card className="p-5">
      <h2 className="mb-4 text-base font-bold text-white">매장 정보</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="매장 이름"><Input value={form.name} maxLength={60} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        <Field label="매장 주소 (영문)" hint="바꾸면 손님 화면의 예전 주소는 열리지 않습니다." error={!slugOk ? '영문 소문자·숫자·하이픈 3~32자' : null}>
          <Input value={form.slug} maxLength={32} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })} />
        </Field>
        <Field label="주소" className="sm:col-span-2"><Input value={form.address} maxLength={200} onChange={(e) => setForm({ ...form, address: e.target.value })} /></Field>
        <Field label="소개" className="sm:col-span-2"><Textarea value={form.description} maxLength={500} onChange={(e) => setForm({ ...form, description: e.target.value })} /></Field>
        <Field label="저장 공간 한도 (MB)" hint="로고·배경·브레이크 영상 업로드 합계" error={!quotaOk ? '0 이상의 정수로 입력해 주세요.' : null}>
          <Input type="number" inputMode="numeric" value={form.storage_quota_mb} onChange={(e) => setForm({ ...form, storage_quota_mb: e.target.value })} />
        </Field>
        <div className="space-y-3 pt-1">
          <Toggle checked={form.is_active} onChange={(v) => setForm({ ...form, is_active: v })} label="매장 사용" hint="끄면 이 매장의 계정이 바로 막히고 손님 화면에서도 사라집니다." />
          <Toggle checked={form.is_listed} onChange={(v) => setForm({ ...form, is_listed: v })} label="손님 화면 목록에 표시" hint="끄면 운영은 가능하지만 전체 목록에는 나오지 않습니다." />
        </div>
      </div>
      <div className="mt-5 flex justify-end">
        <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>저장</Button>
      </div>
    </Card>
  )
}

export default function StoreDetail() {
  const { storeId = '' } = useParams()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery('admin-stores', loadAdminStores)
  const [dialog, setDialog] = useState<{ account: AdminAccount | null } | null>(null)
  const [issued, setIssued] = useState<{ loginId: string; password: string } | null>(null)
  const [run, busy] = useAction()

  if (q.loading && !q.data) return <Loading />
  if (q.error && !q.data) return <ErrorNote message={q.error} onRetry={() => void q.reload()} />
  const store = q.data?.find((s) => s.id === storeId)
  if (!store) {
    return <ErrorNote message="매장을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다." onRetry={() => navigate('/admin')} />
  }

  const setActive = (account: AdminAccount, active: boolean) => run(async () => {
    if (!active) {
      const sure = await feedback.confirm({ title: `${account.login_id} 계정을 중지할까요?`, body: '이 계정은 바로 로그인과 모든 작업이 막힙니다. 다시 켤 수 있습니다.', confirmLabel: '계정 중지', danger: true })
      if (!sure) return
    }
    await adminUsers({ action: 'set_active', user_id: account.id, active })
    feedback.ok(active ? '계정을 다시 켰습니다.' : '계정을 중지했습니다.')
    await q.reload()
  })

  const removeAccount = (account: AdminAccount) => run(async () => {
    const sure = await feedback.confirm({ title: `${account.login_id} 계정을 삭제할까요?`, body: '계정만 지워지고 매장의 토너먼트와 기록은 그대로 남습니다. 되돌릴 수 없습니다.', confirmLabel: '계정 삭제', danger: true })
    if (!sure) return
    await adminUsers({ action: 'delete_account', user_id: account.id })
    feedback.ok('계정을 삭제했습니다.')
    await q.reload()
  })

  const removeStore = () => run(async () => {
    const sure = await feedback.confirm({
      title: '매장을 완전히 삭제할까요?',
      body: <>이 매장의 <strong className="text-red-300">계정·토너먼트·스트럭쳐·디자인·영상·운영 기록과 티켓(재고·회원·유통 기록)이 모두 지워지며 되돌릴 수 없습니다.</strong> 잠시 쉬는 것이라면 삭제 대신 “매장 사용”을 꺼 주세요.</>,
      confirmLabel: '매장 삭제',
      danger: true,
      typeToConfirm: store.slug,
    })
    if (!sure) return
    await adminUsers({ action: 'delete_store', store_id: store.id, confirm_slug: store.slug })
    feedback.ok('매장을 삭제했습니다.')
    navigate('/admin', { replace: true })
  })

  const usage: [string, string][] = [
    ['진행 중인 클락', `${store.clocks_live}개`],
    ['전체 클락', `${store.clocks_total}개`],
    ['토너먼트', `${store.tournaments}개`],
    ['스트럭쳐', `${store.structures}개`],
    ['디자인', `${store.designs}개`],
    ['최근 30일 조작', `${store.events_30d}회`],
    ['마지막 활동', formatWhen(store.last_activity_ms)],
    ['발급일', formatWhen(store.created_ms)],
  ]

  return (
    <div className="space-y-5">
      <div>
        <Link to="/admin" className="text-sm text-ink-300 hover:text-white">‹ 매장 관리</Link>
        <PageHeader
          title={store.name}
          description={<>손님 화면 주소 <a className="underline underline-offset-2 hover:text-white" href={`#/s/${store.slug}`} target="_blank" rel="noreferrer">/s/{store.slug}</a></>}
          actions={<Badge tone={store.is_active ? 'green' : 'red'}>{store.is_active ? '사용 중' : '사용 중지'}</Badge>}
        />
      </div>

      <InfoForm store={store} onSaved={() => void q.reload()} />

      <Card className="p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-bold text-white">로그인 계정</h2>
          <Button size="sm" onClick={() => setDialog({ account: null })}>계정 추가</Button>
        </div>
        {store.accounts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-ink-600 px-4 py-6 text-center text-sm text-amber-300">계정이 없어 이 매장은 로그인할 수 없습니다. 계정을 추가해 주세요.</p>
        ) : (
          <>
          {operatorsOf(store).length === 0 && <p className="mb-3 rounded-lg border border-dashed border-ink-600 px-4 py-3 text-sm text-amber-300">운영자 계정이 없습니다. 직원 계정은 설정을 고칠 수 없으니 운영자 계정을 추가해 주세요.</p>}
          <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
            {store.accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="account-row">
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-sm font-semibold text-white">{a.login_id}</span>
                  {a.display_name && <span className="ml-2 text-sm text-ink-300">{a.display_name}</span>}
                  {a.role === 'store_staff' && <span className="ml-2 align-middle"><Badge tone="blue">직원</Badge></span>}
                  <div className="text-xs text-ink-400">발급 {formatWhen(a.created_ms)}</div>
                </div>
                <Badge tone={a.is_active ? 'green' : 'red'}>{a.is_active ? '사용 중' : '중지됨'}</Badge>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => setDialog({ account: a })}>비밀번호 재설정</Button>
                  <Button size="sm" disabled={busy} onClick={() => void setActive(a, !a.is_active)}>{a.is_active ? '중지' : '다시 켜기'}</Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void removeAccount(a)}>삭제</Button>
                </div>
              </li>
            ))}
          </ul>
          </>
        )}
      </Card>

      <PromoModeration storeId={store.id} />

      <Card className="p-5">
        <h2 className="mb-3 text-base font-bold text-white">이용 현황</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
          {usage.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-ink-300">{label}</dt>
              <dd className="mt-0.5 text-sm font-semibold text-white">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card className="border-red-500/30 p-5">
        <h2 className="text-base font-bold text-red-300">매장 삭제</h2>
        <p className="mt-1 text-sm text-ink-300">매장의 모든 데이터가 지워지며 되돌릴 수 없습니다. 잠시 쉬는 것이라면 “매장 사용”을 꺼 주세요.</p>
        <Button variant="danger" className="mt-3" disabled={busy} onClick={() => void removeStore()}>이 매장 삭제</Button>
      </Card>

      {dialog && (
        <AccountDialog
          storeId={store.id}
          account={dialog.account}
          onClose={() => setDialog(null)}
          onDone={(loginId, password) => {
            setDialog(null)
            setIssued({ loginId, password })
            void q.reload()
          }}
        />
      )}
      {issued && <IssuedAccount loginId={issued.loginId} password={issued.password} onClose={() => setIssued(null)} />}
    </div>
  )
}
