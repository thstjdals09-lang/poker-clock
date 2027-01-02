// 참가 등록: 닉네임으로 회원을 찾아 "참가"를 누르면 티켓이 쓰이고 엔트리가 1 오른다. 끝나면 입상자에게 상금 티켓을 보낸다.
// 상금은 "회원에게 티켓 보내기"와 같은 기능이다 (이 게임을 붙여 보낸다).
// 운영자와 직원이 함께 쓴다. 상금 보내기·취소와 참가 티켓 수 정하기는 운영자만 한다 (서버가 요청마다 확인한다).
// 게임 하나는 티켓 한 종류만 받는다: 매장 티켓이거나, 이 매장이 협력 매장인 대회사의 티켓. 대회사 티켓 게임은 그 대회사의 회원 명단에서 찾는다.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, Card, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import {
  TICKET_COST_MAX, TICKET_NAME_MAX, activeEntries, cleanName, entryCount, kindLabel, kindScope, nameKey, sendRoom, signed,
  type TicketDesk as Desk, type TicketEntry, type TicketMember,
} from '../../data/ticket-model'
import {
  loadTicketDesk, searchTicketMembers, ticketEnter, ticketEntryCancel, ticketEntryLink, ticketMemberAdd, ticketSend, ticketSendCancel, ticketSetup,
} from '../../data/tickets'
import { staff } from '../../lib/supabase'

const small = 'rounded-lg border-2 border-ink-600 px-2 py-0.5 text-xs font-semibold text-ink-200 hover:bg-ink-700 disabled:opacity-30'
const clock = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })

/** 입력을 잠깐 멈췄을 때의 값 (글자마다 서버를 부르지 않는다) */
function useSettled(value: string, ms = 220): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** 회원 찾기: 이름이나 메모의 일부로. 목록에서 고르거나, 없는 이름이면 바로 새 회원으로 만든다. */
function MemberFinder({ storeId, orgId, text, onText, inputRef, children, empty }: {
  storeId: string
  /** 찾을 명단: null 이면 이 매장의 회원, 있으면 그 대회사의 회원 */
  orgId: string | null
  text: string
  onText(value: string): void
  inputRef?: React.RefObject<HTMLInputElement | null>
  /** 찾은 회원 한 줄의 오른쪽 버튼들 */
  children(member: TicketMember): React.ReactNode
  /** 같은 이름의 회원이 없을 때 목록 아래에 보이는 줄 (새 회원으로 추가). similar: 비슷한 이름의 회원이 목록에 있다 */
  empty?(name: string, similar: boolean): React.ReactNode
}) {
  const query = useSettled(cleanName(text))
  const q = useQuery(`ticket-find:${orgId ?? ''}:${query}`, () => searchTicketMembers(query, orgId), { client: staff(), topic: `ops:${storeId}`, tables: ['tickets'] })
  const members = q.data?.members ?? []
  const typed = cleanName(text)
  const settled = typed === query && !q.loading
  const exact = members.some((m) => nameKey(m.name) === nameKey(typed))

  return (
    <div>
      <Input
        ref={inputRef} value={text} onChange={(e) => onText(e.target.value)} maxLength={TICKET_NAME_MAX + 10}
        placeholder="닉네임(이름)이나 메모로 찾기" autoComplete="off" name="ticket_find" data-testid="ticket-find"
      />
      {q.error && <p className="mt-2 text-sm text-red-300" role="alert">{q.error}</p>}
      <ul className="mt-2 divide-y divide-ink-700/70" data-testid="ticket-found">
        {members.slice(0, typed ? 12 : 6).map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2" data-testid="ticket-member" data-name={m.name}>
            <span className="min-w-36 flex-1">
              <span className="block truncate text-sm font-bold text-white">{m.name}{orgId && <span className="ml-1.5 font-num text-xs font-semibold text-ink-400">#{m.no}</span>}</span>
              <span className="block truncate text-xs text-ink-300">
                보유 <b className="font-num text-ink-100" data-testid="ticket-member-balance">{m.balance}</b>장{m.memo && ` · ${m.memo}`}
              </span>
            </span>
            <span className="flex flex-none flex-wrap items-center gap-1.5">{children(m)}</span>
          </li>
        ))}
      </ul>
      {typed && settled && !exact && empty && <div className="mt-1 border-t border-ink-700/70 pt-2">{empty(typed, members.length > 0)}</div>}
      {!typed && settled && members.length === 0 && <p className="mt-1 text-xs text-ink-400">아직 회원이 없습니다. 닉네임을 적으면 바로 회원으로 추가할 수 있습니다.</p>}
    </div>
  )
}

