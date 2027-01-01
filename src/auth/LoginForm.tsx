// 로그인 화면 (매장용·관리자용이 같은 모양, 받는 계정만 다르다).
import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router'
import { Button, Field, Input } from '../components/ui'
import { messageOf } from '../lib/api'
import { useAuth, type Role } from './AuthProvider'
import { homeOf } from './RequireRole'

export function LoginForm({ role }: { role: Role }) {
  const auth = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const from = (location.state as { from?: string } | null)?.from
  const home = homeOf(role)
  // 이미 로그인돼 있으면 바로 들어간다
  if (auth.status === 'in' && auth.user && !busy) return <Navigate to={homeOf(auth.user.role)} replace />

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await auth.signIn(loginId, password, role)
      navigate(from && from.startsWith(home) ? from : home, { replace: true })
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  const admin = role === 'super_admin'
  return (
    <div className="flex min-h-dvh items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span aria-hidden="true" className="mx-auto mb-3 flex size-12 items-center justify-center rounded-xl bg-gold-400 text-2xl font-black text-ink-950">♠</span>
          <h1 className="text-xl font-bold text-white">{admin ? '관리자 로그인' : '매장 로그인'}</h1>
          <p className="mt-1 text-sm text-ink-300">
            {admin ? '서비스 관리자 전용 화면입니다.' : '발급받은 매장 아이디와 비밀번호로 로그인해 주세요.'}
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-ink-700 bg-ink-850 p-5" noValidate>
          <Field label="아이디">
            <Input
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              required
              name="login_id"
            />
          </Field>
          <Field label="비밀번호">
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
              name="password"
            />
          </Field>
          {(error ?? auth.error) && <p role="alert" className="text-sm text-red-300">{error ?? auth.error}</p>}
          <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full" disabled={loginId.trim() === '' || password === ''}>
            로그인
          </Button>
        </form>
        <p className="mt-4 text-center text-xs text-ink-400">
          {admin ? '매장 계정은 ' : '아이디·비밀번호를 잊으셨다면 서비스 관리자에게 문의해 주세요. '}
          {admin && <Link to="/store/login" className="underline underline-offset-2 hover:text-ink-200">매장 로그인</Link>}
          {admin && ' 화면을 이용해 주세요.'}
        </p>
        <p className="mt-2 text-center text-xs">
          <Link to="/" className="text-ink-400 underline underline-offset-2 hover:text-ink-200">토너먼트 현황 보기 (손님 화면)</Link>
        </p>
      </div>
    </div>
  )
}
