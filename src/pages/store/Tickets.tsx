// 티켓: 매장 재고와 회원, 회원에게 티켓 보내기. 참가 등록과 상금은 게임마다 따로 있는 화면(TicketDesk)에서 한다.
// 티켓은 최고 관리자만 발부한다. 종류는 둘이다:
//   매장 티켓   : 이 매장에서만 쓰인다. 회원 명단도 이 매장 것이다.
//   대회사 티켓 : 관리자가 협력 매장으로 넣어 준 대회사의 티켓. 회원 명단을 협력 매장이 함께 쓰고, 어느 협력 매장에서나 쓰인다.
// 회원끼리 넘길 수 없다. 운영자는 매장 재고에서 회원을 골라 티켓을 보낼 수 있다 (상금과 같은 기능). 보낸 기록은 최고 관리자가 본다.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useIsOperator, useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, Modal, PageHeader, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { TICKET_MEMO_MAX, TICKET_NAME_MAX, cleanCode, cleanName, kindScope, sendRoom, type TicketKind, type TicketMember, type TicketSend } from '../../data/ticket-model'
import { loadTicketRoster, loadTicketSends, ticketMemberAdd, ticketMemberRemove, ticketMemberUpdate, ticketSend, ticketSendCancel, ticketWalletLink, ticketWalletUnlink } from '../../data/tickets'
import { userError } from '../../lib/api'
import { staff } from '../../lib/supabase'
import { useStoreData } from './StoreLayout'

/** 이름·메모 고치기, 지갑 연결 끊기, 잘못 만든 회원 지우기 (운영자) */
function MemberDialog({ member, orgName, onClose, onDone }: { member: TicketMember; orgName: string | null; onClose(): void; onDone(): void }) {
  const feedback = useFeedback()
  const [name, setName] = useState(member.name)
  const [memo, setMemo] = useState(member.memo)
  const [run, busy] = useAction()
  const valid = cleanName(name) !== ''
  const dirty = cleanName(name) !== member.name || memo.trim() !== member.memo

  const save = () => run(async () => {
    await ticketMemberUpdate(member.id, cleanName(name), memo.trim())
    onDone()
  })
  const remove = async () => {
    const sure = await feedback.confirm({ title: `${member.name} 회원을 지울까요?`, body: '참가하거나 티켓을 받은 기록이 없는 회원만 지울 수 있습니다.', confirmLabel: '지우기', danger: true })
    if (sure) await run(async () => {
      await ticketMemberRemove(member.id)
      onDone()
    })
  }
  const unlink = async () => {
    const sure = await feedback.confirm({
      title: `지갑 “${member.wallet}” 연결을 끊을까요?`,
      body: '그 손님의 지갑에서 이 회원의 티켓이 보이지 않게 됩니다. 티켓 수는 바뀌지 않고, 끊은 기록은 최고 관리자가 봅니다.',
      confirmLabel: '연결 끊기',
      danger: true,
    })
    if (sure) await run(async () => {
      await ticketWalletUnlink(member.id)
      onDone()
    })
  }

  return (
    <Modal
      title="회원 고치기"
      onClose={onClose}
      footer={<>
        <Button variant="danger" disabled={busy} onClick={() => void remove()} data-testid="ticket-member-remove">지우기</Button>
        <span className="flex-1" />
        <Button onClick={onClose}>취소</Button>
        <Button variant="primary" busy={busy} disabled={!valid || !dirty} onClick={() => void save()} data-testid="ticket-member-save">저장</Button>
      </>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid && dirty) void save() }}>
        <Field label="닉네임(이름)" hint="이름을 바꾸면 최고 관리자가 보는 기록에 남습니다.">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={TICKET_NAME_MAX} data-autofocus name="member_name" data-testid="ticket-member-name" />
        </Field>
        <Field label="메모" hint={orgName
          ? `같은 이름을 가려내는 용도 (예: 전화 뒷자리). ${orgName} 티켓을 쓰는 협력 매장과 최고 관리자가 함께 봅니다.`
          : '같은 이름을 가려내는 용도 (예: 전화 뒷자리). 매장 계정과 최고 관리자만 봅니다.'}>
          <Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={TICKET_MEMO_MAX} name="member_memo" data-testid="ticket-member-memo" />
        </Field>
        <button type="submit" hidden />
      </form>
      {member.wallet && (
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border-2 border-ink-700 px-3 py-2">
          <span className="min-w-0 flex-1 text-sm text-ink-200">이어진 지갑 <b className="text-white">{member.wallet}</b></span>
          <Button size="sm" disabled={busy} onClick={() => void unlink()} data-testid="ticket-wallet-unlink">지갑 연결 끊기</Button>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-400">회원 번호 {member.no} · 보유 티켓 {member.balance}장. 티켓 수는 참가와 “보내기”(상금 포함)로만 바뀝니다.</p>
    </Modal>
  )
}

