// 관리자: 모든 매장의 토너먼트 현황 (보기 전용).
import { useMemo } from 'react'
import { ClockRow } from '../../components/ClockRow'
import { EmptyState, ErrorNote, Loading, PageHeader } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import type { ClockData } from '../../data/types'
import { rpc } from '../../lib/api'
import { staff } from '../../lib/supabase'

export default function Live() {
  const q = useQuery('admin-clocks', () => rpc<ClockData[]>(staff(), 'admin_clocks'))

  const groups = useMemo(() => {
    const map = new Map<string, { name: string; clocks: ClockData[] }>()
    for (const c of q.data ?? []) {
      const entry = map.get(c.store_id) ?? { name: c.store.name, clocks: [] }
      entry.clocks.push(c)
      map.set(c.store_id, entry)
    }
    return [...map.entries()]
  }, [q.data])

  return (
    <div>
      <PageHeader
        title="전체 토너먼트"
        description="모든 매장에서 지금 열려 있는 게임입니다. 비공개 게임도 포함됩니다."
        actions={<button type="button" className="text-sm text-ink-300 underline underline-offset-2 hover:text-white" onClick={() => void q.reload()}>새로 고침</button>}
      />
      {q.error && <div className="mb-4"><ErrorNote message={q.error} onRetry={() => void q.reload()} /></div>}
      {q.loading && !q.data ? <Loading /> : groups.length === 0 ? (
        <EmptyState title="지금 열려 있는 게임이 없습니다" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map(([id, group]) => (
            <section key={id} className="overflow-hidden rounded-2xl border-2 border-ink-700 bg-ink-850">
              <h2 className="border-b border-ink-700 px-4 py-3 text-base font-bold text-white">{group.name}</h2>
              <ul className="divide-y divide-ink-700">
                {group.clocks.map((c) => (
                  <li key={c.id}>
                    <ClockRow clock={c} trailing={!c.is_public ? <span className="flex-none text-xs text-ink-400">비공개</span> : undefined} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
