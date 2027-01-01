// 관리자: 서비스 전체 설정.
import { useEffect, useState } from 'react'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, Modal, PageHeader, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { adminUsers, generatePassword } from '../../lib/admin-api'
import { rpc, unwrap, userError } from '../../lib/api'
import { PASSWORD_MIN_LENGTH } from '../../lib/login-id'
import { staff } from '../../lib/supabase'

interface AdminAccount { id: string; login_id: string; display_name: string; is_active: boolean; created_at: string }

/** 최고 관리자 계정: 함께 관리할 사람을 추가하고, 비밀번호를 바꾸고, 지운다 */
function AdminAccounts() {
  const q = useQuery('admin-accounts', () => adminUsers<{ admins: AdminAccount[]; me: string }>({ action: 'list_admins' }))
  const feedback = useFeedback()
  const [run, busy] = useAction()
  // 추가 창(null 이 아니면 열림) / 비밀번호를 바꿀 계정
  const [adding, setAdding] = useState<{ login_id: string; display_name: string; password: string } | null>(null)
  const [resetting, setResetting] = useState<{ account: AdminAccount; password: string } | null>(null)
  // 만들거나 바꾼 직후에만 보여 주는 비밀번호 (다시 볼 수 없다)
  const [issued, setIssued] = useState<{ login_id: string; password: string } | null>(null)
  const list = q.data?.admins ?? []

  const create = () => run(async () => {
    if (!adding) return
    const login_id = adding.login_id.trim().toLowerCase()
    if (login_id === '') throw userError('아이디를 입력해 주세요.')
    await adminUsers({ action: 'create_admin', login_id, password: adding.password, display_name: adding.display_name.trim() })
    setIssued({ login_id, password: adding.password })
    setAdding(null)
    await q.reload()
  })
  const reset = () => run(async () => {
    if (!resetting) return
    await adminUsers({ action: 'reset_admin_password', user_id: resetting.account.id, password: resetting.password })
    setIssued({ login_id: resetting.account.login_id, password: resetting.password })
    setResetting(null)
  })
  const remove = (a: AdminAccount) => run(async () => {
    const sure = await feedback.confirm({ title: `관리자 “${a.login_id}” 계정을 지울까요?`, body: '이 계정으로는 더 이상 로그인할 수 없습니다.', confirmLabel: '지우기', danger: true })
    if (!sure) return
    await adminUsers({ action: 'delete_admin', user_id: a.id })
    await q.reload()
  })

  return (
    <Card className="mt-6 max-w-2xl p-5" data-testid="admin-accounts">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-extrabold text-white">관리자 계정</h2>
        <Button size="sm" onClick={() => setAdding({ login_id: '', display_name: '', password: generatePassword() })} data-testid="admin-add">관리자 추가</Button>
      </div>
      <p className="mt-1 text-xs text-ink-300">관리자는 모든 매장을 만들고 지울 수 있습니다. 꼭 필요한 사람만 추가해 주세요.</p>
      {q.error ? <div className="mt-3"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div> : q.loading && !q.data ? <Loading /> : (
        <ul className="mt-3 divide-y divide-ink-700 rounded-xl border-2 border-ink-700">
          {list.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5" data-testid="admin-account">
              <div className="min-w-0 flex-1 basis-40">
                <p className="truncate text-sm font-bold text-white">{a.login_id}{a.display_name ? <span className="ml-2 font-normal text-ink-300">{a.display_name}</span> : null}</p>
              </div>
              {a.id === q.data?.me && <Badge tone="gold">나</Badge>}
              <Button size="sm" disabled={busy} onClick={() => setResetting({ account: a, password: generatePassword() })}>비밀번호 바꾸기</Button>
              {a.id !== q.data?.me && <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(a)}>지우기</Button>}
            </li>
          ))}
        </ul>
      )}
      {issued && (
        <div className="mt-3 rounded-xl border-2 border-[color:var(--line)] bg-ink-800 p-3 text-sm" data-testid="admin-issued">
          <p className="font-bold text-white">{issued.login_id} 의 비밀번호</p>
          <p className="mt-1 font-mono text-base break-all text-gold-300">{issued.password}</p>
          <p className="mt-1 text-xs text-ink-300">지금만 볼 수 있습니다. 적어서 전해 준 뒤 닫아 주세요.</p>
          <Button size="sm" className="mt-2" onClick={() => setIssued(null)}>닫기</Button>
        </div>
      )}

      {adding && (
        <Modal
          title="관리자 추가"
          onClose={() => setAdding(null)}
          footer={<><Button onClick={() => setAdding(null)}>취소</Button><Button variant="primary" busy={busy} disabled={adding.password.length < PASSWORD_MIN_LENGTH} onClick={() => void create()} data-testid="admin-create">추가</Button></>}
        >
          <div className="grid gap-4">
            <Field label="아이디" hint="영문 소문자·숫자로 시작하는 3~30자">
              <Input name="admin_login_id" value={adding.login_id} maxLength={30} autoCapitalize="none" spellCheck={false} autoFocus onChange={(e) => setAdding({ ...adding, login_id: e.target.value })} />
            </Field>
            <Field label="이름 (선택)">
              <Input name="admin_display_name" value={adding.display_name} maxLength={40} onChange={(e) => setAdding({ ...adding, display_name: e.target.value })} />
            </Field>
            <Field label="비밀번호" hint={`${PASSWORD_MIN_LENGTH}자 이상. 만든 뒤 한 번만 보여 줍니다.`}>
              <Input name="admin_password" value={adding.password} maxLength={72} autoCapitalize="none" spellCheck={false} onChange={(e) => setAdding({ ...adding, password: e.target.value })} />
            </Field>
          </div>
        </Modal>
      )}
      {resetting && (
        <Modal
          title={`“${resetting.account.login_id}” 비밀번호 바꾸기`}
          onClose={() => setResetting(null)}
          footer={<><Button onClick={() => setResetting(null)}>취소</Button><Button variant="primary" busy={busy} disabled={resetting.password.length < PASSWORD_MIN_LENGTH} onClick={() => void reset()} data-testid="admin-reset">바꾸기</Button></>}
        >
          <Field label="새 비밀번호" hint={`${PASSWORD_MIN_LENGTH}자 이상. 바꾸면 예전 비밀번호로는 로그인할 수 없습니다.`}>
            <Input name="admin_new_password" value={resetting.password} maxLength={72} autoCapitalize="none" spellCheck={false} onChange={(e) => setResetting({ ...resetting, password: e.target.value })} />
          </Field>
        </Modal>
      )}
    </Card>
  )
}