/** 참가 티켓 수와 종류 정하기 (운영자). 종류는 이 매장이 협력 매장인 대회사가 있을 때만 고른다 */
function CostSetup({ desk, onDone }: { desk: Desk; onDone(): void }) {
  const feedback = useFeedback()
  const [cost, setCost] = useState(String(desk.ticket_cost || 1))
  const [org, setOrg] = useState(desk.org_id ?? '')
  const [run, busy] = useAction()
  useEffect(() => setCost(String(desk.ticket_cost || 1)), [desk.ticket_cost])
  useEffect(() => setOrg(desk.org_id ?? ''), [desk.org_id])
  const n = Number(cost)
  const valid = Number.isInteger(n) && n >= 1 && n <= TICKET_COST_MAX
  const same = n === desk.ticket_cost && org === (desk.org_id ?? '')
  // 지금 쓸 수 없게 된 대회사 티켓 게임이면 그 이름도 목록에 남긴다 (무엇에서 바꾸는지 보이게)
  const gone = desk.org_id !== null && !desk.kinds.some((k) => k.org_id === desk.org_id)
  const pickKind = desk.kinds.length > 0 || desk.org_id !== null
  const locked = activeEntries(desk).length > 0

  const save = (value: number) => run(async () => {
    await ticketSetup(desk.tournament_id, value, org || null)
    onDone()
  })

  const off = async () => {
    if (desk.list.length > 0 || desk.prizes.length > 0) {
      const sure = await feedback.confirm({
        title: '이 게임에서 티켓을 쓰지 않을까요?',
        body: '새 참가 등록을 받지 않습니다. 이미 등록한 참가와 상금은 그대로 남고, 취소도 계속 할 수 있습니다.',
        confirmLabel: '티켓 쓰지 않기',
      })
      if (!sure) return
    }
    await save(0)
  }

  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (valid && !same) void save(n) }}>
      {pickKind && (
        <Field label="받는 티켓" className="w-52" hint={locked ? '참가자가 있으면 바꿀 수 없습니다' : undefined}>
          <Select value={org} disabled={locked} onChange={(e) => setOrg(e.target.value)} name="ticket_kind" data-testid="ticket-kind-select">
            <option value="">매장 티켓 (이 매장에서만)</option>
            {gone && desk.org_id && <option value={desk.org_id}>{desk.org_name} 티켓 (지금 쓸 수 없음)</option>}
            {desk.kinds.map((k) => <option key={k.org_id} value={k.org_id}>{k.name} 티켓 (협력 매장 공용)</option>)}
          </Select>
        </Field>
      )}
      <Field label="참가 한 번에 쓰는 티켓" className={cx('w-44', pickKind && locked && 'mb-5')}>
        <Input type="number" inputMode="numeric" min={1} max={TICKET_COST_MAX} value={cost} onChange={(e) => setCost(e.target.value)} name="ticket_cost" data-testid="ticket-cost-input" />
      </Field>
      <Button type="submit" variant="primary" busy={busy} disabled={!valid || same} className="mb-5" data-testid="ticket-cost-save">
        {desk.ticket_cost === 0 ? '티켓 게임으로 켜기' : '바꾸기'}
      </Button>
      {desk.ticket_cost > 0 && (
        <Button disabled={busy} className="mb-5" onClick={() => void off()} data-testid="ticket-cost-off">티켓 쓰지 않기</Button>
      )}
    </form>
  )
}

