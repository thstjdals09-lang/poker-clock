// 티켓 (최고 관리자): 매장 앞으로 발부·회수하고, 티켓이 어디로 움직였는지 본다.
// 티켓이 생기는 길은 여기서 하는 발부 하나뿐이다. 유통 기록은 이 화면에서만 볼 수 있다.
// 매장은 받은 재고 안에서 회원에게 티켓을 보낸다 (상금 = 게임을 붙여 보낸 것). 누가 누구에게 보냈는지는 기록에서 본다.
// 대회사 티켓: 대회사를 만들고 협력 매장을 정해, 그 매장들 앞으로 발부한다. 협력 매장끼리는 회원 명단을 함께 쓰고 어디서나 쓰인다.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import {
  LEDGER_KINDS, ROLE_LABEL, TICKET_ORG_NAME_MAX, ledgerLabel, ledgerWatch, signed,
  type AdminTicketMember, type LedgerRow, type TicketOrgStore, type TicketOrgSummary, type TicketStoreSummary,
} from '../../data/ticket-model'
import { adminTicketIssue, adminTicketOrgPartner, adminTicketOrgSave, adminTicketRevoke, loadAdminTicketMembers, loadAdminTickets, loadLedger } from '../../data/tickets'
import { messageOf } from '../../lib/api'

/** 발부·회수할 곳: 매장 하나와 (대회사 티켓이면) 그 대회사 */
interface Dialog {
  kind: 'issue' | 'revoke'
  store: { id: string; name: string; stock: number }
  org: { id: string; name: string } | null
}

const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 발부 · 회수 */
function StoreDialog({ dialog, onClose, onDone }: { dialog: Dialog; onClose(): void; onDone(): void }) {
  const { kind, store, org } = dialog
  const [count, setCount] = useState('')
  const [memo, setMemo] = useState('')
  const [run, busy] = useAction()
  const n = Number(count)
  const valid = count.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= (kind === 'issue' ? 100000 : store.stock)
  const what = org ? `${org.name} 티켓` : '티켓'
  const title = kind === 'issue' ? `${store.name} 에 ${what} 발부` : `${store.name} 재고에서 ${what} 회수`

  const submit = () => run(async () => {
    if (kind === 'issue') await adminTicketIssue(store.id, n, memo.trim(), org?.id ?? null)
    else await adminTicketRevoke(store.id, n, memo.trim(), org?.id ?? null)
    onDone()
  })

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant={kind === 'revoke' ? 'danger' : 'primary'} busy={busy} disabled={!valid} onClick={() => void submit()} data-testid="admin-ticket-submit">{kind === 'issue' ? '발부' : '회수'}</Button></>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void submit() }}>
        <Field label={kind === 'issue' ? '발부할 티켓 수' : '회수할 티켓 수'} hint={`지금 이 매장의 ${org ? `${org.name} ` : ''}재고 ${store.stock}장${kind === 'revoke' ? ' · 회원이 가진 티켓은 회수하지 않습니다 (매장이 보내기를 취소해야 재고로 돌아옵니다)' : ' · 매장은 이 재고 안에서만 참가를 받고 회원에게 보낼 수 있습니다'}`}>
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