const when = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 회원에게 티켓 보내기 (운영자): 매장 재고에서 이 회원에게. 상금과 같은 기능이고, 여기서는 게임을 붙이지 않는다 */
function SendDialog({ member, stock, orgName, onClose, onDone }: { member: TicketMember; stock: number; orgName: string | null; onClose(): void; onDone(): void }) {
  const room = sendRoom(stock)
  const [count, setCount] = useState('1')
  const [memo, setMemo] = useState('')
  const [run, busy] = useAction()
  const n = Number(count)
  const valid = count.trim() !== '' && Number.isInteger(n) && n >= 1 && n <= room

  const send = () => run(async () => {
    await ticketSend(member.id, n, null, memo.trim())
    onDone()
  })

  return (
    <Modal
      title={`${member.name} 님에게 ${orgName ? `${orgName} ` : ''}티켓 보내기`}
      onClose={onClose}
      footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!valid} onClick={() => void send()} data-testid="ticket-send-save">{valid ? `${n}장 보내기` : '보내기'}</Button></>}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (valid) void send() }}>
        <Field label="보낼 티켓" hint={`매장 재고 ${stock}장 · 한 번에 ${room}장까지 · 지금 보유 ${member.balance}장`}>
          <Input type="number" inputMode="numeric" min={1} max={Math.max(1, room)} value={count} onChange={(e) => setCount(e.target.value)} data-autofocus name="send_count" data-testid="ticket-send-count" />
        </Field>
        <Field label="사유 (선택)" hint="예: 이벤트 당첨. 기록에 함께 남습니다.">
          <Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={TICKET_MEMO_MAX} name="send_memo" data-testid="ticket-send-memo" />
        </Field>
        <button type="submit" hidden />
      </form>
      <p className="mt-3 text-xs leading-relaxed text-ink-400">
        매장 재고에서 이 회원에게 넘어갑니다. {kindScope(orgName)} 쓸 수 있고, 다른 사람에게 넘기거나 현금·물품으로 바꿀 수 없습니다. 보낸 기록은 최고 관리자가 봅니다.
        게임 상금은 그 게임의 참가 등록 화면에서 보내면 어느 게임의 상금인지 함께 남습니다.
        {room === 0 && ' 지금은 보낼 수 없습니다: 매장 재고가 없습니다. 최고 관리자에게 발부를 요청해 주세요.'}
      </p>
    </Modal>
  )
}

/**
 * 회원 줄에 손님 지갑 잇기 (운영자·직원). 손님이 자기 "지갑" 화면에서 만든 6자리 코드를 받아 적는다.
 * 코드를 넣으면 먼저 누구의 지갑인지 보여 주고, 맞는 손님인지 확인한 뒤에 잇는다.
 */
