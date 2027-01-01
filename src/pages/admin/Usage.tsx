// 관리자: 이용 통계. 화면이 열린 횟수만 센 것이다 (누가 열었는지는 남기지 않는다).
import { Link } from 'react-router'
import { Card, ErrorNote, Loading, PageHeader } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { rpc } from '../../lib/api'
import { staff } from '../../lib/supabase'

interface Usage {
  days: { day: string; lobby: number; schedule: number; store: number; clock: number }[]
  stores: { store_id: string; name: string; store: number; clock: number }[]
}

const th = 'px-3 py-2 text-right text-xs font-bold text-ink-300 first:text-left'
const td = 'px-3 py-2 text-right font-num tabular-nums text-ink-100 first:text-left'

export default function UsagePage() {
  const q = useQuery('admin-usage', () => rpc<Usage>(staff(), 'admin_usage'))
  const days = q.data?.days ?? []
  const stores = q.data?.stores ?? []
  const sum = (key: 'lobby' | 'schedule' | 'store' | 'clock') => days.reduce((n, d) => n + d[key], 0)
  const tiles: [string, number][] = [['첫 화면', sum('lobby')], ['일정표', sum('schedule')], ['매장 화면', sum('store')], ['게임 화면', sum('clock')]]
  return (
    <div>
      <PageHeader
        title="이용 통계"
        description="최근 14일 동안 손님 화면이 열린 횟수입니다. 같은 탭에서 같은 화면은 한 번만 셉니다."
        actions={<button type="button" className="text-sm text-ink-300 underline underline-offset-2 hover:text-white" onClick={() => void q.reload()}>새로 고침</button>}
      />
      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : (
        <div className="space-y-6">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="usage-tiles">
            {tiles.map(([label, value]) => (
              <div key={label} className="oh-card px-4 py-3">
                <dt className="text-xs font-semibold text-ink-300">{label}</dt>
                <dd className="font-num text-2xl font-bold tabular-nums text-white">{value.toLocaleString('ko-KR')}</dd>
              </div>
            ))}
          </dl>
          <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
            <Card className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="usage-days">
                <caption className="border-b-2 border-ink-700 px-3 py-2.5 text-left text-sm font-bold text-white">날짜별</caption>
                <thead><tr><th scope="col" className={th}>날짜</th><th scope="col" className={th}>첫 화면</th><th scope="col" className={th}>일정표</th><th scope="col" className={th}>매장</th><th scope="col" className={th}>게임</th></tr></thead>
                <tbody className="divide-y divide-ink-700">
                  {days.map((d) => (
                    <tr key={d.day}>
                      <th scope="row" className={`${td} font-semibold`}>{Number(d.day.slice(5, 7))}월 {Number(d.day.slice(8))}일</th>
                      <td className={td}>{d.lobby}</td><td className={td}>{d.schedule}</td><td className={td}>{d.store}</td><td className={td}>{d.clock}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
            <Card className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="usage-stores">
                <caption className="border-b-2 border-ink-700 px-3 py-2.5 text-left text-sm font-bold text-white">매장별 (14일 합계)</caption>
                <thead><tr><th scope="col" className={th}>매장</th><th scope="col" className={th}>매장 화면</th><th scope="col" className={th}>게임 화면</th></tr></thead>
                <tbody className="divide-y divide-ink-700">
                  {stores.map((s) => (
                    <tr key={s.store_id}>
                      <th scope="row" className={`${td} font-semibold`}><Link to={`/admin/stores/${s.store_id}`} className="hover:underline">{s.name}</Link></th>
                      <td className={td}>{s.store}</td><td className={td}>{s.clock}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        </div>
      )}
    </div>
  )
}
