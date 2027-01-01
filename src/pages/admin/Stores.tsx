// 관리자: 매장 목록·이용 현황·새 매장 발급.
import { useState } from 'react'
import { Link } from 'react-router'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { adminUsers, generatePassword } from '../../lib/admin-api'
import { rpc, userError } from '../../lib/api'
import { LOGIN_ID_PATTERN, PASSWORD_MIN_LENGTH, STORE_SLUG_PATTERN, normalizeLoginId } from '../../lib/login-id'
import { staff } from '../../lib/supabase'

export interface AdminAccount {
  id: string
  /** store_operator(운영자) 또는 store_staff(직원) */
  role?: string
  login_id: string
  display_name: string
  is_active: boolean
  created_ms: number
}

/** 매장을 관리할 수 있는 계정 (직원 계정은 설정을 고칠 수 없으므로 세지 않는다) */
export const operatorsOf = (s: AdminStore): AdminAccount[] => s.accounts.filter((a) => a.role !== 'store_staff')
export const staffCount = (s: AdminStore): number => s.accounts.filter((a) => a.role === 'store_staff').length

export interface AdminStore {
  id: string
  slug: string
  name: string
  description: string
  address: string
  logo_path: string | null
  is_active: boolean
  is_listed: boolean
  storage_quota_mb: number
  created_ms: number
  accounts: AdminAccount[]
  tournaments: number
  structures: number
  designs: number
  clocks_total: number
  clocks_live: number
  events_30d: number
  last_activity_ms: number | null
}

export const loadAdminStores = () => rpc<AdminStore[]>(staff(), 'admin_stores')

