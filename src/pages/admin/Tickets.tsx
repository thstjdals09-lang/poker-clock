// 티켓 (최고 관리자): 매장 앞으로 발부·회수하고, 티켓이 어디로 움직였는지 본다.
// 티켓이 생기는 길은 여기서 하는 발부 하나뿐이다. 유통 기록은 이 화면에서만 볼 수 있다.
// 매장은 받은 재고 안에서 회원에게 티켓을 보낸다 (상금 = 게임을 붙여 보낸 것). 누가 누구에게 보냈는지는 기록에서 본다.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, cx, useAction } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { LEDGER_KINDS, ROLE_LABEL, ledgerLabel, ledgerWatch, signed, type AdminTicketMember, type LedgerRow, type TicketStoreSummary } from '../../data/ticket-model'
import { adminTicketIssue, adminTicketRevoke, loadAdminTicketMembers, loadAdminTickets, loadLedger } from '../../data/tickets'
import { messageOf } from '../../lib/api'

type Dialog = { kind: 'issue' | 'revoke'; store: TicketStoreSummary }

const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 발부 · 회수 */
function StoreDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose(): void; onDone(): void }) {
  const { kind, store } = dialog
  const [count, setCount] = useState('')
  const [memo, setMemo] = useState('')
  const [run, busy] = useAction()
  const n = Number(count)
  const valid = count.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= (kind === 'issue' ? 100000 : store.stock)
  const title = kind === 'issue' ? `${store.name} 에 티켓 발부` : `${store.name} 재고에서 회수`

  const submit = () => run(async () => {
    if (kind === 'issue') await adminTicketIssue(store.id, n, memo.trim())
    else await adminTicketRevoke(store.id, n, memo.trim())
    onDone()
  })

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant={kind === 'revoke' ? 'danger' : 'primary'} busy={busy} disabled={!valid} onClick={() => void submit()} data-testid="admin-ticket-submit">{kind === 'issue' ? '발부' : '회수'}</Button></>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void submit() }}>
        <Field label={kind === 'issue' ? '발부할 티켓 수' : '회수할 티켓 수'} hint={`지금 매장 재고 ${store.stock}장${kind === 'revoke' ? ` · 회원이 가진 ${store.held}장은 회수하지 않습니다 (매장이 보내기를 취소해야 재고로 돌아옵니다)` : ' · 매장은 이 재고 안에서만 참가를 받고 회원에게 보낼 수 있습니다'}`}>
          <Input type="number" inputMode="numeric" min={1} max={kind === 'issue' ? 100000 : store.stock} value={count} onChange={(e) => setCount(e.target.value)} data-autofocus name="ticket_count" data-testid="admin-ticket-count" />
        </Field>
        <Field label="메모 (선택)" hint="기록에 함께 남습니다.">
          <Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={200} name="ticket_memo" data-testid="admin-ticket-memo" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

/** 한 매장의 회원과 보유 티켓. 회원을 누르면 그 회원의 기록만 본다 */
function Members({ storeId, picked, onPick }: { storeId: string; picked: string | null; onPick(id: string | null, name: string): void }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])
  const q = useQuery(`admin-ticket-members:${storeId}:${query}`, () => loadAdminTicketMembers(storeId, query))
  const rows = q.data ?? []
  return (
    <div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="회원 이름으로 찾기" autoComplete="off" name="admin_member_find" className="mb-2 max-w-xs" data-testid="admin-ticket-member-find" />
      {q.loading && !q.data ? <Loading /> : q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} />
        : rows.length === 0 ? <p className="text-sm text-ink-300">{query ? '찾는 회원이 없습니다.' : '이 매장에는 아직 회원이 없습니다.'}</p>
          : <MemberGrid rows={rows} picked={picked} onPick={onPick} />}
      {rows.length >= MEMBER_LIST_MAX && <p className="mt-2 text-xs text-ink-400">티켓을 많이 가진 회원부터 {MEMBER_LIST_MAX}명까지 보여 줍니다. 이름으로 찾아 주세요.</p>}
    </div>
  )
}

/** 서버(admin_ticket_members)가 한 번에 주는 회원 수 */
const MEMBER_LIST_MAX = 200