/** 대회사 만들기 · 이름 바꾸기 · 켜고 끄기 */
function OrgDialog({ org, onClose, onDone }: { org: TicketOrgSummary | null; onClose(): void; onDone(): void }) {
  const [name, setName] = useState(org?.name ?? '')
  const [active, setActive] = useState(org?.is_active ?? true)
  const [run, busy] = useAction()
  const clean = name.replace(/\s+/g, ' ').trim()
  const dirty = org === null || clean !== org.name || active !== org.is_active

  const save = () => run(async () => {
    await adminTicketOrgSave(org?.id ?? null, clean, active)
    onDone()
  })

  return (
    <Modal
      title={org ? '대회사 고치기' : '대회사 추가'}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={clean === '' || !dirty} onClick={() => void save()} data-testid="admin-org-save">{org ? '저장' : '추가'}</Button></>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (clean !== '' && dirty) void save() }}>
        <Field label="대회사 이름" hint="매장과 손님 화면에 “○○ 티켓”으로 보입니다.">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={TICKET_ORG_NAME_MAX} data-autofocus name="org_name" data-testid="admin-org-name" />
        </Field>
        {org && (
          <Toggle
            checked={active} onChange={setActive} label="사용"
            hint="끄면 이 티켓으로 새 참가·보내기·발부를 할 수 없습니다. 이미 등록한 참가의 취소와 남은 재고의 회수는 할 수 있고, 회원이 가진 티켓은 그대로 남습니다."
          />
        )}
        <button type="submit" hidden />
      </form>
      {!org && <p className="mt-3 text-xs leading-relaxed text-ink-400">만든 뒤 협력 매장을 넣고, 그 매장들 앞으로 티켓을 발부합니다. 대회사는 지울 수 없습니다 (기록이 이어져 있습니다): 쓰지 않으면 끕니다.</p>}
    </Modal>
  )
}

