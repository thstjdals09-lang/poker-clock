// 직원 계정: 운영자가 직원에게 클락 진행만 맡긴다.
// 직원은 진행 조작과 인원 집계만 할 수 있고, 설정은 보거나 고칠 수 없다 (서버가 요청마다 확인한다).
import { useState } from 'react'
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { adminUsers, generatePassword } from '../../lib/admin-api'
import { unwrap, userError } from '../../lib/api'
import { LOGIN_ID_PATTERN, PASSWORD_MIN_LENGTH, normalizeLoginId } from '../../lib/login-id'
import { staff } from '../../lib/supabase'

/** 매장당 직원 계정 수. 실제로 막는 것은 DB(…1300_staff.sql 의 users_staff_limit)이고, 이 값은 화면 안내용이라 같아야 한다. */
export const STAFF_LIMIT = 10

interface StaffRow {
  id: string
  login_id: string
  display_name: string
  is_active: boolean
  /** 최고 관리자가 중지한 계정: 운영자는 다시 켤 수 없다 */
  suspended_by_admin: boolean
  created_at: string
}

const loadStaff = async (): Promise<StaffRow[]> =>
  unwrap(await staff().from('users').select('id, login_id, display_name, is_active, suspended_by_admin, created_at').eq('role', 'store_staff').order('created_at')) as StaffRow[]

function StaffDialog({ account, onClose, onDone }: {
  /** 있으면 비밀번호 재설정, 없으면 새 직원 */
  account: StaffRow | null
  onClose(): void
  onDone(loginId: string, password: string): void
}) {
  const [loginId, setLoginId] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [run, busy] = useAction()
  const idOk = account !== null || LOGIN_ID_PATTERN.test(normalizeLoginId(loginId))
  const pwOk = password.length >= PASSWORD_MIN_LENGTH && password.length <= 72

  const submit = () => run(async () => {
    if (!idOk || !pwOk) throw userError('입력한 값을 확인해 주세요.')
    if (account) {
      await adminUsers({ action: 'staff_reset_password', user_id: account.id, password })
      onDone(account.login_id, password)
    } else {
      const id = normalizeLoginId(loginId)
      await adminUsers({ action: 'staff_create', login_id: id, password, display_name: name.trim() })
      onDone(id, password)
    }
  })

  return (
    <Modal
      title={account ? `${account.login_id} 비밀번호 재설정` : '직원 추가'}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!idOk || !pwOk} onClick={() => void submit()} data-testid="staff-submit">{account ? '비밀번호 바꾸기' : '직원 계정 만들기'}</Button></>}
    >
      <div className="space-y-4">
        {!account && (
          <>
            <Field label="로그인 아이디" hint="영문 소문자·숫자로 시작하는 3~30자. 다른 매장과도 겹칠 수 없습니다." error={loginId !== '' && !idOk ? '아이디 형식이 맞지 않습니다.' : null}>
              <Input value={loginId} onChange={(e) => setLoginId(e.target.value)} maxLength={30} autoCapitalize="none" spellCheck={false} autoComplete="off" autoFocus data-testid="staff-login-id" />
            </Field>
            <Field label="이름 (선택)" hint="운영 기록에 누가 조작했는지 이 이름과 아이디로 남습니다.">
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="off" data-testid="staff-name" />
            </Field>
          </>
        )}
        <Field label={account ? '새 비밀번호' : '비밀번호'} hint={account ? '이미 로그인해 있는 기기는 바로 끊기지 않을 수 있습니다. 바로 막아야 하면 계정을 중지해 주세요.' : undefined} error={!pwOk ? `${PASSWORD_MIN_LENGTH}자 이상 72자 이하로 입력해 주세요.` : null}>
          <div className="flex gap-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} maxLength={72} autoComplete="off" spellCheck={false} className="font-mono" data-testid="staff-password" />
            <Button onClick={() => setPassword(generatePassword())}>새로 만들기</Button>
          </div>
        </Field>
      </div>
    </Modal>
  )
}

