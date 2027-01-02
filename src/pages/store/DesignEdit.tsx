// 디자인 에디터: 왼쪽에서 고치면 오른쪽 미리보기에 바로 보인다.
//   /store/designs/new?template=classic   새 디자인
//   /store/designs/{id}                   저장한 디자인 편집
//   /store/tournaments/{id}/design        이 토너먼트 전용 디자인
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useBlocker, useNavigate, useParams, useSearchParams } from 'react-router'
import { useMyStore } from '../../auth/AuthProvider'
import { ClockFace } from '../../components/ClockFace'
import { Button, Card, ErrorNote, Field, Input, Loading, Select, Toggle, cx, useAction, useFeedback } from '../../components/ui'
import { useQuery } from '../../data/hooks'
import { loadDesign, loadTournament, removeImage, removeImageIfUnused, uploadImage } from '../../data/store-api'
import {
  ANIMATIONS, ANIMATION_IDS, BG_MODES, FONTS, FONT_IDS, LAYOUTS, LAYOUT_IDS, LAYOUT_NAMES, TEMPLATES, TEMPLATE_IDS,
  isColor, sanitizeDesign, templateConfig, type BgMode, type DesignConfig, type TemplateId,
} from '../../design/config'
import { SCENES, sampleClock, type SceneId } from '../../design/sample'
import { unwrap, userError } from '../../lib/api'
import { assetUrl, staff } from '../../lib/supabase'
import { InfoPlacer } from './InfoPlacement'

/** 편집기의 탭: 모양(색·글꼴·배치)과 정보 배치(어떤 정보를 어디에 보여 줄지) */
const TABS = [
  { id: 'look', label: '모양' },
  { id: 'info', label: '정보 배치' },
] as const
type TabId = (typeof TABS)[number]['id']

const BG_LABEL: Record<BgMode, string> = { solid: '한 가지 색', linear: '두 색 (비스듬히)', radial: '두 색 (가운데에서 퍼짐)' }

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="mb-3 text-sm font-bold text-white">{title}</h2>
      <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">{children}</div>
    </Card>
  )
}

function ColorField({ label, value, onChange }: { label: string; value: string; onChange(next: string): void }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <div>
      <span className="mb-1.5 block text-sm font-medium text-ink-200">{label}</span>
      <div className="flex items-center gap-2">
        <input type="color" value={value} aria-label={`${label} 고르기`} onChange={(e) => onChange(e.target.value)} className="h-10 w-12 flex-none cursor-pointer rounded-xl border-2 border-ink-600 bg-ink-900 p-1" />
        <Input
          value={text ?? value}
          maxLength={7}
          spellCheck={false}
          aria-label={`${label} 색 코드`}
          className="font-mono"
          onChange={(e) => {
            const next = e.target.value.trim()
            setText(next)
            if (isColor(next)) onChange(next.toLowerCase())
          }}
          onBlur={() => setText(null)}
        />
      </div>
    </div>
  )
}