function MemberGrid({ rows, picked, onPick }: { rows: AdminTicketMember[]; picked: string | null; onPick(id: string | null, name: string): void }) {
  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="admin-ticket-members">
      {rows.map((m) => (
        <li key={m.id}>
          <button
            type="button" onClick={() => onPick(picked === m.id ? null : m.id, m.name)} aria-pressed={picked === m.id} data-testid="admin-ticket-member"
            className={cx('w-full rounded-xl border-2 px-3 py-2 text-left', picked === m.id ? 'border-[color:var(--line)] bg-gold-400/15' : 'border-ink-700 hover:bg-ink-850')}
          >
            <span className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-sm font-bold text-white">{m.name}</span>
              <span className="flex-none font-num text-sm font-bold text-gold-300">{m.balance}장</span>
            </span>
            <span className="block truncate text-xs text-ink-300">상금 {m.won}장 · 받음 {m.sent}장 · 씀 {m.used}장{m.memo && ` · ${m.memo}`}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

export default function Tickets() {
  const q = useQuery('admin-tickets', loadAdminTickets)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [storeId, setStoreId] = useState('')
  const [kind, setKind] = useState('')
  const [member, setMember] = useState<{ id: string; name: string } | null>(null)
  const [rows, setRows] = useState<LedgerRow[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)

  const memberId = member?.id ?? null
  const read = useCallback(async (before: number | null) => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const res = await loadLedger({ storeId: storeId || null, memberId, kind: kind || null }, before)
      if (mine !== seq.current) return
      setRows((old) => (before === null ? res.rows : [...old, ...res.rows]))
      setMore(res.more)
      setError(null)
    } catch (err) {
      if (mine === seq.current) setError(messageOf(err))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [storeId, memberId, kind])

  useEffect(() => {
    void read(null)
  }, [read])

  const stores = q.data ?? []
  const totals = stores.reduce((t, s) => ({
    net: t.net + s.issued - s.revoked, stock: t.stock + s.stock, held: t.held + s.held, used: t.used + s.used,
  }), { net: 0, stock: 0, held: 0, used: 0 })
  const broken = stores.filter((s) => !s.ok)

  const done = () => {
    setDialog(null)
    void q.reload()
    void read(null)
  }

  const pickStore = (id: string) => {
    setStoreId(id)
    setMember(null)
  }

  return (
    <div>
      <PageHeader
        title="티켓"
        description="매장 앞으로 티켓을 발부하고, 티켓이 어디로 움직였는지 봅니다. 매장은 받은 재고 안에서만 참가를 받고 회원에게 티켓을 보낼 수 있습니다. 유통 기록은 이 화면에서만 볼 수 있습니다."
      />

      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : (
        <>
          <dl className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['net', '발부 (회수 뺀 것)', totals.net],
              ['stock', '매장 재고', totals.stock],
              ['held', '회원이 가진 티켓', totals.held],
              ['used', '참가에 쓰임', totals.used],
            ].map(([id, label, value]) => (
              <div key={id} className="oh-card px-4 py-3">
                <dt className="text-xs text-ink-300">{label}</dt>
                <dd className="mt-1 font-num text-2xl font-semibold text-white" data-testid={`admin-ticket-total-${id}`}>{value}</dd>
              </div>
            ))}
          </dl>

          {broken.length > 0 && (
            <div className="mb-4 rounded-xl border-2 border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert" data-testid="admin-ticket-broken">
              장부와 잔량이 맞지 않는 매장이 있습니다: {broken.map((s) => s.name).join(', ')}. 발부에서 회수를 뺀 수가 재고·회원 보유·참가에 쓰인 수의 합과 달라졌습니다.
            </div>
          )}

          {stores.length === 0 ? (
            <EmptyState title="아직 매장이 없습니다" description="매장을 발급하면 그 매장 앞으로 티켓을 발부할 수 있습니다." />
          ) : (
            <div className="overflow-x-auto rounded-2xl border-2 border-ink-700">
              <table className="w-full min-w-[900px] text-left text-sm">
                <thead className="bg-ink-850 text-xs text-ink-300">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">매장</th>
                    <th className="px-4 py-2.5 text-right font-medium">재고</th>
                    <th className="px-4 py-2.5 text-right font-medium">회원 보유</th>
                    <th className="px-4 py-2.5 text-right font-medium">참가에 쓰임</th>
                    <th className="px-4 py-2.5 text-right font-medium">회원에게 보냄 (상금 · 그 밖)</th>
                    <th className="px-4 py-2.5 text-right font-medium">최근 7일 참가 · 상금 · 그 밖 · 취소</th>
                    {/* sr-only 글자는 절대 위치라 가로 스크롤 상자 밖으로 나가 문서 폭을 늘린다: 이름표로 대신한다 */}
                    <th className="px-4 py-2.5 font-medium" aria-label="작업" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-700">
                  {stores.map((s) => (
                    <tr key={s.id} className="bg-ink-900" data-testid="admin-ticket-store" data-slug={s.slug}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-white">{s.name}</div>
                        <div className="flex flex-wrap items-center gap-1 text-xs text-ink-400">
                          회원 {s.members}명
                          {!s.is_active && <Badge tone="red">사용 중지</Badge>}
                          {!s.ok && <Badge tone="red">장부 불일치</Badge>}
                          {s.odd_prizes > 0 && <span data-testid="admin-ticket-odd"><Badge tone="amber">참가 없는 상금 {s.odd_prizes}건</Badge></span>}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right font-num font-bold text-white" data-testid="admin-ticket-stock">{s.stock}</td>
                      <td className="px-4 py-3 text-right font-num text-ink-100" data-testid="admin-ticket-held">{s.held}</td>
                      <td className="px-4 py-3 text-right font-num text-ink-100" data-testid="admin-ticket-used">{s.used}</td>
                      <td className="px-4 py-3 text-right font-num text-ink-100" data-testid="admin-ticket-given">
                        {s.prize}장 · <span className={cx(s.sent > 0 && 'font-bold text-amber-300')}>{s.sent}장</span>
                      </td>
                      <td className="px-4 py-3 text-right font-num text-ink-100">
                        {s.week_entries}건 · {s.week_prize}장 · <span className={cx(s.week_sent > 0 && 'font-bold text-amber-300')}>{s.week_sent}장</span> · <span className={cx(s.week_cancels > 0 && 'font-bold text-amber-300')}>{s.week_cancels}건</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button size="sm" variant="primary" onClick={() => setDialog({ kind: 'issue', store: s })} data-testid="admin-ticket-issue">발부</Button>
                          <Button size="sm" disabled={s.stock === 0} onClick={() => setDialog({ kind: 'revoke', store: s })} data-testid="admin-ticket-revoke">회수</Button>
                          <Button size="sm" variant="ghost" onClick={() => pickStore(s.id)} data-testid="admin-ticket-view">기록</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      <section className="mt-8" data-testid="admin-ledger">
        <h2 className="mb-3 text-lg font-extrabold text-white">유통 기록</h2>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="매장" className="w-52">
            <Select value={storeId} onChange={(e) => pickStore(e.target.value)} name="ledger_store" data-testid="admin-ledger-store">
              <option value="">모든 매장</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          <Field label="종류" className="w-52">
            <Select value={kind} onChange={(e) => setKind(e.target.value)} name="ledger_kind" data-testid="admin-ledger-kind">
              <option value="">모든 종류</option>
              {LEDGER_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </Select>
          </Field>
          <Button className="mb-5" disabled={loading} onClick={() => { void q.reload(); void read(null) }} data-testid="admin-ledger-refresh">새로 고침</Button>
          {member && (
            <span className="mb-5 flex items-center gap-2 rounded-xl border-2 border-[color:var(--line)] bg-gold-400/15 py-1 pr-1.5 pl-3 text-sm font-bold text-white" data-testid="admin-ledger-member">
              {member.name}
              <Button size="sm" onClick={() => setMember(null)}>해제</Button>
            </span>
          )}
        </div>

        {storeId && (
          <div className="mb-4">
            <p className="mb-2 text-xs text-ink-300">회원을 누르면 그 회원에게 티켓이 어떻게 들어오고 나갔는지만 봅니다.</p>
            <Members storeId={storeId} picked={memberId} onPick={(id, name) => setMember(id ? { id, name } : null)} />
          </div>
        )}

        {error && <div className="mb-3"><ErrorNote message={error} onRetry={() => void read(null)} /></div>}
        {rows.length === 0 && !loading && !error ? (
          <p className="text-sm text-ink-300" data-testid="admin-ledger-empty">기록이 없습니다.</p>
        ) : (
          <ol className="divide-y divide-ink-700 rounded-2xl border-2 border-ink-700 bg-ink-900" data-testid="admin-ledger-rows">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm" data-testid="admin-ledger-row" data-kind={r.kind}>
                <span className="w-28 flex-none font-num text-xs text-ink-300">{when(r.at_ms)}</span>
                <span className="w-36 flex-none"><Badge tone={ledgerWatch(r.kind) ? 'amber' : r.kind === 'issue' ? 'green' : 'gray'}>{ledgerLabel(r.kind)}</Badge></span>
                <span className="min-w-40 flex-1">
                  <span className="block truncate font-semibold text-white">
                    {r.store_name}{r.member_name && <> → <span className="text-gold-300">{r.member_name}</span></>}
                  </span>
                  <span className="block truncate text-xs text-ink-300">
                    {[r.tournament_name, r.memo, r.actor && `${ROLE_LABEL[r.actor_role] ?? ''} ${r.actor}`.trim()].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className="w-32 flex-none text-right font-num text-xs text-ink-300">
                  {r.stock_delta !== 0 && <>재고 <b className={cx('text-sm', r.stock_delta > 0 ? 'text-emerald-300' : 'text-red-300')}>{signed(r.stock_delta)}</b> → {r.stock_after}</>}
                </span>
                <span className="w-32 flex-none text-right font-num text-xs text-ink-300">
                  {r.member_delta !== 0 && <>회원 <b className={cx('text-sm', r.member_delta > 0 ? 'text-emerald-300' : 'text-red-300')}>{signed(r.member_delta)}</b> → {r.member_after}</>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {loading && <Loading />}
        {more && !loading && (
          <div className="mt-3 flex justify-center">
            <Button onClick={() => void read(rows[rows.length - 1]?.id ?? null)} data-testid="admin-ledger-more">더 보기</Button>
          </div>
        )}
      </section>

      {dialog && <StoreDialog dialog={dialog} onClose={() => setDialog(null)} onDone={done} />}
    </div>
  )
}
