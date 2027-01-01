// 매장 등록 신청: 이 서비스를 쓰고 싶은 매장이 연락처를 남긴다. 관리자가 확인한 뒤 계정을 만들어 연락한다.
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { Button, Card, Field, Input, Textarea, useAction } from '../../components/ui'
import { rpc, userError } from '../../lib/api'
import { guest } from '../../lib/supabase'

const ERRORS: Record<string, string> = {
  invalid: '매장 이름과 연락처를 확인해 주세요.',
  busy: '오늘은 신청을 더 받을 수 없습니다. 내일 다시 시도해 주세요.',
}

export default function Apply() {
  const [form, setForm] = useState({ store_name: '', contact: '', region: '', message: '' })
  const [done, setDone] = useState(false)
  const [run, busy] = useAction()
  const ready = form.store_name.trim().length >= 1 && form.contact.trim().length >= 3

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void run(async () => {
      const res = await rpc<{ ok: boolean; error?: string }>(guest(), 'apply_store', { p: form })
      if (!res.ok) throw userError(ERRORS[res.error ?? ''] ?? '신청을 접수하지 못했습니다.')
      setDone(true)
    })
  }

  if (done) {
    return (
      <Card className="mx-auto max-w-xl p-6 text-center" data-testid="apply-done">
        <h1 className="text-xl font-black text-white">신청이 접수되었습니다</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-200">남겨 주신 연락처로 확인 뒤 연락드리겠습니다. 매장 계정은 관리자가 직접 만들어 드립니다.</p>
        <Link to="/" className="mt-4 inline-block text-sm font-semibold text-gold-300 underline underline-offset-2">첫 화면으로</Link>
      </Card>
    )
  }

  return (
    <div className="mx-auto max-w-xl">
      <h1 className="text-[26px] leading-tight font-black tracking-tight text-white sm:text-4xl">매장 <span className="oh-mark">등록 신청</span></h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-300">
        홀덤 매장이라면 무료로 쓸 수 있습니다. 토너먼트 클락, TV 화면, 게임 일정과 이벤트 안내를 한 곳에서 운영합니다.
      </p>
      <Card className="mt-5 p-5">
        <form onSubmit={submit} className="grid gap-4" data-testid="apply-form">
          <Field label="매장 이름">
            <Input name="store_name" value={form.store_name} maxLength={60} required onChange={(e) => setForm({ ...form, store_name: e.target.value })} />
          </Field>
          <Field label="연락처" hint="전화번호, 카카오톡 아이디, 이메일 중 편한 것">
            <Input name="contact" value={form.contact} maxLength={80} required onChange={(e) => setForm({ ...form, contact: e.target.value })} />
          </Field>
          <Field label="지역 (선택)">
            <Input name="region" value={form.region} maxLength={100} placeholder="예: 서울 강남구" onChange={(e) => setForm({ ...form, region: e.target.value })} />
          </Field>
          <Field label="하고 싶은 말 (선택)">
            <Textarea name="message" value={form.message} maxLength={500} rows={3} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          </Field>
          <p className="text-xs leading-relaxed text-ink-300">
            적어 주신 내용은 등록 상담에만 쓰고, 처리가 끝난 뒤 30일이 지나면 지웁니다. 자세한 내용은 <Link to="/terms" className="font-semibold text-gold-300 underline underline-offset-2">이용 안내</Link>에 있습니다.
          </p>
          <div><Button type="submit" variant="primary" disabled={!ready} busy={busy} data-testid="apply-submit">신청하기</Button></div>
        </form>
      </Card>
    </div>
  )
}