export function formatWhen(ms: number | null): string {
  if (!ms) return '기록 없음'
  return new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** 발급한 계정 정보. 비밀번호는 이 창을 닫으면 다시 볼 수 없다. */
export function IssuedAccount({ loginId, password, onClose }: { loginId: string; password: string; onClose(): void }) {
  const feedback = useFeedback()
  const text = `아이디: ${loginId}\n비밀번호: ${password}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      feedback.ok('복사했습니다.')
    } catch {
      feedback.info('복사하지 못했습니다. 직접 선택해 복사해 주세요.')
    }
  }
  return (
    <Modal title="계정을 발급했습니다" onClose={onClose} footer={<><Button onClick={() => void copy()}>복사</Button><Button variant="primary" onClick={onClose}>확인</Button></>}>
      <p className="text-sm text-ink-200">아래 정보를 매장에 전달해 주세요. <strong className="text-gold-300">비밀번호는 이 창을 닫으면 다시 볼 수 없습니다.</strong></p>
      <pre className="mt-3 select-all rounded-xl border-2 border-ink-600 bg-ink-900 p-3 font-mono text-sm text-white" data-testid="issued-account">{text}</pre>
    </Modal>
  )
}

function CreateStore({ onClose, onCreated }: { onClose(): void; onCreated(loginId: string, password: string): void }) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [run, busy] = useAction()

  const slugOk = STORE_SLUG_PATTERN.test(slug)
  const idOk = LOGIN_ID_PATTERN.test(normalizeLoginId(loginId))
  const pwOk = password.length >= PASSWORD_MIN_LENGTH && password.length <= 72
  const ready = name.trim() !== '' && slugOk && idOk && pwOk

  const submit = () => run(async () => {
    if (!ready) throw userError('입력한 값을 확인해 주세요.')
    await adminUsers({ action: 'create_store', name: name.trim(), slug, login_id: normalizeLoginId(loginId), password, display_name: name.trim() })
    onCreated(normalizeLoginId(loginId), password)
  })

  return (
    <Modal
      title="새 매장 발급"
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void submit()}>매장과 계정 만들기</Button></>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <Field label="매장 이름">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus name="store_name" />
        </Field>
        <Field
          label="매장 주소 (영문)"
          hint="손님 화면의 주소가 됩니다: /s/주소 · 영문 소문자·숫자·하이픈 3~32자"
          error={slug !== '' && !slugOk ? '영문 소문자·숫자·하이픈 3~32자로 입력해 주세요.' : null}
        >
          <Input value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase())} maxLength={32} autoCapitalize="none" spellCheck={false} name="store_slug" />
        </Field>
        <Field
          label="로그인 아이디"
          hint="영문 소문자·숫자로 시작하는 3~30자 ( . _ - 사용 가능)"
          error={loginId !== '' && !idOk ? '아이디 형식이 맞지 않습니다.' : null}
        >
          <Input value={loginId} onChange={(e) => setLoginId(e.target.value)} maxLength={30} autoCapitalize="none" spellCheck={false} autoComplete="off" name="store_login_id" />
        </Field>
        <Field label="비밀번호" hint={`${PASSWORD_MIN_LENGTH}자 이상. 발급 뒤 매장에 전달해 주세요.`} error={!pwOk ? `${PASSWORD_MIN_LENGTH}자 이상 72자 이하로 입력해 주세요.` : null}>
          <div className="flex gap-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} autoComplete="off" spellCheck={false} className="font-mono" name="store_password" />
            <Button onClick={() => setPassword(generatePassword())}>새로 만들기</Button>
          </div>
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

export default function Stores() {
  const q = useQuery('admin-stores', loadAdminStores)
  const [creating, setCreating] = useState(false)
  const [issued, setIssued] = useState<{ loginId: string; password: string } | null>(null)

  const stores = q.data ?? []
  const totals = {
    stores: stores.length,
    active: stores.filter((s) => s.is_active).length,
    live: stores.reduce((sum, s) => sum + s.clocks_live, 0),
    tournaments: stores.reduce((sum, s) => sum + s.tournaments, 0),
  }

  return (
    <div>
      <PageHeader
        title="매장 관리"
        description="매장과 로그인 계정을 발급하고 이용 현황을 확인합니다."
        actions={<Button variant="primary" onClick={() => setCreating(true)}>새 매장 발급</Button>}
      />

      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : (
        <>
          <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['전체 매장', totals.stores],
              ['사용 중인 매장', totals.active],
              ['지금 진행 중인 클락', totals.live],
              ['누적 토너먼트', totals.tournaments],
            ].map(([label, value]) => (
              <div key={label} className="oh-card px-4 py-3">
                <dt className="text-xs text-ink-300">{label}</dt>
                <dd className="mt-1 font-num text-2xl font-semibold text-white">{value}</dd>
              </div>
            ))}
          </dl>

          {stores.length === 0 ? (
            <EmptyState title="아직 매장이 없습니다" description="새 매장을 발급하면 매장 운영자가 로그인해 토너먼트를 만들 수 있습니다." action={<Button variant="primary" onClick={() => setCreating(true)}>새 매장 발급</Button>} />
          ) : (
            <div className="overflow-x-auto rounded-2xl border-2 border-ink-700">
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-ink-850 text-xs text-ink-300">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">매장</th>
                    <th className="px-4 py-2.5 font-medium">상태</th>
                    <th className="px-4 py-2.5 font-medium">계정</th>
                    <th className="px-4 py-2.5 text-right font-medium">진행 중 / 전체 클락</th>
                    <th className="px-4 py-2.5 text-right font-medium">토너먼트</th>
                    <th className="px-4 py-2.5 text-right font-medium">30일 조작</th>
                    <th className="px-4 py-2.5 font-medium">마지막 활동</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-700">
                  {stores.map((s) => (
                    <tr key={s.id} className="bg-ink-900 hover:bg-ink-850" data-testid="admin-store-row">
                      <td className="px-4 py-3">
                        <Link to={`/admin/stores/${s.id}`} className="font-semibold text-white hover:text-gold-300">{s.name}</Link>
                        <div className="text-xs text-ink-400">/s/{s.slug}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={s.is_active ? 'green' : 'red'}>{s.is_active ? '사용 중' : '사용 중지'}</Badge>
                          {s.is_active && !s.is_listed && <Badge>목록 비공개</Badge>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-ink-200">
                        {operatorsOf(s).length === 0 ? <span className="text-amber-300">운영자 계정 없음</span> : operatorsOf(s).map((a) => a.login_id).join(', ')}
                        {staffCount(s) > 0 && <span className="ml-1 text-xs text-ink-400">· 직원 {staffCount(s)}명</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-num text-ink-100">{s.clocks_live} / {s.clocks_total}</td>
                      <td className="px-4 py-3 text-right font-num text-ink-100">{s.tournaments}</td>
                      <td className="px-4 py-3 text-right font-num text-ink-100">{s.events_30d}</td>
                      <td className="px-4 py-3 text-ink-300">{formatWhen(s.last_activity_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {creating && (
        <CreateStore
          onClose={() => setCreating(false)}
          onCreated={(loginId, password) => {
            setCreating(false)
            setIssued({ loginId, password })
            void q.reload()
          }}
        />
      )}
      {issued && <IssuedAccount loginId={issued.loginId} password={issued.password} onClose={() => setIssued(null)} />}
    </div>
  )
}