function Slider({ label, value, min, max, step, onChange, format }: {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange(next: number): void
  format?: (v: number) => string
}) {
  return (
    <label className="block">
      <span className="mb-1.5 flex items-center justify-between text-sm font-medium text-ink-200">
        {label}
        <span className="font-num text-xs text-ink-300">{format ? format(value) : value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-10 w-full accent-gold-400" />
    </label>
  )
}

const percent = (v: number) => `${Math.round(v * 100)}%`

interface EditorProps {
  title: string
  back: { to: string; label: string }
  /** null 이면 이름 칸이 없다 (토너먼트 전용 디자인) */
  initialName: string | null
  initial: DesignConfig
  previewName: string
  /** 아직 저장된 적 없는 새 디자인인가 (저장 버튼이 처음부터 켜진다) */
  fresh: boolean
  onSave(config: DesignConfig, name: string): Promise<void>
  note?: ReactNode
}

function Editor({ title, back, initialName, initial, previewName, fresh, onSave, note }: EditorProps) {
  const store = useMyStore()
  const feedback = useFeedback()
  const [config, setConfig] = useState<DesignConfig>(initial)
  const [name, setName] = useState(initialName ?? '')
  const [saved, setSaved] = useState(() => (fresh ? '' : JSON.stringify([initial, initialName ?? ''])))
  const [scene, setScene] = useState<SceneId>('running')
  const [tall, setTall] = useState(false)
  const [tab, setTab] = useState<TabId>('look')
  const [run, busy] = useAction()
  const fileRef = useRef<HTMLInputElement>(null)
  /** 이 화면에서 올렸지만 아직 저장하지 않은 배경 이미지 */
  const uploaded = useRef<string[]>([])
  const leaving = useRef(false)

  const set = <K extends keyof DesignConfig>(key: K, value: DesignConfig[K]) => setConfig((c) => ({ ...c, [key]: value }))
  const dirty = saved !== JSON.stringify([config, name])
  const clock = useMemo(() => sampleClock(store, scene, previewName), [store, scene, previewName])
  // 배치 샘플: 지금 편집 중인 디자인을 배치만 바꿔 작게 보여 준다
  const layoutSample = useMemo(() => sampleClock(store, 'running', previewName), [store, previewName])
  const layoutDesigns = useMemo(() => new Map(LAYOUT_IDS.map((id) => [id, { ...config, layout: id }])), [config])
  const layoutDesign = (id: DesignConfig['layout']) => layoutDesigns.get(id)!

  const dirtyRef = useRef(dirty)
  useEffect(() => {
    dirtyRef.current = dirty
  }, [dirty])
  const blocker = useBlocker(() => dirtyRef.current && !leaving.current)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    void feedback.confirm({ title: '저장하지 않고 나갈까요?', body: '고친 내용이 사라집니다.', confirmLabel: '나가기', danger: true })
      .then((sure) => (sure ? blocker.proceed() : blocker.reset()))
  }, [blocker, feedback])
  useEffect(() => {
    if (!dirty) return
    const onUnload = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', onUnload)
    return () => window.removeEventListener('beforeunload', onUnload)
  }, [dirty])

  const applyTemplate = async (id: TemplateId) => {
    if (id === config.template && !dirty) return
    const sure = await feedback.confirm({ title: '템플릿을 적용할까요?', body: '색·글꼴·배치가 템플릿의 값으로 바뀝니다. 배경 이미지와 정보 배치는 그대로 둡니다.', confirmLabel: '적용' })
    // 정보 배치는 매장이 직접 놓은 것이라 템플릿을 바꿔도 그대로 둔다
    if (sure) setConfig((c) => ({ ...templateConfig(id), bgImage: c.bgImage, bgDim: c.bgDim, infoLeft: c.infoLeft, infoRight: c.infoRight }))
  }

  const pickImage = (file: File | undefined) => run(async () => {
    if (!file) return
    const path = await uploadImage(store.id, file, 'bg')
    uploaded.current.push(path)
    set('bgImage', path)
  })

  const save = () => run(async () => {
    const trimmed = name.trim()
    if (initialName !== null && trimmed === '') throw userError('디자인 이름을 입력해 주세요.')
    const clean = sanitizeDesign(config)
    const before = (JSON.parse(saved || '[{}]') as [Partial<DesignConfig>])[0].bgImage ?? ''
    leaving.current = true
    try {
      await onSave(clean, trimmed)
    } finally {
      leaving.current = false
    }
    setSaved(JSON.stringify([config, name]))
    // 저장에 쓰이지 않은 올린 이미지와, 더 이상 쓰는 곳이 없는 이전 배경을 정리한다
    for (const path of uploaded.current) if (path !== clean.bgImage) void removeImage(path)
    uploaded.current = []
    if (before && before !== clean.bgImage) void removeImageIfUnused(before)
  })

  const bgUrl = assetUrl('images', config.bgImage)

  return (
    <div className="pb-24">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link to={back.to} className="text-sm text-ink-300 hover:text-white">‹ {back.label}</Link>
        <h1 className="min-w-0 flex-1 truncate text-xl font-bold text-white">{title}</h1>
      </div>
      {note}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* 미리보기: 좁은 화면에서는 위에, 넓은 화면에서는 오른쪽에 붙어 있다 */}
        <div className="xl:order-2">
          <div className="sticky top-[104px] z-10 space-y-2 rounded-2xl border-2 border-ink-700 bg-ink-900 p-2 lg:top-3">
            <div className={cx('mx-auto overflow-hidden rounded-lg', tall ? 'aspect-[9/16] max-h-[60dvh]' : 'aspect-video')} data-testid="design-preview">
              <ClockFace clock={clock} design={config} />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {SCENES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={scene === s.id}
                  onClick={() => setScene(s.id)}
                  className={cx('rounded-md px-2.5 py-1.5 text-xs font-medium', scene === s.id ? 'bg-ink-600 text-white' : 'text-ink-300 hover:bg-ink-800 hover:text-white')}
                >
                  {s.label}
                </button>
              ))}
              <span className="flex-1" />
              <button type="button" onClick={() => setTall((v) => !v)} className="rounded-lg border-2 border-ink-600 px-2.5 py-1.5 text-xs text-ink-200 hover:bg-ink-800">
                {tall ? '가로 화면으로' : '세로 화면(휴대폰)으로'}
              </button>
            </div>
          </div>
        </div>

        <div className="min-w-0 space-y-4 xl:order-1">
          <Section title="이름과 템플릿">
            {initialName !== null && (
              <Field label="디자인 이름" className="sm:col-span-2">
                <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="예: 우리 매장 기본" name="design_name" />
              </Field>
            )}
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-sm font-medium text-ink-200">템플릿</span>
              <div className="flex flex-wrap gap-1.5">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    title={t.description}
                    onClick={() => void applyTemplate(t.id)}
                    className={cx('rounded-lg border px-3 py-2 text-sm font-medium', config.template === t.id ? 'border-gold-400 bg-gold-400/15 text-gold-300' : 'border-ink-600 text-ink-100 hover:bg-ink-800')}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
          </Section>

          <div role="tablist" aria-label="편집할 내용" className="flex gap-1.5 rounded-2xl border-2 border-ink-700 bg-ink-900 p-1.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`design-tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={tab === t.id ? `design-panel-${t.id}` : undefined}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => {
                  // 탭 사이는 좌우 화살표로 옮긴다
                  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
                  e.preventDefault()
                  const at = TABS.findIndex((x) => x.id === t.id)
                  const next = TABS[(at + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length].id
                  setTab(next)
                  document.getElementById(`design-tab-${next}`)?.focus()
                }}
                className={cx('flex-1 rounded-xl px-3 py-2 text-sm font-semibold', tab === t.id ? 'border-2 border-[color:var(--line)] bg-gold-400 text-night' : 'text-ink-200 hover:bg-ink-800 hover:text-white')}
                data-testid={`design-tab-${t.id}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'info' && (
            <div role="tabpanel" id="design-panel-info" aria-labelledby="design-tab-info" className="space-y-4">
              <InfoPlacer
                value={{ left: config.infoLeft, right: config.infoRight }}
                layout={config.layout}
                onChange={(next) => setConfig((c) => ({ ...c, infoLeft: next.left, infoRight: next.right }))}
              />
              <Section title="그 밖의 표시 항목">
                <Toggle checked={config.showNext} onChange={(v) => set('showNext', v)} label="다음 레벨" />
                <Toggle checked={config.showAnte} onChange={(v) => set('showAnte', v)} label="ANTE" />
                <Toggle checked={config.showProgress} onChange={(v) => set('showProgress', v)} label="레벨 진행 막대" />
                <Toggle checked={config.showStore} onChange={(v) => set('showStore', v)} label="매장 이름" />
                <Toggle checked={config.showLogo} onChange={(v) => set('showLogo', v)} label="로고" hint="게임 로고가 없으면 매장 로고를 씁니다." />
                <Toggle checked={config.showWallClock} onChange={(v) => set('showWallClock', v)} label="현재 시각" />
                <Toggle checked={config.showAlerts} onChange={(v) => set('showAlerts', v)} label="알림 띠" hint="레벨이 바뀌거나 브레이크가 시작·종료될 때 화면 위에 잠깐 보여 줍니다." />
              </Section>
            </div>
          )}

          {tab === 'look' && (
          <div role="tabpanel" id="design-panel-look" aria-labelledby="design-tab-look" className="space-y-4">
          <Section title="배치와 효과">
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-sm font-medium text-ink-200">배치 <span className="font-normal text-ink-400">— 샘플을 눌러 고르세요. 지금 고친 색과 글꼴 그대로 보여 줍니다.</span></span>
              <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3" role="radiogroup" aria-label="배치">
                {LAYOUT_IDS.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={config.layout === id}
                    title={LAYOUTS[id]}
                    onClick={() => set('layout', id)}
                    className={cx(
                      'rounded-xl border p-1.5 text-left transition-colors',
                      config.layout === id ? 'border-gold-400 bg-gold-400/10' : 'border-ink-600 hover:border-ink-400',
                    )}
                    data-testid={`layout-${id}`}
                  >
                    <div className="pointer-events-none aspect-video overflow-hidden rounded-lg"><ClockFace clock={layoutSample} design={layoutDesign(id)} /></div>
                    <p className={cx('mt-1.5 truncate px-1 text-xs font-semibold', config.layout === id ? 'text-gold-300' : 'text-ink-100')}>{LAYOUT_NAMES[id]}</p>
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-ink-400">{LAYOUTS[config.layout]}. 휴대폰처럼 세로로 긴 화면에서는 어느 배치든 위아래로 쌓여 보입니다.</p>
            </div>
            <Field label="움직임 효과">
              <Select value={config.animation} onChange={(e) => set('animation', e.target.value as DesignConfig['animation'])}>
                {ANIMATION_IDS.map((id) => <option key={id} value={id}>{ANIMATIONS[id]}</option>)}
              </Select>
            </Field>
            <Slider label="남은 시간 강조 시작" value={config.warnSeconds} min={0} max={300} step={10} onChange={(v) => set('warnSeconds', v)} format={(v) => (v === 0 ? '끔' : `${v}초 전부터`)} />
            <ColorField label="강조 색 (시간이 얼마 안 남았을 때)" value={config.warnColor} onChange={(v) => set('warnColor', v)} />
          </Section>

          <Section title="배경">
            <Field label="배경 모양">
              <Select value={config.bgMode} onChange={(e) => set('bgMode', e.target.value as BgMode)}>
                {BG_MODES.map((id) => <option key={id} value={id}>{BG_LABEL[id]}</option>)}
              </Select>
            </Field>
            <span className="hidden sm:block" />
            <ColorField label="배경색" value={config.bgColor} onChange={(v) => set('bgColor', v)} />
            {config.bgMode !== 'solid' && <ColorField label="배경색 2" value={config.bgColor2} onChange={(v) => set('bgColor2', v)} />}
            <div className="sm:col-span-2">
              <span className="mb-1.5 block text-sm font-medium text-ink-200">배경 이미지</span>
              <div className="flex flex-wrap items-center gap-3">
                {bgUrl ? <img src={bgUrl} alt="배경 이미지" className="h-14 w-24 rounded-lg object-cover" /> : (
                  <span className="flex h-14 w-24 items-center justify-center rounded-lg border border-dashed border-ink-600 text-xs text-ink-400">없음</span>
                )}
                <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { void pickImage(e.target.files?.[0]); e.target.value = '' }} />
                <Button disabled={busy} onClick={() => fileRef.current?.click()}>{bgUrl ? '바꾸기' : '이미지 올리기'}</Button>
                {bgUrl && <Button variant="ghost" disabled={busy} onClick={() => set('bgImage', '')}>빼기</Button>}
              </div>
              <span className="mt-1 block text-xs text-ink-400">PNG · JPG · WEBP · GIF, 5MB 이하. 글자가 잘 보이도록 어둡게 깔립니다.</span>
            </div>
            {bgUrl && <Slider label="배경 이미지 어둡게" value={config.bgDim} min={0} max={0.9} step={0.05} onChange={(v) => set('bgDim', v)} format={percent} />}
          </Section>

          <Section title="글꼴">
            <Field label="게임 이름">
              <Select value={config.titleFont} onChange={(e) => set('titleFont', e.target.value as DesignConfig['titleFont'])}>
                {FONT_IDS.map((id) => <option key={id} value={id}>{FONTS[id].label}</option>)}
              </Select>
            </Field>
            <Field label="타이머">
              <Select value={config.timerFont} onChange={(e) => set('timerFont', e.target.value as DesignConfig['timerFont'])} name="design_timer_font">
                {FONT_IDS.map((id) => <option key={id} value={id}>{FONTS[id].label}</option>)}
              </Select>
            </Field>
            <Field label="블라인드·레벨">
              <Select value={config.blindsFont} onChange={(e) => set('blindsFont', e.target.value as DesignConfig['blindsFont'])}>
                {FONT_IDS.map((id) => <option key={id} value={id}>{FONTS[id].label}</option>)}
              </Select>
            </Field>
          </Section>

          <Section title="글자 크기">
            <Slider label="게임 이름" value={config.titleScale} min={0.6} max={1.5} step={0.05} onChange={(v) => set('titleScale', v)} format={percent} />
            <Slider label="레벨 표시" value={config.levelScale} min={0.6} max={1.5} step={0.05} onChange={(v) => set('levelScale', v)} format={percent} />
            <Slider label="타이머" value={config.timerScale} min={0.6} max={1.3} step={0.05} onChange={(v) => set('timerScale', v)} format={percent} />
            <Slider label="블라인드" value={config.blindsScale} min={0.6} max={1.4} step={0.05} onChange={(v) => set('blindsScale', v)} format={percent} />
            <Slider label="부가 정보" value={config.infoScale} min={0.6} max={1.5} step={0.05} onChange={(v) => set('infoScale', v)} format={percent} />
            <Slider label="로고" value={config.logoScale} min={0.5} max={2} step={0.1} onChange={(v) => set('logoScale', v)} format={percent} />
            <p className="text-xs text-ink-400 sm:col-span-2">글자를 키워 화면에 다 들어가지 않으면 전체가 자동으로 줄어들어, 겹치거나 잘리지 않습니다.</p>
          </Section>

          <Section title="글자 색">
            <ColorField label="기본 글자" value={config.textColor} onChange={(v) => set('textColor', v)} />
            <ColorField label="보조 글자" value={config.mutedColor} onChange={(v) => set('mutedColor', v)} />
            <ColorField label="레벨·강조" value={config.accentColor} onChange={(v) => set('accentColor', v)} />
            <ColorField label="타이머" value={config.timerColor} onChange={(v) => set('timerColor', v)} />
            <ColorField label="블라인드" value={config.blindsColor} onChange={(v) => set('blindsColor', v)} />
            <ColorField label="브레이크" value={config.breakColor} onChange={(v) => set('breakColor', v)} />
          </Section>

          <Section title="블록">
            <ColorField label="블록 색" value={config.panelColor} onChange={(v) => set('panelColor', v)} />
            <Slider label="블록 진하기" value={config.panelOpacity} min={0} max={1} step={0.05} onChange={(v) => set('panelOpacity', v)} format={percent} />
            <Slider label="모서리 둥글기" value={config.radius} min={0} max={6} step={0.5} onChange={(v) => set('radius', v)} />
          </Section>
          </div>
          )}
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-700 bg-ink-950/95 backdrop-blur lg:left-[232px]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-3 px-4 py-3 sm:px-6">
          {dirty && <span className="text-xs text-amber-300">저장하지 않은 변경이 있습니다</span>}
          <Button disabled={!dirty || busy} onClick={() => { setConfig(initial); setName(initialName ?? '') }}>처음으로 되돌리기</Button>
          <Button variant="primary" busy={busy} disabled={!dirty || (initialName !== null && name.trim() === '')} onClick={() => void save()} data-testid="design-save">저장</Button>
        </div>
      </div>
    </div>
  )
}

/** 저장해 두고 여러 게임에 쓰는 디자인 */
export default function DesignEdit() {
  const { designId = 'new' } = useParams()
  const [params] = useSearchParams()
  const isNew = designId === 'new'
  const store = useMyStore()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery(isNew ? null : `design:${designId}`, () => loadDesign(designId))

  const template = params.get('template')
  const blank = useMemo(() => templateConfig((TEMPLATE_IDS as readonly string[]).includes(template ?? '') ? (template as TemplateId) : 'classic'), [template])

  if (!isNew && q.loading && !q.data) return <Loading />
  if (!isNew && !q.data) return <ErrorNote message={q.error ?? '디자인을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.'} onRetry={() => navigate('/store/designs')} />

  const row = q.data
  return (
    <Editor
      key={isNew ? `new:${template}` : `${designId}:${row!.updated_at}`}
      title={isNew ? '새 디자인' : row!.name}
      back={{ to: '/store/designs', label: '디자인 관리' }}
      initialName={isNew ? '' : row!.name}
      initial={isNew ? blank : sanitizeDesign(row!.config)}
      previewName="MAIN EVENT"
      fresh={isNew}
      onSave={async (config, name) => {
        if (isNew) {
          const made = unwrap(await staff().from('designs').insert({ store_id: store.id, name, config }).select('id').single()) as { id: string }
          feedback.ok('디자인을 저장했습니다.')
          navigate(`/store/designs/${made.id}`, { replace: true })
          return
        }
        unwrap(await staff().from('designs').update({ name, config }).eq('id', designId).select('id'))
        feedback.ok('저장했습니다. 이 디자인을 쓰는 화면에 바로 반영됩니다.')
      }}
    />
  )
}

/** 한 토너먼트에만 쓰는 전용 디자인 (tournaments.design_config) */
export function TournamentDesign() {
  const { tournamentId = '' } = useParams()
  const navigate = useNavigate()
  const feedback = useFeedback()
  const q = useQuery(`tournament:${tournamentId}`, () => loadTournament(tournamentId))
  const [run, busy] = useAction()

  if (q.loading && !q.data) return <Loading />
  if (!q.data) return <ErrorNote message={q.error ?? '토너먼트를 찾을 수 없습니다.'} onRetry={() => navigate('/store/tournaments')} />

  const t = q.data
  const has = t.design_config !== null && typeof t.design_config === 'object'
  const clear = () => run(async () => {
    const sure = await feedback.confirm({ title: '전용 디자인을 지울까요?', body: '이 게임은 토너먼트 설정에서 고른 디자인(없으면 매장 기본 디자인)으로 돌아갑니다.', confirmLabel: '지우기', danger: true })
    if (!sure) return
    unwrap(await staff().from('tournaments').update({ design_config: null }).eq('id', t.id).select('id'))
    void removeImageIfUnused((t.design_config as { bgImage?: string } | null)?.bgImage)
    feedback.ok('전용 디자인을 지웠습니다.')
    navigate(`/store/tournaments/${t.id}`)
  })

  return (
    <Editor
      key={`${t.id}:${JSON.stringify(t.design_config ?? null).length}`}
      title={`${t.name} 전용 디자인`}
      back={{ to: `/store/tournaments/${t.id}`, label: '토너먼트 설정' }}
      initialName={null}
      initial={sanitizeDesign(t.design_config)}
      previewName={t.name}
      fresh={!has}
      note={
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border-2 border-ink-600 bg-ink-850 px-4 py-2.5 text-sm text-ink-200">
          <span className="min-w-0 flex-1">이 게임에만 적용되는 디자인입니다. 저장하면 토너먼트 설정에서 고른 디자인보다 먼저 쓰입니다.</span>
          {has && <Button size="sm" variant="danger" busy={busy} onClick={() => void clear()}>전용 디자인 지우기</Button>}
        </div>
      }
      onSave={async (config) => {
        unwrap(await staff().from('tournaments').update({ design_config: config }).eq('id', t.id).select('id'))
        await q.reload()
        feedback.ok('저장했습니다. 이 게임의 화면에 바로 반영됩니다.')
      }}
    />
  )
}