function WalletDialog({ member, onClose, onDone }: { member: TicketMember; onClose(): void; onDone(): void }) {
  const [code, setCode] = useState('')
  const [nickname, setNickname] = useState<string | null>(null)
  const [run, busy] = useAction()
  const ready = cleanCode(code).length === 6

  const check = () => run(async () => {
    const res = await ticketWalletLink(member.id, cleanCode(code), false)
    setNickname(res.nickname)
  })
  const link = () => run(async () => {
    try {
      await ticketWalletLink(member.id, cleanCode(code), true)
    } catch (err) {
      setNickname(null)   // 그사이 코드가 바뀌었거나 시간이 지났다: 처음부터
      throw err
    }
    onDone()
  })

  return (
    <Modal
      title={`${member.name} 님의 지갑 연결`}
      onClose={onClose}
      footer={nickname === null
        ? <><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void check()} data-testid="ticket-wallet-check">확인</Button></>
        : <><Button disabled={busy} onClick={() => setNickname(null)}>다시 입력</Button><Button variant="primary" busy={busy} onClick={() => void link()} data-testid="ticket-wallet-link">이 지갑에 연결</Button></>}
    >
      {nickname === null ? (
        <>
          <form onSubmit={(e) => { e.preventDefault(); if (ready) void check() }}>
            <Field label="연결 코드 (숫자 6자리)" hint="손님이 자기 휴대폰의 “지갑” 화면에서 만든 숫자입니다. 10분 동안, 한 번만 쓸 수 있습니다.">
              <Input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="off" maxLength={12} placeholder="123 456" className="font-num text-lg tracking-widest" data-autofocus name="wallet_code" data-testid="ticket-wallet-code" />
            </Field>
            <button type="submit" hidden />
          </form>
          <p className="mt-3 text-xs leading-relaxed text-ink-400">
            이으면 그 손님이 자기 지갑에서 이 회원의 티켓 수와 내역을 볼 수 있습니다. 티켓이 옮겨지지는 않습니다. 연결한 기록은 최고 관리자가 봅니다.
          </p>
        </>
      ) : (
        <div data-testid="ticket-wallet-confirm">
          <p className="text-sm text-ink-200">이 코드는 아래 손님의 지갑입니다. 앞에 있는 손님이 맞는지 확인해 주세요.</p>
          <p className="mt-3 rounded-xl border-2 border-[color:var(--line)] bg-gold-400/15 px-4 py-3 text-center text-xl font-black text-white" data-testid="ticket-wallet-nickname">{nickname}</p>
          <p className="mt-3 text-sm text-ink-300">연결하면 <b className="text-ink-100">{nickname}</b> 님이 <b className="text-ink-100">{member.name}</b> 회원의 티켓(지금 {member.balance}장)을 자기 지갑에서 보게 됩니다.</p>
        </div>
      )}
    </Modal>
  )
}