/** 상금 보내기 (운영자): 이 게임을 붙여 회원에게 티켓을 보낸다 */
function PrizeDialog({ desk, entry, onClose, onDone }: { desk: Desk; entry: TicketEntry; onClose(): void; onDone(): void }) {
  const room = sendRoom(desk.stock)
  const [count, setCount] = useState('1')
  const [run, busy] = useAction()
  const n = Number(count)
  const valid = Number.isInteger(n) && n >= 1 && n <= room

  const give = () => run(async () => {
    if (entry.member_id) await ticketSend(entry.member_id, n, desk.tournament_id)
    onDone()
  })

  return (
    <Modal
      title={`${entry.name} 님에게 상금 보내기`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!valid} onClick={() => void give()} data-testid="ticket-prize-save">{valid ? `${n}장 보내기` : '보내기'}</Button></>}
    >
      <form onSubmit={(e) => { e.preventDefault(); if (valid) void give() }}>
        <Field label="상금 티켓" hint={`매장 재고 ${desk.stock}장 · 한 번에 ${room}장까지`}>
          <Input type="number" inputMode="numeric" min={1} max={Math.max(1, room)} value={count} onChange={(e) => setCount(e.target.value)} data-autofocus name="prize_count" data-testid="ticket-prize-count" />
        </Field>
      </form>
      <p className="mt-3 text-xs leading-relaxed text-ink-400">
        매장 재고에서 이 회원에게 넘어갑니다. {kindScope(desk.org_name)} 쓸 수 있고, 다른 사람에게 넘기거나 현금·물품으로 바꿀 수 없습니다. 보낸 기록은 최고 관리자가 봅니다.
        {room === 0 && ' 지금은 보낼 수 없습니다: 매장 재고가 없습니다. 최고 관리자에게 발부를 요청해 주세요.'}
      </p>
    </Modal>
  )
}

/** 비회원으로 넣은 참가에 회원 잇기 */
function LinkDialog({ storeId, orgId, entry, onClose, onDone }: { storeId: string; orgId: string | null; entry: TicketEntry; onClose(): void; onDone(): void }) {
  const feedback = useFeedback()
  const [text, setText] = useState('')
  const [run, busy] = useAction()

  const link = (member: TicketMember) => run(async () => {
    await ticketEntryLink(entry.id, member.id)
    onDone()
  })
  const addAndLink = async (name: string, similar: boolean) => {
    // 이은 것은 되돌릴 수 없으므로, 비슷한 이름의 회원이 보이는데 새로 만드는 것이면 한 번 확인한다
    if (similar) {
      const sure = await feedback.confirm({
        title: `새 회원 “${name}” 을(를) 만들까요?`,
        body: '비슷한 이름의 회원이 이미 있습니다. 다른 사람이 맞으면 새 회원으로 추가하고 이 참가에 잇습니다. 이은 뒤에는 바꿀 수 없습니다.',
        confirmLabel: '새 회원으로 잇기',
      })
      if (!sure) return
    }
    await run(async () => {
      const { member } = await ticketMemberAdd(name, '', orgId)
      await ticketEntryLink(entry.id, member.id)
      onDone()
    })
  }

  return (
    <Modal title="회원 잇기" onClose={onClose} footer={<Button onClick={onClose}>닫기</Button>}>
      <p className="mb-3 text-sm text-ink-300">{clock(entry.at_ms)} 에 비회원으로 넣은 참가입니다. 회원을 이으면 누가 참가했는지 남고, 이 줄에서 바로 상금을 보낼 수 있습니다.</p>
      <MemberFinder
        storeId={storeId} orgId={orgId} text={text} onText={setText}
        empty={(name, similar) => <Button size="sm" busy={busy} onClick={() => void addAndLink(name, similar)} data-testid="ticket-link-add">“{name}” 새 회원으로 추가하고 잇기</Button>}
      >
        {(m) => <Button size="sm" variant="primary" disabled={busy} onClick={() => void link(m)} data-testid="ticket-link-pick">이 회원</Button>}
      </MemberFinder>
    </Modal>
  )
}

