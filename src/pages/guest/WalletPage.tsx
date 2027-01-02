// 내 지갑 (손님): 내가 가진 티켓과 그 티켓을 쓸 수 있는 곳을 본다.
// 보기만 하는 화면이다. 티켓을 옮기거나 쓰는 기능은 없다 (참가는 매장에서 직원이 등록한다).
// 닉네임과 비밀번호만으로 만드는 손님 계정이며, 매장·관리자 로그인과는 완전히 따로다.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, Modal, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery, useServerSecond } from '../../data/hooks'
import { loadWallet, useWalletSession, walletDelete, walletLinkCode, walletLogin, walletLogout, walletPassword, walletSignup, walletUnlink } from '../../data/wallet'
import {
  NICKNAME_MAX, NICKNAME_MIN, PASSWORD_MAX, cleanNickname, historyLabel, leftText, passwordProblem, spacedCode, walletTotal,
  type Wallet, type WalletGame, type WalletHolding,
} from '../../data/wallet-model'
import { userError } from '../../lib/api'

const day = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const time = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })

const title = 'text-[26px] leading-tight font-black tracking-tight text-white sm:text-4xl'

/** 로그인 · 새 지갑 만들기 */
function WalletAuth() {
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [nickname, setNickname] = useState('')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [run, busy] = useAction()
  const signup = mode === 'signup'
  const name = cleanNickname(nickname)
  const ready = name.length >= NICKNAME_MIN && password !== '' && (!signup || again !== '')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready) return
    void run(async () => {
      if (signup) {
        const problem = passwordProblem(password)
        if (problem) throw userError(problem)
        if (password !== again) throw userError('비밀번호 확인이 맞지 않습니다. 두 칸에 같은 비밀번호를 적어 주세요.')
        await walletSignup(name, password)
      } else {
        await walletLogin(name, password)
      }
    })
  }

  return (
    <div className="mx-auto max-w-md" data-testid="wallet-auth">
      <h1 className={title}>내 <span className="oh-mark">지갑</span></h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-300">매장에서 받은 티켓이 몇 장인지, 어느 매장의 어떤 게임에 쓸 수 있는지 봅니다.</p>
      <Card className="mt-5 p-5">
        <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl border-2 border-ink-700 p-1" role="tablist" aria-label="지갑 들어가기">
          {([['login', '로그인'], ['signup', '새 지갑 만들기']] as const).map(([id, label]) => (
            <button
              key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} data-testid={`wallet-tab-${id}`}
              className={cx('rounded-lg px-3 py-1.5 text-sm font-extrabold', mode === id ? 'bg-gold-400 text-night' : 'text-ink-300 hover:text-white')}
            >{label}</button>
          ))}
        </div>
        <form onSubmit={submit} className="grid gap-4" data-testid="wallet-form">
          <Field label="닉네임" hint={signup ? `${NICKNAME_MIN}~${NICKNAME_MAX}자. 매장에서 쓰는 닉네임과 같게 하면 찾기 쉽습니다.` : undefined}>
            <Input name="wallet_nickname" value={nickname} maxLength={NICKNAME_MAX + 10} autoComplete="username" autoCapitalize="off" onChange={(e) => setNickname(e.target.value)} data-testid="wallet-nickname" />
          </Field>
          <Field label="비밀번호" hint={signup ? '6자 이상' : undefined}>
            <Input name="wallet_password" type="password" value={password} maxLength={PASSWORD_MAX} autoComplete={signup ? 'new-password' : 'current-password'} onChange={(e) => setPassword(e.target.value)} data-testid="wallet-password" />
          </Field>
          {signup && (
            <Field label="비밀번호 확인">
              <Input name="wallet_password_again" type="password" value={again} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} data-testid="wallet-password-again" />
            </Field>
          )}
          <div><Button type="submit" variant="primary" disabled={!ready} busy={busy} data-testid="wallet-submit">{signup ? '지갑 만들기' : '로그인'}</Button></div>
        </form>
        <p className="mt-4 text-xs leading-relaxed text-ink-400">
          닉네임과 비밀번호만 받습니다 (전화번호·이메일을 받지 않습니다). 그래서 <b className="text-ink-200">비밀번호를 잊으면 되찾을 수 없습니다.</b> 그때는 지갑을 새로 만들고 매장에서 다시 연결하면 됩니다. 티켓은 매장에 그대로 남아 있습니다.
          자세한 내용은 <Link to="/terms" className="font-semibold text-gold-300 underline underline-offset-2">이용 안내</Link>에 있습니다.
        </p>
      </Card>
    </div>
  )
}

