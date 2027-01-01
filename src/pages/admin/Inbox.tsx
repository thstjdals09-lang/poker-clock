// 관리자 접수함: 매장 등록 신청, 홍보물 신고, 화면 오류.
import { useState } from 'react'
import { Link } from 'react-router'
import { Badge, Button, Card, EmptyState, ErrorNote, Loading, PageHeader, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { rpc } from '../../lib/api'
import { assetUrl, staff } from '../../lib/supabase'

interface Application { id: string; store_name: string; contact: string; region: string; message: string; status: 'new' | 'done' | 'rejected'; created_at: string }
interface Report {
  promo_id: string; title: string; body: string; image_path: string | null; is_blocked: boolean
  store_id: string; store_name: string; store_slug: string; count: number; latest: string
  reasons: { reason: string; detail: string; created_at: string }[]
}
interface ClientError { id: string; message: string; stack: string; path: string; agent: string; count: number; first_seen: string; last_seen: string }

const REASONS: Record<string, string> = { spam: '광고성 도배', illegal: '불법 행위 안내', wrong: '사실과 다름', adult: '선정적·불쾌', other: '그 밖' }
const STATUS: Record<Application['status'], string> = { new: '새 신청', done: '처리함', rejected: '보류' }
const when = (iso: string) => new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Seoul' })

function Applications() {
  const q = useQuery('admin-applications', () => rpc<Application[]>(staff(), 'admin_applications'))
  const feedback = useFeedback()
  const [run, busy] = useAction()
  const set = (a: Application, status: string) => run(async () => {
    if (status === 'delete') {
      const sure = await feedback.confirm({ title: `“${a.store_name}” 신청을 지울까요?`, body: '연락처와 내용이 함께 지워집니다.', confirmLabel: '지우기', danger: true })
      if (!sure) return
    }
    await rpc(staff(), 'admin_set_application', { p_id: a.id, p_status: status })
    await q.reload()
  })
  const list = q.data ?? []
  const fresh = list.filter((a) => a.status === 'new').length
  const closed = list.length - fresh
  // 한꺼번에 지우기: 끝난 것 정리, 또는 장난 신청이 쏟아졌을 때 처리 전인 것 전부
  const clear = (scope: 'closed' | 'new') => run(async () => {
    const sure = await feedback.confirm(scope === 'closed'
      ? { title: '처리가 끝난 신청을 모두 지울까요?', body: '처리함·보류로 둔 신청의 연락처와 내용이 지워집니다.', confirmLabel: '모두 지우기', danger: true }
      : { title: '처리 전인 신청을 모두 지울까요?', body: '아직 확인하지 않은 신청까지 전부 지워집니다. 장난 신청이 쏟아졌을 때만 쓰세요.', confirmLabel: '모두 지우기', danger: true })
    if (!sure) return
    await rpc<number>(staff(), 'admin_clear_applications', { p_scope: scope })
    await q.reload()
  })
  return (
    <section aria-labelledby="inbox-applications" data-testid="inbox-applications">
      <h2 id="inbox-applications" className="mb-3 text-base font-extrabold text-white">매장 등록 신청 <span className="ml-1 font-num text-ink-300">{fresh}</span></h2>
      {q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : q.loading && !q.data ? <Loading /> : list.length === 0 ? (
        <EmptyState title="들어온 신청이 없습니다" description="손님 화면 아래의 “매장 등록 신청”으로 들어온 신청이 이곳에 쌓입니다." />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map((a) => (
            <li key={a.id} className="oh-card p-4" data-testid="application">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 truncate text-base font-bold text-white">{a.store_name}</h3>
                <Badge tone={a.status === 'new' ? 'gold' : a.status === 'done' ? 'green' : 'gray'}>{STATUS[a.status]}</Badge>
                <span className="ml-auto font-num text-xs text-ink-300">{when(a.created_at)}</span>
              </div>
              <p className="mt-1.5 text-sm font-semibold break-all text-ink-100">{a.contact}{a.region ? <span className="font-normal text-ink-300"> · {a.region}</span> : null}</p>
              {a.message && <p className="mt-1.5 text-sm leading-relaxed break-words whitespace-pre-line text-ink-200">{a.message}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {a.status !== 'done' && <Button size="sm" variant="primary" disabled={busy} onClick={() => void set(a, 'done')}>처리함으로</Button>}
                {a.status === 'new' && <Button size="sm" disabled={busy} onClick={() => void set(a, 'rejected')}>보류</Button>}
                {a.status !== 'new' && <Button size="sm" disabled={busy} onClick={() => void set(a, 'new')}>새 신청으로 되돌리기</Button>}
                <Button size="sm" variant="danger" disabled={busy} onClick={() => void set(a, 'delete')}>지우기</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {closed > 0 && <Button size="sm" disabled={busy} onClick={() => void clear('closed')} data-testid="applications-clear-closed">끝난 신청 모두 지우기</Button>}
          {fresh > 5 && <Button size="sm" variant="danger" disabled={busy} onClick={() => void clear('new')} data-testid="applications-clear-new">처리 전 신청 모두 지우기</Button>}
        </div>
      )}
      <p className="mt-2 text-xs text-ink-400">매장 계정은 “매장 관리”에서 만들어 신청한 연락처로 알려 주세요. 처리가 끝난 신청은 30일 뒤에 저절로 지워집니다(한 사람은 하루 3건까지 신청할 수 있습니다).</p>
    </section>
  )
}

function Reports() {
  const q = useQuery('admin-reports', () => rpc<Report[]>(staff(), 'admin_reports'))
  const [run, busy] = useAction()
  const block = (r: Report) => run(async () => {
    await rpc(staff(), 'admin_set_promo_blocked', { p_id: r.promo_id, p_blocked: !r.is_blocked })
    await q.reload()
  })
  const close = (r: Report) => run(async () => {
    await rpc(staff(), 'admin_close_reports', { p_promo_id: r.promo_id })
    await q.reload()
  })
  const list = q.data ?? []
  return (
    <section aria-labelledby="inbox-reports" data-testid="inbox-reports">
      <h2 id="inbox-reports" className="mb-3 text-base font-extrabold text-white">홍보물 신고 <span className="ml-1 font-num text-ink-300">{list.length}</span></h2>
      {q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : q.loading && !q.data ? <Loading /> : list.length === 0 ? (
        <EmptyState title="처리할 신고가 없습니다" />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {list.map((r) => {
            const src = assetUrl('images', r.image_path)
            return (
              <li key={r.promo_id} className="oh-card p-4" data-testid="report">
                <div className="flex gap-3">
                  {src && <img src={src} alt="" className="size-20 flex-none rounded-lg border-2 border-ink-700 object-cover" />}
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="min-w-0 truncate text-base font-bold text-white">{r.title}</h3>
                      <Badge tone="red">신고 {r.count}건</Badge>
                      {r.is_blocked && <Badge>내림</Badge>}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-300"><Link to={`/admin/stores/${r.store_id}`} className="underline underline-offset-2 hover:text-white">{r.store_name}</Link> · 마지막 신고 {when(r.latest)}</p>
                    {r.body && <p className="mt-1.5 line-clamp-3 text-sm break-words whitespace-pre-line text-ink-200">{r.body}</p>}
                  </div>
                </div>
                <ul className="mt-3 space-y-1 text-sm">
                  {r.reasons.map((x, i) => (
                    <li key={i} className="flex flex-wrap gap-x-2 text-ink-100">
                      <span className="font-semibold">{REASONS[x.reason] ?? x.reason}</span>
                      {x.detail && <span className="min-w-0 break-words text-ink-300">{x.detail}</span>}
                    </li>
                  ))}
                </ul>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button size="sm" variant={r.is_blocked ? 'secondary' : 'danger'} disabled={busy} onClick={() => void block(r)} data-testid="report-block">{r.is_blocked ? '다시 보이게' : '홍보물 내리기'}</Button>
                  <Button size="sm" disabled={busy} onClick={() => void close(r)} data-testid="report-close">신고 처리 완료</Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Errors() {
  const q = useQuery('admin-errors', () => rpc<ClientError[]>(staff(), 'admin_errors'))
  const feedback = useFeedback()
  const [open, setOpen] = useState<string | null>(null)
  const [run, busy] = useAction()
  const clear = (id: string | null) => run(async () => {
    if (id === null) {
      const sure = await feedback.confirm({ title: '오류 기록을 모두 지울까요?', confirmLabel: '모두 지우기', danger: true })
      if (!sure) return
    }
    await rpc(staff(), 'admin_clear_errors', { p_id: id })
    await q.reload()
  })
  const list = q.data ?? []
  return (
    <section aria-labelledby="inbox-errors" data-testid="inbox-errors">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="inbox-errors" className="text-base font-extrabold text-white">화면 오류 <span className="ml-1 font-num text-ink-300">{list.length}</span></h2>
        {list.length > 0 && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void clear(null)}>모두 지우기</Button>}
      </div>
      {q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : q.loading && !q.data ? <Loading /> : list.length === 0 ? (
        <EmptyState title="기록된 오류가 없습니다" description="손님이나 매장의 화면에서 오류가 나면 이곳에 종류별로 쌓입니다." />
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-ink-700">
            {list.map((e) => (
              <li key={e.id} className="px-4 py-3" data-testid="client-error">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <p className="min-w-0 flex-1 basis-64 font-mono text-sm break-words text-white">{e.message}</p>
                  <Badge tone="amber">{e.count}회</Badge>
                  <span className="font-num text-xs text-ink-300">{when(e.last_seen)}</span>
                </div>
                <p className="mt-1 text-xs text-ink-300">{e.path || '주소 없음'} · {e.agent || '브라우저 모름'}</p>
                <div className="mt-2 flex gap-2">
                  {e.stack && <Button size="sm" onClick={() => setOpen(open === e.id ? null : e.id)} aria-expanded={open === e.id}>{open === e.id ? '접기' : '난 곳 보기'}</Button>}
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => void clear(e.id)}>지우기</Button>
                </div>
                {open === e.id && <pre className="mt-2 max-h-56 overflow-auto rounded-lg bg-ink-900 p-3 text-xs leading-relaxed whitespace-pre-wrap text-ink-200">{e.stack}</pre>}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </section>
  )
}

export default function Inbox() {
  // 새로 고침: 세 목록을 다시 만들어 서버에서 새로 읽는다
  const [rev, setRev] = useState(0)
  return (
    <div>
      <PageHeader
        title="접수함"
        description="매장 등록 신청, 손님이 신고한 홍보물, 화면에서 난 오류를 확인합니다."
        actions={<Button size="sm" onClick={() => setRev((n) => n + 1)} data-testid="inbox-refresh">새로 고침</Button>}
      />
      <div className="space-y-8" key={rev}>
        <Applications />
        <Reports />
        <Errors />
      </div>
    </div>
  )
}
