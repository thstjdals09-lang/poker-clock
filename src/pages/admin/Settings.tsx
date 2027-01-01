// 관리자: 서비스 전체 설정.
import { useEffect, useState } from 'react'
import { Button, Card, ErrorNote, Field, Input, Loading, PageHeader, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { rpc, unwrap } from '../../lib/api'
import { staff } from '../../lib/supabase'

interface SettingRow {
  key: string
  value: unknown
}

export default function Settings() {
  const feedback = useFeedback()
  const q = useQuery('admin-settings', async () => {
    const rows = unwrap(await staff().from('public_settings').select('key, value')) as SettingRow[]
    const map = new Map(rows.map((r) => [r.key, r.value]))
    return {
      site_name: typeof map.get('site_name') === 'string' ? (map.get('site_name') as string) : '',
      notice: typeof map.get('notice') === 'string' ? (map.get('notice') as string) : '',
      allow_video_upload: map.get('allow_video_upload') !== false,
    }
  })
  const [form, setForm] = useState({ site_name: '', notice: '', allow_video_upload: true })
  const [run, busy] = useAction()

  const loaded = q.data
  useEffect(() => {
    if (loaded) setForm(loaded)
  }, [loaded])

  if (q.loading && !loaded) return <Loading />
  if (!loaded) return <ErrorNote message={q.error ?? '설정을 불러오지 못했습니다.'} onRetry={() => void q.reload()} />

  const dirty = JSON.stringify(form) !== JSON.stringify(loaded)
  const save = () => run(async () => {
    const client = staff()
    if (form.site_name !== loaded.site_name) await rpc(client, 'admin_set_setting', { p_key: 'site_name', p_value: form.site_name.trim() })
    if (form.notice !== loaded.notice) await rpc(client, 'admin_set_setting', { p_key: 'notice', p_value: form.notice.trim() })
    if (form.allow_video_upload !== loaded.allow_video_upload) {
      await rpc(client, 'admin_set_setting', { p_key: 'allow_video_upload', p_value: form.allow_video_upload })
    }
    await q.reload()
    feedback.ok('저장했습니다.')
  })

  return (
    <div>
      <PageHeader title="서비스 설정" description="모든 매장과 손님 화면에 적용됩니다." />
      <Card className="max-w-2xl space-y-5 p-5">
        <Field label="서비스 이름" hint="손님 화면의 브라우저 탭 제목에 쓰이고, 넓은 화면에서는 로고 옆에 함께 적힙니다. OVERLAY HUNTER 그대로이거나 비워 두면 로고만 보입니다.">
          <Input value={form.site_name} maxLength={40} onChange={(e) => setForm({ ...form, site_name: e.target.value })} />
        </Field>
        <Field label="공지" hint="손님 첫 화면 위쪽에 표시됩니다. 비워 두면 표시하지 않습니다.">
          <Textarea value={form.notice} maxLength={300} onChange={(e) => setForm({ ...form, notice: e.target.value })} />
        </Field>
        <Toggle
          checked={form.allow_video_upload}
          onChange={(v) => setForm({ ...form, allow_video_upload: v })}
          label="매장의 브레이크 영상 업로드 허용"
          hint="끄면 새 영상 파일을 올릴 수 없습니다 (YouTube 주소 등록과 이미 올린 영상은 계속 쓸 수 있습니다). 저장 공간이 부족할 때 사용합니다."
        />
        <div className="flex justify-end">
          <Button variant="primary" busy={busy} disabled={!dirty} onClick={() => void save()}>저장</Button>
        </div>
      </Card>
    </div>
  )
}
