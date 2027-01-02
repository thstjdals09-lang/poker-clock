// 주소와 화면 연결.
//   손님:   /  ·  /schedule  ·  /s/{매장}  ·  /c/{클락}  ·  /seats/{게임}  ·  /wallet  ·  /apply  ·  /terms
//   매장:   /store/login  ·  /store/...
//   관리자: /admin/login  ·  /admin/...
// 손님 화면과 운영 화면은 코드 묶음도 나뉜다. 손님이 받는 파일에는 운영 화면 코드가 들어 있지 않다.
import type { ComponentType } from 'react'
import { createHashRouter, isRouteErrorResponse, Link, Navigate, RouterProvider, useRouteError } from 'react-router'
import { Button, FeedbackProvider } from './components/ui'
import { env } from './lib/env'
import { reportError } from './lib/error-report'
import ClockPage from './pages/guest/ClockPage'
import GuestLayout from './pages/guest/GuestLayout'
import Lobby from './pages/guest/Lobby'
import Apply from './pages/guest/Apply'
import Schedule from './pages/guest/Schedule'
import SeatsPage from './pages/guest/SeatsPage'
import Terms from './pages/guest/Terms'
import WalletPage from './pages/guest/WalletPage'
import StorePage from './pages/guest/StorePage'

function Problem({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="text-xl font-bold text-white">{title}</h1>
      <p className="max-w-md text-sm text-ink-300">{detail}</p>
      <div className="flex gap-2">
        <Button onClick={() => window.location.reload()}>새로 고침</Button>
        <Link to="/"><Button variant="primary">첫 화면으로</Button></Link>
      </div>
    </div>
  )
}

function RouteError() {
  const error = useRouteError()
  console.error(error)
  if (!isRouteErrorResponse(error)) reportError(error)
  if (isRouteErrorResponse(error) && error.status === 404) {
    return <Problem title="없는 주소입니다" detail="주소를 다시 확인해 주세요." />
  }
  return <Problem title="화면을 표시하지 못했습니다" detail="잠시 뒤 새로 고쳐 주세요. 새 버전이 올라온 직후라면 새로 고침으로 해결됩니다." />
}

const page = <T extends { default: ComponentType }>(load: () => Promise<T>) => ({
  lazy: async () => ({ Component: (await load()).default }),
})

const router = createHashRouter([
  {
    errorElement: <RouteError />,
    children: [
      {
        element: <GuestLayout />,
        children: [
          { path: '/', element: <Lobby /> },
          { path: 'schedule', element: <Schedule /> },
          { path: 's/:slug', element: <StorePage /> },
          { path: 'seats/:tournamentId', element: <SeatsPage /> },
          { path: 'wallet', element: <WalletPage /> },
          { path: 'apply', element: <Apply /> },
          { path: 'terms', element: <Terms /> },
          // 예전 손님용 멀티뷰 주소. 지금은 매장 운영 화면(/store/multi)에만 있다.
          { path: 'multi', element: <Navigate to="/" replace /> },
        ],
      },
      { path: 'c/:clockId', element: <ClockPage /> },
      {
        ...page(() => import('./pages/staff/StaffRoot')),
        children: [
          { path: 'store/login', ...page(() => import('./pages/staff/StoreLogin')) },
          { path: 'admin/login', ...page(() => import('./pages/staff/AdminLogin')) },
          {
            path: 'store',
            ...page(() => import('./pages/store/StoreLayout')),
            children: [
              // 직원도 쓰는 화면: 진행 조작·좌석·참가 등록과 내 계정
              { index: true, ...page(() => import('./pages/store/Dashboard')) },
              { path: 'clocks', ...page(() => import('./pages/store/Clocks')) },
              { path: 'clocks/:clockId', ...page(() => import('./pages/store/ClockControl')) },
              { path: 'multi', ...page(() => import('./pages/store/StoreMulti')) },
              { path: 'seats/:tournamentId', ...page(() => import('./pages/store/Seats')) },
              { path: 'tickets', ...page(() => import('./pages/store/Tickets')) },
              { path: 'tickets/:tournamentId', ...page(() => import('./pages/store/TicketDesk')) },
              { path: 'settings', ...page(() => import('./pages/store/Settings')) },
              // 운영자만 쓰는 화면
              {
                ...page(() => import('./pages/store/OperatorOnly')),
                children: [
                  { path: 'tournaments', ...page(() => import('./pages/store/Tournaments')) },
                  { path: 'tournaments/:tournamentId', ...page(() => import('./pages/store/TournamentEdit')) },
                  { path: 'structures', ...page(() => import('./pages/store/Structures')) },
                  { path: 'structures/:structureId', ...page(() => import('./pages/store/StructureEdit')) },
                  { path: 'tournaments/:tournamentId/design', lazy: async () => ({ Component: (await import('./pages/store/DesignEdit')).TournamentDesign }) },
                  { path: 'designs', ...page(() => import('./pages/store/Designs')) },
                  { path: 'designs/:designId', ...page(() => import('./pages/store/DesignEdit')) },
                  { path: 'promos', ...page(() => import('./pages/store/Promos')) },
                  { path: 'poster', ...page(() => import('./pages/store/QrPoster')) },
                  { path: 'staff', ...page(() => import('./pages/store/Staff')) },
                ],
              },
            ],
          },
          {
            path: 'admin',
            ...page(() => import('./pages/admin/AdminLayout')),
            children: [
              { index: true, ...page(() => import('./pages/admin/Stores')) },
              { path: 'stores/:storeId', ...page(() => import('./pages/admin/StoreDetail')) },
              { path: 'live', ...page(() => import('./pages/admin/Live')) },
              { path: 'tickets', ...page(() => import('./pages/admin/Tickets')) },
              { path: 'videos', ...page(() => import('./pages/admin/Videos')) },
              { path: 'inbox', ...page(() => import('./pages/admin/Inbox')) },
              { path: 'usage', ...page(() => import('./pages/admin/Usage')) },
              { path: 'settings', ...page(() => import('./pages/admin/Settings')) },
            ],
          },
        ],
      },
      { path: '*', element: <Problem title="없는 주소입니다" detail="주소를 다시 확인해 주세요." /> },
    ],
  },
])

export default function App() {
  if (!env.configured) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <h1 className="text-xl font-bold text-white">서버 설정이 필요합니다</h1>
        <p className="max-w-md text-sm leading-relaxed text-ink-300">
          VITE_SUPABASE_URL 과 VITE_SUPABASE_ANON_KEY 가 설정되지 않았습니다. 설정 방법은 README 의 “실행” 항목을 참고해 주세요.
        </p>
      </div>
    )
  }
  return (
    <FeedbackProvider>
      <RouterProvider router={router} />
    </FeedbackProvider>
  )
}