/** 게임 없이 보낸 티켓 (취소하지 않은 것부터). 운영자는 취소할 수 있다 */
function Sends({ rows, error, operator, onReload }: { rows: TicketSend[]; error: string | null; operator: boolean; onReload(): Promise<unknown> }) {
  const feedback = useFeedback()
  const [run, busy] = useAction()

  const cancel = async (s: TicketSend) => {
    const sure = await feedback.confirm({
      title: `${s.name} 님에게 보낸 ${s.count}장을 취소할까요?`,
      body: '회원이 가진 티켓에서 매장 재고로 돌아갑니다. 회원이 이미 쓴 티켓은 되돌릴 수 없습니다.',
      confirmLabel: '보내기 취소',
      danger: true,
    })
    if (sure) await run(async () => {
      try {
        await ticketSendCancel(s.id)
      } finally {
        await onReload()
      }
    })
  }

  if (error) return <ErrorNote message={error} onRetry={() => void onReload()} />
  if (rows.length === 0) return null
  return (
    <Card className="p-4" data-testid="tickets-sends">
      <h2 className="text-sm font-bold text-white">보낸 티켓</h2>
      <p className="mt-1 text-xs text-ink-400">게임 없이 회원에게 보낸 티켓입니다 ({rows.length}건, 취소하지 않은 것부터). 게임 상금은 그 게임의 참가 등록 화면에 있습니다.</p>
      <ul className="mt-2 divide-y divide-ink-700/70">
        {rows.map((s) => (
          <li key={s.id} className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 py-2', s.canceled && 'opacity-60')} data-testid="tickets-send-row" data-name={s.name}>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-white">{s.name}</span>
              <span className="block truncate text-xs text-ink-300">{[when(s.at_ms), s.by, s.memo].filter(Boolean).join(' · ')}</span>
            </span>
            {s.org_name && <Badge tone="gold">{s.org_name}</Badge>}
            <span className="font-num text-sm font-bold text-gold-300">{s.count}장</span>
            {s.canceled
              ? <Badge>취소{s.canceled_by && ` · ${s.canceled_by}`}</Badge>
              : operator && <Button size="sm" variant="danger" disabled={busy} onClick={() => void cancel(s)} data-testid="tickets-send-cancel">취소</Button>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

const kindTab = (active: boolean) =>
  cx('rounded-full border-2 px-3.5 py-1 text-sm font-extrabold', active ? 'border-[color:var(--line)] bg-gold-400 text-night' : 'border-ink-600 text-ink-200 hover:bg-ink-800')

export default function Tickets() {
  const store = useMyStore()
  const operator = useIsOperator()
  const { feed } = useStoreData()
  // 보고 있는 티켓 종류: null 이면 매장 티켓, 있으면 그 대회사 티켓
  const [orgId, setOrgId] = useState<string | null>(null)
  const [kinds, setKinds] = useState<TicketKind[]>([])
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [memo, setMemo] = useState('')
  const [editing, setEditing] = useState<TicketMember | null>(null)
  const [sending, setSending] = useState<TicketMember | null>(null)
  const [linking, setLinking] = useState<TicketMember | null>(null)
  const [run, busy] = useAction()
  const feedback = useFeedback()
  useEffect(() => {
    const timer = setTimeout(() => setQuery(cleanName(text)), 220)
    return () => clearTimeout(timer)
  }, [text])
  const q = useQuery(`ticket-members:${orgId ?? ''}:${query}`, () => loadTicketRoster(query, orgId), { client: staff(), topic: `ops:${store.id}`, tables: ['tickets'] })
  const sq = useQuery('ticket-sends', loadTicketSends, { client: staff(), topic: `ops:${store.id}`, tables: ['tickets'] })
  // 보내거나 취소한 뒤에는 재고·회원과 보낸 목록을 함께 다시 읽는다 (실시간 신호가 늦어도 옛 값이 남지 않게)
  const reloadAll = () => Promise.all([q.reload(), sq.reload()])

  const data = q.data
  // 종류를 바꾸는 동안에도 종류 단추가 사라지지 않게 마지막으로 받은 목록을 들고 있는다
  useEffect(() => {
    if (data) setKinds(data.kinds)
  }, [data])
  // 보던 대회사 티켓을 더는 쓸 수 없게 되면(협력 해제·대회사 끔) 알리고 매장 티켓으로 돌아간다.
  // 서버가 "협력 매장이 아니다"라고 한 때만이다 (통신이 잠깐 끊긴 것 같은 다른 오류로는 보던 종류를 바꾸지 않는다).
  const lost = orgId !== null && data?.lost === true
  useEffect(() => {
    if (!lost) return
    const label = kinds.find((k) => k.org_id === orgId)?.name ?? '대회사'
    pickKind(null)
    // 그 대회사 회원을 두고 열어 둔 창도 닫는다 (남겨 두면 매장 티켓의 것처럼 보인다)
    setEditing(null)
    setSending(null)
    setLinking(null)
    feedback.info(`${label} 티켓을 더는 쓸 수 없어 매장 티켓으로 돌아왔습니다.`)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lost])
  const orgName = orgId ? (kinds.find((k) => k.org_id === orgId)?.name ?? data?.org_name ?? null) : null

  // 종류를 바꾸면 찾던 글자와 적다 만 새 회원도 비운다 (다른 명단에 잘못 들어가지 않게)
  function pickKind(next: string | null) {
    setOrgId(next)
    setText('')
    setQuery('')
    setName('')
    setMemo('')
  }

  // 게임별 참가 등록 링크 (한 게임에 클락이 여럿이어도 한 줄)
  const games = useMemo(() => {
    // off: 대회사 티켓 게임인데 지금은 그 티켓을 쓸 수 없다 (협력이 끊겼거나 대회사가 꺼져 이름이 오지 않는다)
    const seen = new Map<string, { id: string; name: string; cost: number; org: string | null; off: boolean }>()
    for (const c of feed.clocks) if (!seen.has(c.tournament_id)) seen.set(c.tournament_id, { id: c.tournament_id, name: c.name, cost: c.ticket_cost ?? 0, org: c.ticket_org ?? null, off: Boolean(c.ticket_org_id) && !c.ticket_org })
    return [...seen.values()].sort((x, y) => Number(y.cost > 0) - Number(x.cost > 0))
  }, [feed.clocks])

  const add = () => run(async () => {
    const { existed, member } = await ticketMemberAdd(cleanName(name), memo.trim(), orgId)
    if (existed) throw userError(`같은 이름의 회원이 이미 있습니다: ${member.name}. 다른 사람이면 이름을 다르게 적어 주세요 (예: ${member.name}2).`)
    setName('')
    setMemo('')
    await q.reload()
  })

  const stats: [string, string, string][] = data ? [
    ['stock', orgName ? `${orgName} 재고` : '매장 재고', `${data.stock}장`],
    ...(data.held === null ? [] : [['held', '회원 보유', `${data.held}장`] as [string, string, string]]),
    ['total', '회원', `${data.total}명`],
  ] : []

  return (
    <div className="space-y-4">
      <PageHeader
        title="티켓"
        description={`티켓은 최고 관리자가 발부합니다. ${kinds.length > 0 ? '매장 티켓은 이 매장의 게임 참가에만, 대회사 티켓은 그 대회사 협력 매장의 게임 참가에만 쓰이고' : '이 매장의 게임 참가에만 쓰이고'}, 회원끼리 넘기거나 현금·물품으로 바꿀 수 없습니다.${operator ? ' 회원에게 보낸 티켓은 모두 기록되어 최고 관리자가 봅니다.' : ''}`}
      />

      {kinds.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="티켓 종류" data-testid="tickets-kinds">
          <button type="button" role="tab" aria-selected={orgId === null} className={kindTab(orgId === null)} onClick={() => pickKind(null)} data-testid="tickets-kind" data-kind="store">매장 티켓</button>
          {kinds.map((k) => (
            <button key={k.org_id} type="button" role="tab" aria-selected={orgId === k.org_id} className={kindTab(orgId === k.org_id)} onClick={() => pickKind(k.org_id)} data-testid="tickets-kind" data-kind={k.name}>
              {k.name} <span className="font-num font-semibold opacity-80">{k.stock}</span>
            </button>
          ))}
        </div>
      )}
      {orgName && (
        <p className="rounded-xl border-2 border-gold-500/40 bg-gold-400/10 px-4 py-2.5 text-xs leading-relaxed text-gold-300" role="note" data-testid="tickets-org-note">
          <b>{orgName}</b> 티켓은 협력 매장 어디서나 쓰입니다. 회원 명단도 협력 매장이 함께 쓰므로, 다른 매장에서 만든 회원이 여기에 보이고 메모도 함께 보입니다 (전화번호 전체 같은 정보는 적지 마세요).
        </p>
      )}

      {q.error && <ErrorNote message={q.error} onRetry={() => void q.reload()} />}
      {q.loading && !data ? <Loading /> : data && (
        <dl className={cx('grid gap-3', stats.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
          {stats.map(([id, label, value]) => (
            <div key={id} className="oh-card px-4 py-3">
              <dt className="truncate text-xs text-ink-300">{label}</dt>
              <dd className="mt-1 truncate font-num text-xl font-semibold text-white sm:text-2xl" data-testid={`tickets-${id}`}>{value}</dd>
            </div>
          ))}
        </dl>
      )}

      <Card className="p-4" data-testid="tickets-games">
        <h2 className="mb-2 text-sm font-bold text-white">게임별 참가 등록</h2>
        {games.length === 0 ? (
          <p className="text-sm text-ink-300">게임이 없습니다. {operator ? '토너먼트를 만들면 여기에 나타납니다.' : '운영자가 토너먼트를 만들면 여기에 나타납니다.'}</p>
        ) : (
          <ul className="divide-y divide-ink-700/70">
            {games.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2">
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-white">{g.name}</span>
                {g.cost <= 0 ? <Badge>티켓 안 씀</Badge> : g.off ? <Badge>대회사 티켓 · 지금 못 씀</Badge> : <Badge tone="gold">{g.org ? `${g.org} ` : '참가 '}{g.cost}장</Badge>}
                <Link to={`/store/tickets/${g.id}`} data-testid="tickets-desk-link"><Button size="sm" variant={g.cost > 0 ? 'primary' : 'secondary'}>{g.cost > 0 ? '참가 등록' : operator ? '티켓 게임으로 켜기' : '열기'}</Button></Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4" data-testid="tickets-members">
        <h2 className="mb-3 text-sm font-bold text-white">{orgName ? `${orgName} 회원` : '회원'}</h2>
        <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (cleanName(name)) void add() }}>
          <Field label="새 회원 닉네임(이름)" className="min-w-40 flex-1">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={TICKET_NAME_MAX} autoComplete="off" name="new_member_name" data-testid="tickets-new-name" />
          </Field>
          <Field label="메모 (선택)" className="min-w-40 flex-1">
            <Input value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={TICKET_MEMO_MAX} autoComplete="off" placeholder="예: 전화 뒷자리" name="new_member_memo" data-testid="tickets-new-memo" />
          </Field>
          <Button type="submit" variant="primary" busy={busy} disabled={!cleanName(name)} className="mb-5" data-testid="tickets-new-add">회원 추가</Button>
        </form>
        <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="닉네임(이름)이나 메모로 찾기" autoComplete="off" name="member_find" data-testid="tickets-find" />
        {data && data.members.length === 0 ? (
          <p className="mt-3 text-sm text-ink-300">{query ? '찾는 회원이 없습니다.' : '아직 회원이 없습니다. 참가 등록 화면에서 닉네임을 적으면 바로 회원으로 추가됩니다.'}</p>
        ) : (
          <ul className="mt-2 divide-y divide-ink-700/70">
            {(data?.members ?? []).map((m) => (
              <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2" data-testid="tickets-member" data-name={m.name}>
                <span className="min-w-36 flex-1">
                  <span className="block truncate text-sm font-bold text-white">{m.name}{orgId && <span className="ml-1.5 font-num text-xs font-semibold text-ink-400">#{m.no}</span>}</span>
                  {(m.memo || m.wallet) && (
                    <span className="block truncate text-xs text-ink-300">
                      {m.memo}{m.memo && m.wallet && ' · '}{m.wallet && <span className="font-semibold text-emerald-300" data-testid="tickets-member-wallet">지갑 {m.wallet}</span>}
                    </span>
                  )}
                </span>
                <span className="font-num text-sm font-bold text-gold-300" data-testid="tickets-member-balance">{m.balance}장</span>
                {operator && <Button size="sm" variant="primary" onClick={() => setSending(m)} data-testid="tickets-member-send">보내기</Button>}
                {!m.wallet && <Button size="sm" onClick={() => setLinking(m)} data-testid="tickets-member-wallet-link">지갑 연결</Button>}
                {operator && <Button size="sm" onClick={() => setEditing(m)} data-testid="tickets-member-edit">고치기</Button>}
              </li>
            ))}
          </ul>
        )}
        {data && data.total > data.members.length && <p className="mt-2 text-xs text-ink-400">회원 {data.total}명 가운데 {data.members.length}명을 보여 줍니다. 이름으로 찾아 주세요.</p>}
      </Card>

      <Sends rows={sq.data ?? []} error={sq.error} operator={operator} onReload={reloadAll} />

      {editing && <MemberDialog member={editing} orgName={orgName} onClose={() => setEditing(null)} onDone={() => { setEditing(null); void q.reload() }} />}
      {sending && <SendDialog member={sending} stock={data?.stock ?? 0} orgName={orgName} onClose={() => setSending(null)} onDone={() => { setSending(null); void reloadAll() }} />}
      {linking && <WalletDialog member={linking} onClose={() => setLinking(null)} onDone={() => { setLinking(null); void q.reload() }} />}
    </div>
  )
}