interface SettingRow {
  key: string
  value: unknown
}

export default function Settings() {
  const feedback = useFeedback()
  const q = useQuery('admin-settings', async () => {
    const rows = unwrap(await staff().from('public_settings').select('key, value')) as SettingRow[]
    const map = new Map(rows.map((r) => [r.key, r.value]))
    return {
      site_name: typeof map.get('site_name') === 'string' ? (map.get('site_name') as string) : '',
      notice: typeof map.get('notice') === 'string' ? (map.get('notice') as string) : '',
      allow_video_upload: map.get('allow_video_upload') !== false,
    }
  })
  const [form, setForm] = useState({ site_name: '', notice: '', allow_video_upload: true })
  const [run, busy] = useAction()

  const loaded = q.data
  useEffect(() => {
    if (loaded) setForm(loaded)
  }, [loaded])

  if (q.loading && !loaded) return <Loading />
  if (!loaded) return <ErrorNote message={q.error ?? '설정을 불러오지 못했습니다.'} onRetry={() => void q.reload()} />

  const dirty = JSON.stringify(form) !== JSON.stringify(loaded)
  const save = () => run(async () => {
    const client = staff()
    if (form.site_name !== loaded.site_name) await rpc(client, 'admin_set_setting', { p_key: 'site_name', p_value: form.site_name.trim() })
    if (form.notice !== loaded.notice) await rpc(client, 'admin_set_setting', { p_key: 'notice', p_value: form.notice.trim() })
    if (form.allow_video_upload !== loaded.allow_video_upload) {
      await rpc(client, 'admin_set_setting', { p_key: 'allow_video_upload', p_value: form.allow_video_upload })
    }
    await q.reload()
    feedback.ok('저장했습니다.')
  })

  return (
    <div>
      <PageHeader title="서비스 설정" description="모든 매장과 손님 화면에 적용됩니다." />
      <Card className="max-w-2xl space-y-5 p-5">
        <Field label="서비스 이름" hint="손님 화면의 브라우저 탭 제목에 쓰이고, 넓은 화면에서는 로고 옆에 함께 적힙니다. OVERLAY HUNTER 그대로이거나 비워 두면 로고만 보입니다.">
          <Input value={form.site_name} maxLength={40} onChange={(e) => setForm({ ...form, site_name: e.target.value })} />
        </Field>
        <Field label="공지" hint="손님 화면(첫 화면·일정표·매장 화면) 위쪽에 표시됩니다. 비워 두면 표시하지 않습니다.">
          <Textarea value={form.notice} maxLength={300} onChange={(e) => setForm({ ...form, notice: e.target.value })} />
        </Field>
        <Toggle
          checked={form.allow_video_upload}
          onChange={(v) => setForm({ ...form, allow_video_upload: v })}
          label="매장의 브레이크 영상 업로드 허용"
          hint="끄면 새 영상 파일을 올릴 수 없습니다 (YouTube 주소 등록과 이미 올린 영상은 계속 쓸 수 있습니다). 저장 공간이 부족할 때 사용합니다."
        />
        <div className="flex justify-end">
          <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>저장</Button>
        </div>
      </Card>
      <AdminAccounts />
    </div>
  )
}