/** 한 명단의 회원과 보유 티켓 (매장의 회원, 또는 대회사의 회원). 회원을 누르면 그 회원의 기록만 본다 */
function Members({ storeId, orgId, picked, onPick }: { storeId: string | null; orgId: string | null; picked: string | null; onPick(id: string | null, name: string): void }) {
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 250)
    return () => clearTimeout(timer)
  }, [text])
  const q = useQuery(`admin-ticket-members:${orgId ?? ''}:${orgId ? '' : storeId ?? ''}:${query}`, () => loadAdminTicketMembers(storeId, query, orgId))
  const rows = q.data ?? []
  return (
    <div>
      <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="회원 이름으로 찾기" autoComplete="off" name="admin_member_find" className="mb-2 max-w-xs" data-testid="admin-ticket-member-find" />
      {q.loading && !q.data ? <Loading /> : q.error ? <ErrorNote message={q.error} onRetry={() => void q.reload()} />
        : rows.length === 0 ? <p className="text-sm text-ink-300">{query ? '찾는 회원이 없습니다.' : orgId ? '이 대회사에는 아직 회원이 없습니다.' : '이 매장에는 아직 회원이 없습니다.'}</p>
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

const th = 'px-4 py-2.5 font-medium'
const num = 'px-4 py-3 text-right font-num text-ink-100'

/** 대회사 하나: 협력 매장마다의 재고·보냄·쓰임과 발부·회수 */
function OrgCard({ org, stores, onDialog, onEdit, onView, onChange }: {
  org: TicketOrgSummary
  /** 모든 매장 (협력 매장으로 넣을 후보) */
  stores: TicketStoreSummary[]
  onDialog(dialog: Dialog): void
  onEdit(): void
  onView(): void
  onChange(): void
}) {
  const feedback = useFeedback()
  const [pick, setPick] = useState('')
  const [run, busy] = useAction()
  const partners = new Set(org.stores.filter((s) => s.partner).map((s) => s.id))
  const candidates = stores.filter((s) => !partners.has(s.id))

  const add = () => run(async () => {
    await adminTicketOrgPartner(org.id, pick, true)
    setPick('')
    onChange()
  })
  const remove = async (s: TicketOrgStore) => {
    const sure = await feedback.confirm({
      title: `${s.name} 을(를) ${org.name} 협력 매장에서 뺄까요?`,
      body: `이 매장은 ${org.name} 티켓으로 새 참가·보내기를 할 수 없게 됩니다. ${s.stock > 0 ? `남은 재고 ${s.stock}장은 그대로 남아 있으니 회수해 주세요. ` : ''}이미 등록한 참가의 취소는 계속 할 수 있고, 기록은 남습니다.`,
      confirmLabel: '협력 매장에서 빼기',
      danger: true,
    })
    if (sure) await run(async () => {
      await adminTicketOrgPartner(org.id, s.id, false)
      onChange()
    })
  }

  return (
    <Card className="p-4" data-testid="admin-org" data-name={org.name}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-base font-extrabold text-white">
            <span className="min-w-0 truncate">{org.name}</span>
            {!org.is_active && <Badge tone="red">꺼짐</Badge>}
            {!org.ok && <span data-testid="admin-org-broken"><Badge tone="red">장부 불일치</Badge></span>}
          </h3>
          <p className="mt-0.5 text-xs text-ink-300" data-testid="admin-org-sums">
            발부 <b className="font-num text-ink-100">{org.issued - org.revoked}</b>장 (회수 뺀 것) · 매장 재고 <b className="font-num text-ink-100">{org.stock}</b>장 · 회원 보유 <b className="font-num text-ink-100">{org.held}</b>장 · 참가에 쓰임 <b className="font-num text-ink-100">{org.used_stock + org.used_member}</b>장 · 회원 {org.members}명
          </p>
        </div>
        <div className="flex flex-none gap-1.5">
          <Button size="sm" onClick={onEdit} data-testid="admin-org-edit">고치기</Button>
          <Button size="sm" variant="ghost" onClick={onView} data-testid="admin-org-view">기록</Button>
        </div>
      </div>

      {org.stores.length === 0 ? (
        <p className="mt-3 text-sm text-ink-300">아직 협력 매장이 없습니다. 아래에서 매장을 넣으면 그 매장 앞으로 발부할 수 있습니다.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border-2 border-ink-700">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="bg-ink-850 text-xs text-ink-300">
              <tr>
                <th className={th}>협력 매장</th>
                <th className={cx(th, 'text-right')}>재고</th>
                <th className={cx(th, 'text-right')}>회원에게 보냄</th>
                <th className={cx(th, 'text-right')}>이 매장에서 쓰임 (카운터 · 보유 티켓)</th>
                <th className={th} aria-label="작업" />
              </tr>
            </thead>
            <tbody className="divide-y divide-ink-700">
              {org.stores.map((s) => (
                <tr key={s.id} className="bg-ink-900" data-testid="admin-org-store" data-store={s.name}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{s.name}</div>
                    <div className="flex flex-wrap items-center gap-1 text-xs text-ink-400">
                      {!s.partner && <Badge tone="amber">협력 아님 · 기록만</Badge>}
                      {!s.is_active && <Badge tone="red">사용 중지</Badge>}
                      {!s.ok && <Badge tone="red">장부 불일치</Badge>}
                    </div>
                  </td>
                  <td className={cx(num, 'font-bold text-white')} data-testid="admin-org-stock">{s.stock}</td>
                  <td className={num} data-testid="admin-org-given">{s.given}</td>
                  <td className={num} data-testid="admin-org-used">{s.used_stock} · {s.used_member}</td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {s.partner && org.is_active && <Button size="sm" variant="primary" onClick={() => onDialog({ kind: 'issue', store: s, org })} data-testid="admin-org-issue">발부</Button>}
                      <Button size="sm" disabled={s.stock === 0} onClick={() => onDialog({ kind: 'revoke', store: s, org })} data-testid="admin-org-revoke">회수</Button>
                      {s.partner && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void remove(s)} data-testid="admin-org-remove">빼기</Button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (pick) void add() }}>
        <Select value={pick} onChange={(e) => setPick(e.target.value)} className="max-w-60" aria-label={`${org.name} 협력 매장으로 넣을 매장`} name="org_partner" data-testid="admin-org-pick">
          <option value="">{candidates.length === 0 ? '넣을 매장이 없습니다' : '매장 고르기'}</option>
          {candidates.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
        <Button type="submit" size="sm" busy={busy} disabled={!pick} data-testid="admin-org-add">협력 매장으로 넣기</Button>
      </form>
    </Card>
  )
}

export default function Tickets() {
  const q = useQuery('admin-tickets', loadAdminTickets)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [orgDialog, setOrgDialog] = useState<{ org: TicketOrgSummary | null } | null>(null)
  const [storeId, setStoreId] = useState('')
  const [orgId, setOrgId] = useState('')
  const [kind, setKind] = useState('')
  const [member, setMember] = useState<{ id: string; name: string } | null>(null)
  const [rows, setRows] = useState<LedgerRow[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const ledger = useRef<HTMLElement>(null)

  const memberId = member?.id ?? null
  const read = useCallback(async (before: number | null) => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const res = await loadLedger({ storeId: storeId || null, memberId, kind: kind || null, orgId: orgId || null }, before)
      if (mine !== seq.current) return
      setRows((old) => (before === null ? res.rows : [...old, ...res.rows]))
      setMore(res.more)
      setError(null)
    } catch (err) {
      if (mine === seq.current) setError(messageOf(err))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [storeId, memberId, kind, orgId])

  useEffect(() => {
    void read(null)
  }, [read])

  const stores = q.data?.stores ?? []
  const orgs = q.data?.orgs ?? []
  const totals = stores.reduce((t, s) => ({
    net: t.net + s.issued - s.revoked, stock: t.stock + s.stock, held: t.held + s.held, used: t.used + s.used,
  }), { net: 0, stock: 0, held: 0, used: 0 })
  const broken = stores.filter((s) => !s.ok)
  const brokenOrgs = orgs.filter((o) => !o.ok)

  const refresh = () => {
    void q.reload()
    void read(null)
  }
  const done = () => {
    setDialog(null)
    setOrgDialog(null)
    refresh()
  }

  const pickStore = (id: string) => {
    setStoreId(id)
    setMember(null)
  }
  const pickOrg = (id: string) => {
    setOrgId(id)
    setMember(null)
  }
  /** 표의 "기록": 그 매장(대회사)의 기록만 보이게 거르고 기록 쪽으로 내려간다 */
  const view = (store: string, org: string) => {
    setStoreId(store)
    setOrgId(org)
    setMember(null)
    ledger.current?.scrollIntoView({ block: 'start' })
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
          <h2 className="mb-1 text-lg font-extrabold text-white">매장 티켓</h2>
          <p className="mb-3 text-xs text-ink-300">발부받은 매장에서만 쓰이는 티켓입니다.</p>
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
                    <th className={th}>매장</th>
                    <th className={cx(th, 'text-right')}>재고</th>
                    <th className={cx(th, 'text-right')}>회원 보유</th>
                    <th className={cx(th, 'text-right')}>참가에 쓰임</th>
                    <th className={cx(th, 'text-right')}>회원에게 보냄 (상금 · 그 밖)</th>
                    <th className={cx(th, 'text-right')}>최근 7일 참가 · 상금 · 그 밖 · 취소</th>
                    {/* sr-only 글자는 절대 위치라 가로 스크롤 상자 밖으로 나가 문서 폭을 늘린다: 이름표로 대신한다 */}
                    <th className={th} aria-label="작업" />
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
                      <td className={cx(num, 'font-bold text-white')} data-testid="admin-ticket-stock">{s.stock}</td>
                      <td className={num} data-testid="admin-ticket-held">{s.held}</td>
                      <td className={num} data-testid="admin-ticket-used">{s.used}</td>
                      <td className={num} data-testid="admin-ticket-given">
                        {s.prize}장 · <span className={cx(s.sent > 0 && 'font-bold text-amber-300')}>{s.sent}장</span>
                      </td>
                      <td className={num}>
                        {s.week_entries}건 · {s.week_prize}장 · <span className={cx(s.week_sent > 0 && 'font-bold text-amber-300')}>{s.week_sent}장</span> · <span className={cx(s.week_cancels > 0 && 'font-bold text-amber-300')}>{s.week_cancels}건</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <Button size="sm" variant="primary" onClick={() => setDialog({ kind: 'issue', store: s, org: null })} data-testid="admin-ticket-issue">발부</Button>
                          <Button size="sm" disabled={s.stock === 0} onClick={() => setDialog({ kind: 'revoke', store: s, org: null })} data-testid="admin-ticket-revoke">회수</Button>
                          <Button size="sm" variant="ghost" onClick={() => view(s.id, '')} data-testid="admin-ticket-view">기록</Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <section className="mt-8" data-testid="admin-orgs">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-extrabold text-white">대회사 티켓</h2>
              <Button size="sm" variant="primary" onClick={() => setOrgDialog({ org: null })} data-testid="admin-org-new">대회사 추가</Button>
            </div>
            <p className="mb-3 text-xs leading-relaxed text-ink-300">
              대회사의 협력 매장 어디서나 쓰이는 티켓입니다. 협력 매장 앞으로 발부하면, 그 매장들이 회원 명단을 함께 쓰며 서로의 게임에 받습니다.
              “회원에게 보냄”과 “보유 티켓”으로 쓰인 수를 견주면, 어느 매장이 내보낸 티켓이 어느 매장에서 쓰였는지 볼 수 있습니다.
            </p>
            {brokenOrgs.length > 0 && (
              <div className="mb-3 rounded-xl border-2 border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200" role="alert" data-testid="admin-orgs-broken">
                장부와 잔량이 맞지 않는 대회사 티켓이 있습니다: {brokenOrgs.map((o) => o.name).join(', ')}. 유통 기록을 확인해 주세요.
              </div>
            )}
            {orgs.length === 0 ? (
              <p className="rounded-xl border-2 border-dashed border-[color:var(--line-soft)] px-4 py-5 text-sm text-ink-300" data-testid="admin-orgs-empty">
                아직 대회사가 없습니다. 여러 매장에서 함께 쓰는 티켓이 필요하면 “대회사 추가”로 만들어 주세요.
              </p>
            ) : (
              <div className="space-y-3">
                {orgs.map((o) => (
                  <OrgCard
                    key={o.id} org={o} stores={stores} onDialog={setDialog} onChange={refresh}
                    onEdit={() => setOrgDialog({ org: o })} onView={() => view('', o.id)}
                  />
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <section className="mt-8 scroll-mt-20" data-testid="admin-ledger" ref={ledger}>
        <h2 className="mb-3 text-lg font-extrabold text-white">유통 기록</h2>
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <Field label="매장" className="w-52">
            <Select value={storeId} onChange={(e) => pickStore(e.target.value)} name="ledger_store" data-testid="admin-ledger-store">
              <option value="">모든 매장</option>
              {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
          </Field>
          {orgs.length > 0 && (
            <Field label="대회사 티켓" className="w-52">
              <Select value={orgId} onChange={(e) => pickOrg(e.target.value)} name="ledger_org" data-testid="admin-ledger-org">
                <option value="">모든 티켓</option>
                {orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label="종류" className="w-52">
            <Select value={kind} onChange={(e) => setKind(e.target.value)} name="ledger_kind" data-testid="admin-ledger-kind">
              <option value="">모든 종류</option>
              {LEDGER_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </Select>
          </Field>
          <Button className="mb-5" disabled={loading} onClick={refresh} data-testid="admin-ledger-refresh">새로 고침</Button>
          {member && (
            <span className="mb-5 flex items-center gap-2 rounded-xl border-2 border-[color:var(--line)] bg-gold-400/15 py-1 pr-1.5 pl-3 text-sm font-bold text-white" data-testid="admin-ledger-member">
              {member.name}
              <Button size="sm" onClick={() => setMember(null)}>해제</Button>
            </span>
          )}
        </div>

        {(storeId || orgId) && (
          <div className="mb-4">
            <p className="mb-2 text-xs text-ink-300">
              {orgId ? '이 대회사의 회원 명단입니다 (협력 매장이 함께 씁니다). ' : ''}회원을 누르면 그 회원에게 티켓이 어떻게 들어오고 나갔는지만 봅니다.
            </p>
            <Members storeId={storeId || null} orgId={orgId || null} picked={memberId} onPick={(id, name) => setMember(id ? { id, name } : null)} />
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
                    {[r.org_name && `${r.org_name} 티켓`, r.tournament_name, r.memo, r.actor && `${ROLE_LABEL[r.actor_role] ?? ''} ${r.actor}`.trim()].filter(Boolean).join(' · ')}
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
      {orgDialog && <OrgDialog org={orgDialog.org} onClose={() => setOrgDialog(null)} onDone={done} />}
    </div>
  )
}