/** 만든 직후 한 번만 보여 준다. 비밀번호는 서버에도 암호화된 값으로만 남아 다시 볼 수 없다. */
function Issued({ loginId, password, onClose }: { loginId: string; password: string; onClose(): void }) {
  const feedback = useFeedback()
  const text = `아이디 ${loginId}\n비밀번호 ${password}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      feedback.ok('복사했습니다.')
    } catch {
      feedback.info('복사하지 못했습니다. 직접 적어 두세요.')
    }
  }
  return (
    <Modal title="직원에게 전해 주세요" onClose={onClose} footer={<><Button onClick={() => void copy()}>복사</Button><Button variant="primary" onClick={onClose} data-testid="staff-issued-close">확인</Button></>}>
      <div className="space-y-3" data-testid="staff-issued">
        <dl className="grid grid-cols-[5rem_1fr] gap-y-2 rounded-xl border-2 border-ink-700 p-4 text-sm">
          <dt className="text-ink-300">아이디</dt>
          <dd className="font-mono font-semibold text-white" data-testid="staff-issued-id">{loginId}</dd>
          <dt className="text-ink-300">비밀번호</dt>
          <dd className="font-mono font-semibold break-all text-white" data-testid="staff-issued-password">{password}</dd>
        </dl>
        <p className="text-sm text-ink-300">이 창을 닫으면 비밀번호를 다시 볼 수 없습니다. 잊었을 때는 “비밀번호 재설정”으로 새로 만들어 주세요. 직원은 매장 로그인 화면에서 이 아이디로 들어옵니다.</p>
      </div>
    </Modal>
  )
}

export default function Staff() {
  const feedback = useFeedback()
  const q = useQuery('store-staff', loadStaff)
  const [dialog, setDialog] = useState<null | { account: StaffRow | null }>(null)
  const [issued, setIssued] = useState<null | { loginId: string; password: string }>(null)
  const [run, busy] = useAction()
  const list = q.data ?? []
  const full = list.length >= STAFF_LIMIT

  const setActive = (account: StaffRow, active: boolean) => run(async () => {
    if (!active) {
      const sure = await feedback.confirm({ title: `${account.login_id} 계정을 중지할까요?`, body: '이 직원은 바로 로그인과 모든 조작이 막힙니다. 다시 켤 수 있습니다. 비공개 게임의 TV 링크는 이 직원이 알고 있을 수 있으니, 필요하면 클락 조작 화면에서 링크를 새로 만들어 주세요.', confirmLabel: '계정 중지', danger: true })
      if (!sure) return
    }
    await adminUsers({ action: 'staff_set_active', user_id: account.id, active })
    feedback.ok(active ? '계정을 다시 켰습니다.' : '계정을 중지했습니다.')
    await q.reload()
  })

  const remove = (account: StaffRow) => run(async () => {
    const sure = await feedback.confirm({ title: `${account.login_id} 계정을 삭제할까요?`, body: '이 직원은 더 이상 로그인할 수 없습니다. 이 직원이 남긴 운영 기록은 그대로 남습니다. 되돌릴 수 없습니다. 비공개 게임의 TV 링크는 이 직원이 알고 있을 수 있으니, 필요하면 클락 조작 화면에서 링크를 새로 만들어 주세요.', confirmLabel: '계정 삭제', danger: true })
    if (!sure) return
    await adminUsers({ action: 'staff_delete', user_id: account.id })
    feedback.ok('계정을 삭제했습니다.')
    await q.reload()
  })

  const done = (loginId: string, password: string) => {
    setDialog(null)
    setIssued({ loginId, password })
    void q.reload()
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="직원 계정"
        description="직원에게 클락 진행만 맡길 수 있습니다. 직원은 시작·일시정지·레벨 이동·브레이크·인원 집계를 하고, 토너먼트·스트럭쳐·디자인·홍보물·매장 설정은 보거나 고칠 수 없습니다."
        actions={<Button variant="primary" disabled={full} onClick={() => setDialog({ account: null })} data-testid="staff-add">직원 추가</Button>}
      />

      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : list.length === 0 ? (
        <EmptyState
          title="직원 계정이 없습니다"
          description="매장 계정의 비밀번호를 나눠 쓰지 않아도 됩니다. 직원마다 계정을 만들어 주면 누가 조작했는지 기록에 이름이 남고, 그만둔 직원의 계정만 끌 수 있습니다."
          action={<Button variant="primary" onClick={() => setDialog({ account: null })}>직원 추가</Button>}
        />
      ) : (
        <Card className="p-5">
          <p className="mb-3 text-xs text-ink-300"><span className="font-num">{list.length}</span> / {STAFF_LIMIT}명{full && ' · 더 만들려면 쓰지 않는 계정을 삭제해 주세요.'}</p>
          <ul className="divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
            {list.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3" data-testid="staff-row">
                <div className="min-w-0 flex-1">
                  <span className="font-mono text-sm font-semibold text-white">{a.login_id}</span>
                  {a.display_name && <span className="ml-2 text-sm text-ink-300">{a.display_name}</span>}
                </div>
                <Badge tone={a.is_active ? 'green' : 'red'}>{a.is_active ? '사용 중' : a.suspended_by_admin ? '관리자가 중지' : '중지됨'}</Badge>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy} onClick={() => setDialog({ account: a })}>비밀번호 재설정</Button>
                  <Button size="sm" disabled={busy || (!a.is_active && a.suspended_by_admin)} title={!a.is_active && a.suspended_by_admin ? '최고 관리자가 중지한 계정입니다. 관리자에게 요청해 주세요.' : undefined} onClick={() => void setActive(a, !a.is_active)} data-testid="staff-toggle">{a.is_active ? '중지' : '다시 켜기'}</Button>
                  <Button size="sm" variant="danger" disabled={busy || a.suspended_by_admin} title={a.suspended_by_admin ? '최고 관리자가 중지한 계정입니다. 지우려면 관리자에게 요청해 주세요.' : undefined} onClick={() => void remove(a)} data-testid="staff-delete">삭제</Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {dialog && <StaffDialog account={dialog.account} onClose={() => setDialog(null)} onDone={done} />}
      {issued && <Issued loginId={issued.loginId} password={issued.password} onClose={() => setIssued(null)} />}
    </div>
  )
}