function GameLine({ game, balance }: { game: WalletGame; balance: number }) {
  const short = balance < game.cost
  return (
    <li>
      <Link to={`/c/${game.clock_id}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 hover:bg-ink-800" data-testid="wallet-game">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-bold text-white">{game.name}</span>
          <span className="block truncate text-xs text-ink-300">
            {game.store_name} · {game.status === 'scheduled' ? (game.start_ms ? `${time(game.start_ms)} 시작` : '예정') : game.status === 'paused' ? '일시정지' : '진행 중'}
          </span>
        </span>
        <span className={cx('flex-none font-num text-sm font-bold', short ? 'text-ink-400' : 'text-gold-300')}>참가 {game.cost}장{short && ' · 모자람'}</span>
      </Link>
    </li>
  )
}

function HoldingCard({ holding, onUnlink, busy }: { holding: WalletHolding; onUnlink(): void; busy: boolean }) {
  const org = holding.kind === 'org'
  return (
    <Card className="p-4" data-testid="wallet-holding" data-label={holding.label}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Badge tone={org ? 'gold' : 'gray'}>{org ? '대회사 티켓' : '매장 티켓'}</Badge>
          <h2 className="mt-1.5 truncate text-lg font-black text-white">{holding.label}</h2>
          <p className="truncate text-xs text-ink-300">회원 이름 {holding.member_name} · 회원 번호 {holding.member_no}</p>
        </div>
        <p className="flex-none text-right font-num text-4xl leading-none font-black text-gold-300">
          <span data-testid="wallet-balance">{holding.balance}</span><span className="ml-0.5 text-base font-bold text-ink-200">장</span>
        </p>
      </div>

      {!holding.active && (
        <p className="mt-3 rounded-lg border-2 border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-300" data-testid="wallet-inactive">
          지금은 쓸 수 없는 티켓입니다 ({org ? '이 대회사 티켓이 잠시 멈췄습니다' : '매장이 쉬고 있습니다'}). 티켓은 그대로 남아 있습니다.
        </p>
      )}

      <div className="mt-4">
        <h3 className="text-xs font-bold text-ink-300">쓸 수 있는 매장{org && holding.stores.length > 0 && ` · 협력 매장 ${holding.stores.length}곳 어디서나`}</h3>
        {holding.stores.length === 0 ? (
          <p className="mt-1 text-sm text-ink-300">지금은 쓸 수 있는 매장이 없습니다.</p>
        ) : (
          <ul className="mt-1.5 flex flex-wrap gap-1.5" data-testid="wallet-stores">
            {holding.stores.map((s) => (
              <li key={s.id}>
                <Link to={`/s/${s.slug}`} className="inline-block rounded-full border-2 border-ink-600 px-3 py-0.5 text-sm font-bold text-ink-100 hover:border-[color:var(--line)] hover:bg-ink-800" data-testid="wallet-store">{s.name}</Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-4">
        <h3 className="text-xs font-bold text-ink-300">오늘 이 티켓을 받는 게임</h3>
        {holding.games.length === 0 ? (
          <p className="mt-1 text-sm text-ink-300">오늘은 이 티켓을 받는 게임이 없습니다.</p>
        ) : (
          <ul className="mt-1 divide-y divide-ink-700/70" data-testid="wallet-games">
            {holding.games.map((g) => <GameLine key={g.tournament_id} game={g} balance={holding.balance} />)}
          </ul>
        )}
      </div>

      <div className="mt-3 flex justify-end">
        <button type="button" disabled={busy} onClick={onUnlink} className="text-xs font-semibold text-ink-400 underline underline-offset-2 hover:text-ink-200 disabled:opacity-40" data-testid="wallet-unlink">연결 끊기</button>
      </div>
    </Card>
  )
}

/** 매장 직원에게 보여 줄 연결 코드 */
function CodeCard({ wallet, onChange }: { wallet: Wallet; onChange(): Promise<void> }) {
  const now = useServerSecond()
  const [run, busy] = useAction()
  const left = wallet.code && wallet.code_until_ms ? wallet.code_until_ms - now : 0
  const alive = wallet.code !== null && left > 0

  const make = () => run(async () => {
    await walletLinkCode()
    await onChange()
  })

  return (
    <Card className="p-4" data-testid="wallet-code-card">
      <h2 className="text-sm font-bold text-white">매장에서 티켓 연결하기</h2>
      {alive && wallet.code ? (
        <div className="mt-3 text-center">
          <p className="font-num text-5xl font-black tracking-[0.08em] text-white" data-testid="wallet-code" data-code={wallet.code} aria-label={`연결 코드 ${wallet.code.split('').join(' ')}`}>{spacedCode(wallet.code)}</p>
          <p className="mt-1.5 text-xs text-ink-300" data-testid="wallet-code-left">{leftText(left)} 남음 · 한 번 쓰면 없어집니다</p>
          <p className="mt-3 text-sm leading-relaxed text-ink-200">매장 직원에게 이 숫자를 보여 주세요. 직원이 내 회원 이름에 이어 주면, 그 매장에서 받은 티켓이 이 지갑에 나타납니다.</p>
          <div className="mt-3"><Button size="sm" busy={busy} onClick={() => void make()} data-testid="wallet-code-again">새 코드</Button></div>
        </div>
      ) : (
        <>
          <p className="mt-1 text-sm leading-relaxed text-ink-300">
            티켓은 매장이 적어 둔 회원 이름에 들어 있습니다. 연결 코드를 만들어 직원에게 보여 주면, 직원이 그 회원 이름과 이 지갑을 이어 줍니다. 매장마다 (대회사 티켓은 대회사마다) 한 번씩 하면 됩니다.
          </p>
          <div className="mt-3"><Button variant="primary" busy={busy} onClick={() => void make()} data-testid="wallet-code-make">연결 코드 만들기</Button></div>
        </>
      )}
    </Card>
  )
}

function PasswordDialog({ onClose }: { onClose(): void }) {
  const [old, setOld] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [run, busy] = useAction()
  const ready = old !== '' && next !== '' && again !== ''

  const save = () => run(async () => {
    const problem = passwordProblem(next)
    if (problem) throw userError(problem)
    if (next !== again) throw userError('새 비밀번호 확인이 맞지 않습니다. 두 칸에 같은 비밀번호를 적어 주세요.')
    await walletPassword(old, next)
    onClose()
  })

  return (
    <Modal title="비밀번호 바꾸기" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void save()} data-testid="wallet-password-save">바꾸기</Button></>}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void save() }}>
        <Field label="지금 비밀번호">
          <Input type="password" value={old} maxLength={PASSWORD_MAX} autoComplete="current-password" onChange={(e) => setOld(e.target.value)} data-autofocus name="wallet_old" data-testid="wallet-old" />
        </Field>
        <Field label="새 비밀번호" hint="6자 이상">
          <Input type="password" value={next} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={(e) => setNext(e.target.value)} name="wallet_new" data-testid="wallet-new" />
        </Field>
        <Field label="새 비밀번호 확인">
          <Input type="password" value={again} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={(e) => setAgain(e.target.value)} name="wallet_new_again" data-testid="wallet-new-again" />
        </Field>
        <button type="submit" hidden />
      </form>
      <p className="mt-3 text-xs text-ink-400">바꾸면 다른 기기에서는 로그아웃됩니다.</p>
    </Modal>
  )
}

function DeleteDialog({ onClose }: { onClose(): void }) {
  const [password, setPassword] = useState('')
  const [run, busy] = useAction()
  const remove = () => run(async () => {
    await walletDelete(password)
  })
  return (
    <Modal title="지갑 없애기" onClose={onClose} footer={<><Button onClick={onClose}>취소</Button><Button variant="danger" busy={busy} disabled={password === ''} onClick={() => void remove()} data-testid="wallet-delete-save">지갑 없애기</Button></>}>
      <p className="mb-4 text-sm leading-relaxed text-ink-200">
        이 지갑 계정(닉네임·비밀번호)이 지워지고 매장과의 연결이 끊깁니다. <b>티켓은 없어지지 않습니다</b>: 매장의 회원 이름에 그대로 남아 있어, 지갑을 새로 만들어 다시 연결하면 보입니다.
      </p>
      <form onSubmit={(e) => { e.preventDefault(); if (password) void remove() }}>
        <Field label="비밀번호">
          <Input type="password" value={password} maxLength={PASSWORD_MAX} autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} data-autofocus name="wallet_delete_password" data-testid="wallet-delete-password" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

function WalletHome({ token }: { token: string }) {
  const feedback = useFeedback()
  const q = useQuery(`wallet:${token}`, loadWallet)
  const [run, busy] = useAction()
  const [dialog, setDialog] = useState<'password' | 'delete' | null>(null)
  const wallet = q.data
  const reload = q.reload
  // 연결 코드가 살아 있는 동안은 자주 (직원이 이어 주면 곧 보이게), 그 밖에는 가끔 다시 읽는다. 다른 탭에 가 있는 동안은 쉰다.
  const waiting = wallet?.code != null
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void reload()
    }
    const timer = setInterval(tick, waiting ? 5000 : 45000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [reload, waiting])

  if (q.loading && !wallet) return <Loading />
  if (!wallet) return <div className="mx-auto max-w-2xl"><ErrorNote message={q.error ?? '지갑을 불러오지 못했습니다.'} onRetry={() => void reload()} /></div>

  const unlink = async (h: WalletHolding) => {
    const sure = await feedback.confirm({
      title: `${h.label} 티켓과의 연결을 끊을까요?`,
      body: '이 지갑에서만 보이지 않게 됩니다. 티켓은 매장의 회원 이름에 그대로 남아 있고, 매장에서 다시 연결하면 보입니다.',
      confirmLabel: '연결 끊기',
    })
    if (sure) await run(async () => {
      await walletUnlink(h.member_id)
      await reload()
    })
  }
  const logout = () => run(async () => {
    await walletLogout()
  })

  return (
    <div className="mx-auto max-w-2xl space-y-4" data-testid="wallet">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className={title}>내 <span className="oh-mark">지갑</span></h1>
          <p className="mt-2 truncate text-sm text-ink-300"><b className="text-ink-100" data-testid="wallet-name">{wallet.nickname}</b> 님</p>
        </div>
        <p className="flex-none text-right">
          <span className="block text-xs font-semibold text-ink-300">가진 티켓</span>
          <span className="font-num text-3xl font-black text-white"><span data-testid="wallet-total">{walletTotal(wallet)}</span><span className="ml-0.5 text-base font-bold text-ink-200">장</span></span>
        </p>
      </div>

      {q.error && <ErrorNote message={q.error} onRetry={() => void reload()} />}

      {wallet.holdings.length === 0 ? (
        <Card className="p-5 text-center" data-testid="wallet-empty">
          <p className="text-base font-bold text-ink-100">아직 연결된 티켓이 없습니다</p>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-300">매장에서 티켓을 받았다면, 아래에서 연결 코드를 만들어 직원에게 보여 주세요. 직원이 이어 주면 여기에 나타납니다.</p>
        </Card>
      ) : wallet.holdings.map((h) => <HoldingCard key={h.member_id} holding={h} busy={busy} onUnlink={() => void unlink(h)} />)}

      <CodeCard wallet={wallet} onChange={reload} />

      {wallet.history.length > 0 && (
        <Card className="p-4" data-testid="wallet-history">
          <h2 className="text-sm font-bold text-white">최근 내역</h2>
          <ul className="mt-2 divide-y divide-ink-700/70">
            {wallet.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2" data-testid="wallet-history-row" data-kind={h.kind}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-white">{historyLabel(h.kind)}{h.tournament_name && ` · ${h.tournament_name}`}</span>
                  <span className="block truncate text-xs text-ink-300">{[day(h.at_ms), h.store_name, h.label !== h.store_name && `${h.label} 티켓`].filter(Boolean).join(' · ')}</span>
                </span>
                <span className="flex-none text-right font-num">
                  <b className={cx('text-sm', h.delta > 0 ? 'text-emerald-300' : 'text-red-300')}>{h.delta > 0 ? `+${h.delta}` : `−${Math.abs(h.delta)}`}</b>
                  {h.after !== null && <span className="ml-1.5 text-xs text-ink-400">남은 {h.after}장</span>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="p-4">
        <h2 className="text-sm font-bold text-white">알아 둘 점</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-relaxed text-ink-300">
          <li>이 화면은 보기만 합니다. 게임 참가는 매장에서 직원이 등록하고, 그때 티켓이 쓰입니다.</li>
          <li>티켓은 다른 사람에게 넘기거나 현금·물품으로 바꿀 수 없습니다.</li>
          <li>매장 티켓은 그 매장에서만, 대회사 티켓은 그 대회사의 협력 매장 어디서나 쓸 수 있습니다.</li>
        </ul>
        <div className="mt-4 flex flex-wrap gap-2 border-t-2 border-ink-700 pt-3">
          <Button size="sm" onClick={() => setDialog('password')} data-testid="wallet-password-open">비밀번호 바꾸기</Button>
          <Button size="sm" busy={busy} onClick={() => void logout()} data-testid="wallet-logout">로그아웃</Button>
          <span className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => setDialog('delete')} data-testid="wallet-delete-open">지갑 없애기</Button>
        </div>
      </Card>

      {dialog === 'password' && <PasswordDialog onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteDialog onClose={() => setDialog(null)} />}
    </div>
  )
}

export default function WalletPage() {
  const session = useWalletSession()
  return session ? <WalletHome key={session.token} token={session.token} /> : <WalletAuth />
}