export default function TicketDesk() {
  const { tournamentId = '' } = useParams()
  const store = useMyStore()
  const operator = useIsOperator()
  const feedback = useFeedback()
  const q = useQuery(`tickets:${tournamentId}`, () => loadTicketDesk(tournamentId), { client: staff(), topic: `ops:${store.id}`, tables: ['tickets', 'tournaments'] })
  const [run, busy] = useAction()
  const [text, setText] = useState('')
  const [prizeFor, setPrizeFor] = useState<TicketEntry | null>(null)
  const [linkFor, setLinkFor] = useState<TicketEntry | null>(null)
  const [showCanceled, setShowCanceled] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const desk = q.data
  const active = useMemo(() => (desk ? activeEntries(desk) : []), [desk])

  if (q.loading && desk === undefined) return <Loading />
  if (q.error && desk === undefined) return <ErrorNote message={q.error} onRetry={() => void q.reload()} />
  if (!desk) {
    return <EmptyState title="게임을 찾을 수 없습니다" description="삭제되었거나 다른 매장의 게임입니다." action={<Link to="/store/clocks"><Button>클락 실행으로</Button></Link>} />
  }

  const cost = desk.ticket_cost
  const canceled = desk.list.filter((e) => e.canceled)
  const prizes = desk.prizes.filter((p) => !p.canceled)
  const low = desk.stock < cost

  const act = (work: () => Promise<void>) => run(async () => {
    try {
      await work()
    } finally {
      await q.reload()
    }
  })

  /** 참가 등록을 마치면 다음 손님을 바로 찾을 수 있게 입력 칸을 비우고 다시 잡는다 */
  const entered = () => {
    setText('')
    input.current?.focus()
  }

  const enter = async (member: TicketMember | null, source: 'member' | 'stock') => {
    let again = false
    if (member && entryCount(desk, member.id) > 0) {
      again = await feedback.confirm({
        title: `${member.name} 님은 이미 참가했습니다`,
        body: `한 번 더 참가(리엔트리)로 넣을까요? 티켓 ${cost}장이 ${source === 'member' ? `회원이 가진 티켓에서 한 번 더 쓰입니다 (보유 ${member.balance}장 → ${member.balance - cost}장).` : '매장 재고에서 한 번 더 쓰입니다.'}`,
        confirmLabel: '한 번 더 참가',
      })
      if (!again) return
    } else if (member && source === 'member') {
      // 회원의 티켓을 쓰는 일은 되돌리기가 운영자에게만 있으므로 한 번 확인한다
      const sure = await feedback.confirm({
        title: `${member.name} 님의 티켓으로 참가할까요?`,
        body: `회원이 가진 티켓 ${cost}장을 씁니다 (보유 ${member.balance}장 → ${member.balance - cost}장).`,
        confirmLabel: '보유 티켓으로 참가',
      })
      if (!sure) return
    }
    await act(async () => {
      await ticketEnter(desk.tournament_id, member?.id ?? null, source, again)
      entered()
    })
  }

  const addAndEnter = async (name: string, similar: boolean) => {
    // 비슷한 이름의 회원이 보이는데 새로 만드는 것이면 한 번 확인한다 (목록의 회원을 고르려다 잘못 누르는 일)
    if (similar) {
      const sure = await feedback.confirm({
        title: `새 회원 “${name}” 을(를) 만들까요?`,
        body: `비슷한 이름의 회원이 이미 있습니다. 다른 사람이 맞으면 새 회원으로 추가하고 매장 재고 ${cost}장으로 참가시킵니다.`,
        confirmLabel: '새 회원으로 참가',
      })
      if (!sure) return
    }
    await act(async () => {
      const { member } = await ticketMemberAdd(name, '', desk.org_id)
      await ticketEnter(desk.tournament_id, member.id, 'stock')
      entered()
    })
  }

  const cancelEntry = async (e: TicketEntry) => {
    const sure = await feedback.confirm({
      title: `${e.name ?? '비회원'} 참가를 취소할까요?`,
      body: `티켓 ${e.cost}장이 ${e.source === 'member' ? '회원에게' : '매장 재고로'} 돌아가고 엔트리가 1 내려갑니다.`,
      confirmLabel: '참가 취소',
      danger: true,
    })
    if (sure) await act(async () => { await ticketEntryCancel(e.id) })
  }

  const cancelPrize = async (id: string, name: string, count: number) => {
    const sure = await feedback.confirm({
      title: `${name} 상금 ${count}장을 취소할까요?`,
      body: '회원이 가진 티켓에서 매장 재고로 돌아갑니다. 회원이 이미 쓴 티켓은 되돌릴 수 없습니다.',
      confirmLabel: '상금 취소',
      danger: true,
    })
    if (sure) await act(async () => { await ticketSendCancel(id) })
  }

  const header = (
    <PageHeader
      title="참가 등록"
      description={<>
        <span className="font-semibold text-ink-100">{desk.name}</span> · 엔트리 <b className="font-num" data-testid="ticket-entries">{desk.entries}</b>
        {desk.entries !== active.length && (desk.ticket_cost > 0 || active.length > 0) && <span data-testid="ticket-entries-note"> (티켓 참가 {active.length} · 클락 화면에서 손으로 바꾼 수 {signed(desk.entries - active.length)})</span>}
        {' '}· {desk.org_name ? `${desk.org_name} 재고` : '매장 재고'} <b className="font-num" data-testid="ticket-stock">{desk.stock}</b>장
      </>}
      actions={<><Link to="/store/tickets"><Button>회원·재고</Button></Link><Link to="/store/clocks"><Button>‹ 클락 실행</Button></Link></>}
    />
  )

  const off = cost === 0
  // 대회사 티켓 게임인데 지금은 그 티켓을 쓸 수 없다 (협력이 끊겼거나 대회사가 꺼졌다): 새 참가·상금은 막고 취소만 둔다
  const blocked = !desk.org_ok
  // 티켓을 끈 게임이어도 이미 등록한 참가·상금이 있으면 목록과 취소는 그대로 쓸 수 있어야 한다
  const hasRecords = desk.list.length > 0 || desk.prizes.length > 0

  return (
    <div className="space-y-4">
      {header}

      {off && (
        <Card className="p-4" data-testid="ticket-off">
          <h2 className="text-sm font-bold text-white">티켓을 쓰지 않는 게임입니다</h2>
          <p className="mt-1 mb-3 text-sm text-ink-300">
            {operator
              ? '참가 티켓 수를 정하면, 회원을 찾아 “참가”를 누를 때마다 티켓이 쓰이고 엔트리가 저절로 올라갑니다.'
              : '운영자가 참가 티켓 수를 정하면 여기서 참가를 등록할 수 있습니다.'}
          </p>
          {operator && !desk.archived && <CostSetup desk={desk} onDone={() => void q.reload()} />}
        </Card>
      )}

      {!off && <Card className="p-4" data-testid="ticket-register">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-bold text-white">
            참가 등록
            <span data-testid="ticket-kind"><Badge tone={desk.org_id ? 'gold' : 'gray'}>{kindLabel(desk.org_name)}</Badge></span>
            <span className="text-xs font-semibold text-ink-300">참가 한 번에 <b className="font-num text-gold-300" data-testid="ticket-cost">{cost}</b>장</span>
          </h2>
          <Button size="sm" busy={busy} disabled={low || desk.archived || blocked} onClick={() => void enter(null, 'stock')} data-testid="ticket-enter-anon">비회원 참가 +1</Button>
        </div>
        {desk.archived ? (
          <p className="text-sm text-amber-300">보관한 게임에는 참가를 받을 수 없습니다.</p>
        ) : blocked ? (
          <p className="text-sm text-amber-300" data-testid="ticket-blocked">
            지금은 {desk.org_name} 티켓을 쓸 수 없습니다 (협력 매장에서 빠졌거나 대회사 티켓이 멈췄습니다). 새 참가와 상금은 받을 수 없고, 이미 등록한 참가의 취소는 할 수 있습니다.
            {operator && ' 아래 게임 설정에서 매장 티켓으로 바꾸거나 티켓을 끌 수 있습니다.'}
          </p>
        ) : (
          <MemberFinder
            storeId={store.id} orgId={desk.org_id} text={text} onText={setText} inputRef={input}
            empty={(name, similar) => <Button size="sm" variant={similar ? 'secondary' : 'primary'} busy={busy} disabled={low} onClick={() => void addAndEnter(name, similar)} data-testid="ticket-add-enter">“{name}” 새 회원으로 추가하고 참가</Button>}
          >
            {(m) => {
              const times = entryCount(desk, m.id)
              const own = m.balance >= cost
              return (
                <>
                  {times > 0 && <Badge tone="green">참가 {times}회</Badge>}
                  {own && <Button size="sm" variant="primary" disabled={busy} onClick={() => void enter(m, 'member')} data-testid="ticket-enter-own">보유 티켓으로 참가</Button>}
                  <Button size="sm" variant={own ? 'secondary' : 'primary'} disabled={busy || low} onClick={() => void enter(m, 'stock')} data-testid="ticket-enter-counter">카운터 참가</Button>
                </>
              )
            }}
          </MemberFinder>
        )}
        {!blocked && <p className={cx('mt-3 text-xs', low ? 'text-amber-300' : 'text-ink-400')} data-testid="ticket-hint">
          {low
            ? `매장 재고가 모자랍니다 (재고 ${desk.stock}장, 참가에 ${cost}장). 카운터 참가는 최고 관리자가 티켓을 발부한 뒤에 할 수 있습니다.`
            : desk.org_name
              ? `카운터 참가는 이 매장의 ${desk.org_name} 재고에서, 보유 티켓 참가는 그 회원이 받아 둔 ${desk.org_name} 티켓에서 쓰입니다 (다른 협력 매장에서 받은 것도 됩니다).`
              : '카운터 참가는 매장 재고에서, 보유 티켓 참가는 그 회원이 받아 둔 티켓에서 쓰입니다.'}
        </p>}
      </Card>}

      {(!off || hasRecords) && <Card className="p-4" data-testid="ticket-entry-list">
        <h2 className="mb-2 text-sm font-bold text-white">참가자 <span className="ml-1 font-num text-ink-300" data-testid="ticket-active-count">{active.length}</span></h2>
        {active.length === 0 ? (
          <p className="text-sm text-ink-300">아직 참가자가 없습니다. 위에서 회원을 찾아 “참가”를 눌러 주세요.</p>
        ) : (
          <ol className="divide-y divide-ink-700/70">
            {active.map((e, i) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2" data-testid="ticket-entry" data-name={e.name ?? ''}>
                <span className="w-6 flex-none text-right font-num text-xs text-ink-400">{active.length - i}</span>
                <span className="min-w-0 flex-1">
                  <span className={cx('block truncate text-sm font-bold', e.name ? 'text-white' : 'text-ink-300')}>{e.name ?? '비회원'}</span>
                  <span className="block truncate text-xs text-ink-400">{clock(e.at_ms)}{e.by && ` · ${e.by}`}</span>
                </span>
                <Badge tone={e.source === 'member' ? 'gold' : 'gray'}>{e.source === 'member' ? '보유 티켓' : '카운터'} {e.cost}장</Badge>
                <span className="flex flex-none items-center gap-1.5">
                  {!e.member_id && !desk.archived && !blocked && <button type="button" className={small} disabled={busy} onClick={() => setLinkFor(e)} data-testid="ticket-link">회원 잇기</button>}
                  {operator && e.member_id && !desk.archived && !blocked && <button type="button" className={cx(small, 'border-gold-400/60 text-gold-300')} disabled={busy} onClick={() => setPrizeFor(e)} data-testid="ticket-prize">상금</button>}
                  {(operator || e.source === 'stock') && <button type="button" className={cx(small, 'border-red-400/50 text-red-300')} disabled={busy} onClick={() => void cancelEntry(e)} data-testid="ticket-entry-cancel">취소</button>}
                </span>
              </li>
            ))}
          </ol>
        )}
        {canceled.length > 0 && (
          <div className="mt-3 border-t border-ink-700 pt-3">
            <button type="button" className="flex w-full items-center justify-between text-left text-xs font-semibold text-ink-300" onClick={() => setShowCanceled((s) => !s)} aria-expanded={showCanceled} data-testid="ticket-canceled-toggle">
              <span>취소한 참가 <span className="font-num">{canceled.length}</span></span>
              <span>{showCanceled ? '접기' : '펼치기'}</span>
            </button>
            {showCanceled && (
              <ul className="mt-2 space-y-1 text-xs text-ink-300">
                {canceled.map((e) => (
                  <li key={e.id} className="flex flex-wrap gap-x-2">
                    <span className="font-semibold text-ink-200">{e.name ?? '비회원'}</span>
                    <span>{e.source === 'member' ? '보유 티켓' : '카운터'} {e.cost}장</span>
                    <span>{clock(e.at_ms)} 등록{e.canceled_by && ` · ${e.canceled_by} 취소`}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Card>}

      {(!off || hasRecords) && <Card className="p-4" data-testid="ticket-prize-list">
        <h2 className="text-sm font-bold text-white">상금 <span className="ml-1 font-num text-ink-300"><span data-testid="ticket-prize-given">{desk.prize_given}</span>장</span></h2>
        <p className="mt-1 text-xs text-ink-400">
          참가자 줄의 “상금”을 누르면 매장 재고에서 그 회원에게 티켓을 보냅니다. 보낸 기록은 최고 관리자가 봅니다.
          {!operator && ' 상금 보내기는 운영자가 합니다.'}
        </p>
        {prizes.length > 0 && (
          <ul className="mt-2 divide-y divide-ink-700/70">
            {prizes.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="ticket-prize-row">
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-white">{p.name}</span>
                <span className="font-num text-sm font-bold text-gold-300">{p.count}장</span>
                <span className="text-xs text-ink-400">{clock(p.at_ms)}{p.by && ` · ${p.by}`}</span>
                {operator && <button type="button" className={cx(small, 'border-red-400/50 text-red-300')} disabled={busy} onClick={() => void cancelPrize(p.id, p.name, p.count)} data-testid="ticket-prize-cancel">취소</button>}
              </li>
            ))}
          </ul>
        )}
      </Card>}

      {operator && !desk.archived && !off && (
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-bold text-white">게임 설정</h2>
          <CostSetup desk={desk} onDone={() => void q.reload()} />
          <p className="text-xs text-ink-400">이미 등록한 참가는 그때의 티켓 수를 그대로 가집니다.</p>
        </Card>
      )}

      {prizeFor && <PrizeDialog desk={desk} entry={prizeFor} onClose={() => setPrizeFor(null)} onDone={() => { setPrizeFor(null); void q.reload() }} />}
      {linkFor && <LinkDialog storeId={store.id} orgId={desk.org_id} entry={linkFor} onClose={() => setLinkFor(null)} onDone={() => { setLinkFor(null); void q.reload() }} />}
    </div>
  )
}
