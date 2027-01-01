// 브레이크 영상 관리: 유튜브 주소로 등록하거나 파일을 올린다. 어느 게임·어느 브레이크에 틀지는 토너먼트 설정과 스트럭쳐에서 정한다.
import { PlayIcon } from '../../components/icons'
import { useEffect, useRef, useState } from 'react'
import { useMyStore } from '../../auth/AuthProvider'
import { Badge, Button, EmptyState, ErrorNote, Field, Input, Loading, Modal, PageHeader, Textarea, Toggle, useAction, useFeedback } from '../../components/ui'
import { youtubeIdOf, youtubeThumb } from '../../data/break-video'
import { useQuery } from '../../data/hooks'
import {
  VIDEO_MAX_BYTES, captureThumbnail, loadStorageUsage, loadVideos, removeImage, removeVideoFile, uploadImage, uploadVideo, videoFileProblem,
  type VideoRow,
} from '../../data/store-api'
import { unwrap, userError } from '../../lib/api'
import { assetUrl, staff } from '../../lib/supabase'

const mb = (bytes: number) => (bytes / 1048576).toFixed(bytes >= 10 * 1048576 ? 0 : 1)

export const videoThumb = (v: Pick<VideoRow, 'source' | 'youtube_id' | 'thumbnail_path'>): string | null =>
  assetUrl('images', v.thumbnail_path) ?? (v.source === 'youtube' && v.youtube_id ? youtubeThumb(v.youtube_id) : null)

function Thumb({ video, className }: { video: Pick<VideoRow, 'source' | 'youtube_id' | 'thumbnail_path'>; className?: string }) {
  const src = videoThumb(video)
  return (
    <div className={`relative aspect-video overflow-hidden rounded-lg bg-ink-800 ${className ?? ''}`}>
      {src
        ? <img src={src} alt="" loading="lazy" className="size-full object-cover" />
        : <span className="flex size-full items-center justify-center text-xs text-ink-400">썸네일 없음</span>}
    </div>
  )
}

/** 유튜브 주소로 등록 */
function YoutubeDialog({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const store = useMyStore()
  const feedback = useFeedback()
  const [url, setUrl] = useState('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [run, busy] = useAction()
  const id = youtubeIdOf(url)

  const save = () => run(async () => {
    if (!id) throw userError('유튜브 주소를 알아볼 수 없습니다. 영상 주소를 그대로 붙여 넣어 주세요.')
    unwrap(await staff().from('videos').insert({
      store_id: store.id, title: title.trim(), description: description.trim(), source: 'youtube', youtube_id: id,
    }).select('id'))
    feedback.ok('영상을 등록했습니다.')
    onSaved()
  })

  return (
    <Modal
      title="유튜브 영상 등록"
      onClose={onClose}
      footer={(
        <>
          <Button onClick={onClose}>취소</Button>
          <Button variant="primary" busy={busy} disabled={!id || title.trim() === ''} onClick={() => void save()} data-testid="video-save">등록</Button>
        </>
      )}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field
          label="유튜브 주소"
          error={url.trim() !== '' && !id ? '유튜브 영상 주소가 아닙니다. 예: https://youtu.be/…' : null}
          hint="영상 화면의 “공유” 주소나 주소창의 주소를 붙여 넣으세요. 퍼가기를 막아 둔 영상은 재생되지 않습니다."
        >
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" name="video_url" autoFocus />
        </Field>
        {id && <Thumb video={{ source: 'youtube', youtube_id: id, thumbnail_path: null }} className="max-w-xs" />}
        <Field label="제목">
          <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder="예: 매장 홍보 영상" name="video_title" />
        </Field>
        <Field label="설명 (선택)">
          <Textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </form>
    </Modal>
  )
}

/** 영상 파일 올리기 */
function UploadDialog({ onClose, onSaved }: { onClose(): void; onSaved(): void }) {
  const store = useMyStore()
  const feedback = useFeedback()
  const usage = useQuery('storage-usage', loadStorageUsage)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [progress, setProgress] = useState<number | null>(null)
  const [run, busy] = useAction()
  const problem = file ? videoFileProblem(file, usage.data ?? null) : null

  // 제목을 직접 고치지 않았다면 파일을 바꿀 때마다 파일 이름으로 채운다
  const autoTitle = useRef('')
  const pick = (next: File | undefined) => {
    if (!next) return
    setFile(next)
    if (title.trim() === '' || title === autoTitle.current) {
      autoTitle.current = next.name.replace(/\.[^.]+$/, '').slice(0, 80)
      setTitle(autoTitle.current)
    }
  }

  const save = () => run(async () => {
    if (!file || problem) throw userError(problem ?? '올릴 영상 파일을 골라 주세요.')
    let path: string | null = null
    let thumb: string | null = null
    try {
      setProgress(0)
      path = await uploadVideo(store.id, file, setProgress)
      // 썸네일은 있으면 좋은 것: 만들지 못해도 등록은 계속한다
      const shot = await captureThumbnail(file)
      if (shot) thumb = await uploadImage(store.id, shot, 'thumb').catch(() => null)
      unwrap(await staff().from('videos').insert({
        store_id: store.id, title: title.trim(), description: description.trim(), source: 'upload',
        storage_path: path, thumbnail_path: thumb, size_bytes: file.size,
      }).select('id'))
    } catch (err) {
      // 등록하지 못한 파일은 남기지 않는다
      void removeVideoFile(path)
      void removeImage(thumb)
      throw err
    } finally {
      setProgress(null)
    }
    feedback.ok('영상을 올렸습니다.')
    onSaved()
  })

  return (
    <Modal
      title="영상 파일 올리기"
      onClose={() => { if (!busy) onClose() }}
      footer={(
        <>
          <Button disabled={busy} onClick={onClose}>취소</Button>
          <Button variant="primary" busy={busy} disabled={!file || problem !== null || title.trim() === ''} onClick={() => void save()} data-testid="video-save">올리기</Button>
        </>
      )}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field
          label="영상 파일"
          error={problem}
          hint={`MP4 · WEBM, ${VIDEO_MAX_BYTES / 1048576}MB 이하. 긴 영상은 유튜브에 올린 뒤 주소로 등록하는 편이 좋습니다.`}
        >
          <input
            type="file"
            accept="video/mp4,video/webm"
            disabled={busy}
            onChange={(e) => pick(e.target.files?.[0])}
            className="block w-full text-sm text-ink-200 file:mr-3 file:rounded-md file:border-0 file:bg-ink-700 file:px-3 file:py-2 file:text-sm file:font-medium file:text-white hover:file:bg-ink-600"
            data-testid="video-file"
          />
        </Field>
        {file && !problem && <p className="font-num text-xs text-ink-300">{file.name} · {mb(file.size)}MB</p>}
        <Field label="제목">
          <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} name="video_title" />
        </Field>
        <Field label="설명 (선택)">
          <Textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        {progress !== null && (
          <div>
            <div className="h-2.5 overflow-hidden rounded-full bg-ink-700" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} aria-label="올리는 중">
              <div className="h-full bg-gold-400 transition-[width]" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p className="mt-1 font-num text-xs text-ink-300">올리는 중… {Math.round(progress * 100)}% (창을 닫지 마세요)</p>
          </div>
        )}
      </form>
    </Modal>
  )
}

/** 제목·설명·썸네일 고치기 */
function EditDialog({ video, onClose, onSaved }: { video: VideoRow; onClose(): void; onSaved(): void }) {
  const store = useMyStore()
  const feedback = useFeedback()
  const [title, setTitle] = useState(video.title)
  const [description, setDescription] = useState(video.description)
  const [thumb, setThumb] = useState(video.thumbnail_path)
  const [run, busy] = useAction()
  const fileRef = useRef<HTMLInputElement>(null)

  const pickThumb = async (file: File | undefined) => {
    if (!file) return
    await run(async () => {
      const path = await uploadImage(store.id, file, 'thumb')
      // 저장하지 않고 닫으면 쓰지 않는 파일이 되므로, 앞서 이 창에서 올린 것은 바로 지운다
      if (thumb && thumb !== video.thumbnail_path) void removeImage(thumb)
      setThumb(path)
    })
    if (fileRef.current) fileRef.current.value = ''
  }
  const close = () => {
    if (thumb && thumb !== video.thumbnail_path) void removeImage(thumb)
    onClose()
  }
  const save = () => run(async () => {
    unwrap(await staff().from('videos').update({ title: title.trim(), description: description.trim(), thumbnail_path: thumb }).eq('id', video.id).select('id'))
    if (video.thumbnail_path && video.thumbnail_path !== thumb) void removeImage(video.thumbnail_path)
    feedback.ok('저장했습니다.')
    onSaved()
  })

  return (
    <Modal
      title="영상 정보 고치기"
      onClose={close}
      footer={(
        <>
          <Button onClick={close}>취소</Button>
          <Button variant="primary" busy={busy} disabled={title.trim() === ''} onClick={() => void save()} data-testid="video-save">저장</Button>
        </>
      )}
    >
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save() }}>
        <Field label="제목">
          <Input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} name="video_title" autoFocus />
        </Field>
        <Field label="설명 (선택)">
          <Textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div>
          <span className="mb-1.5 block text-sm font-medium text-ink-200">썸네일</span>
          <div className="flex flex-wrap items-center gap-3">
            <Thumb video={{ ...video, thumbnail_path: thumb }} className="w-40" />
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => void pickThumb(e.target.files?.[0])} />
            <Button disabled={busy} onClick={() => fileRef.current?.click()}>이미지 바꾸기</Button>
            {thumb && <Button variant="ghost" disabled={busy} onClick={() => { if (thumb !== video.thumbnail_path) void removeImage(thumb); setThumb(null) }}>{video.source === 'youtube' ? '유튜브 썸네일로' : '빼기'}</Button>}
          </div>
        </div>
      </form>
    </Modal>
  )
}

/** 등록한 영상을 그 자리에서 틀어 본다 */
function PreviewDialog({ video, onClose }: { video: VideoRow; onClose(): void }) {
  const src = assetUrl('videos', video.storage_path)
  return (
    <Modal title={video.title} onClose={onClose} wide>
      <div data-theme="dark" className="aspect-video overflow-hidden rounded-lg bg-black">
        {video.source === 'youtube' ? (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${video.youtube_id}?rel=0&playsinline=1`}
            title={video.title}
            allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            className="size-full border-0"
          />
        ) : src ? (
          <video src={src} controls playsInline className="size-full" data-testid="video-preview" />
        ) : null}
      </div>
      {video.description && <p className="mt-3 text-sm whitespace-pre-wrap text-ink-200">{video.description}</p>}
      {video.source === 'youtube' && (
        <p className="mt-3 text-xs text-ink-400">여기서 “동영상을 재생할 수 없음”이 나오면 올린 사람이 다른 사이트에서의 재생을 막아 둔 영상입니다. 브레이크 화면에서도 재생되지 않습니다.</p>
      )}
    </Modal>
  )
}

export default function Videos() {
  const store = useMyStore()
  const feedback = useFeedback()
  const q = useQuery('videos', loadVideos, { client: staff(), topic: `ops:${store.id}`, tables: ['videos'] })
  const usage = useQuery('storage-usage', loadStorageUsage)
  const [dialog, setDialog] = useState<null | 'youtube' | 'upload'>(null)
  const [editing, setEditing] = useState<VideoRow | null>(null)
  const [preview, setPreview] = useState<VideoRow | null>(null)
  const [run, busy] = useAction()

  // 목록이 바뀌면(올리기·삭제) 사용량도 다시 읽는다
  const count = q.data?.length ?? 0
  const reloadUsage = usage.reload
  useEffect(() => {
    void reloadUsage()
  }, [count, reloadUsage])

  const toggle = (v: VideoRow, on: boolean) => run(async () => {
    unwrap(await staff().from('videos').update({ is_enabled: on }).eq('id', v.id).select('id'))
    await q.reload()
  })

  const remove = async (v: VideoRow) => {
    const sure = await feedback.confirm({
      title: `“${v.title}” 영상을 삭제할까요?`,
      body: '이 영상을 틀기로 한 게임과 브레이크에서는 더 이상 나오지 않습니다. 되돌릴 수 없습니다.',
      confirmLabel: '삭제',
      danger: true,
    })
    if (!sure) return
    await run(async () => {
      unwrap(await staff().from('videos').delete().eq('id', v.id).select('id'))
      await Promise.all([removeVideoFile(v.storage_path), removeImage(v.thumbnail_path)])
      await q.reload()
      feedback.ok('삭제했습니다.')
    })
  }

  const saved = () => {
    setDialog(null)
    setEditing(null)
    void q.reload()
  }

  const u = usage.data
  const canUpload = u ? u.allow_video_upload : true

  return (
    <div className="space-y-5">
      <PageHeader
        title="브레이크 영상 관리"
        description="브레이크 동안 클락 화면에 틀 영상입니다. 여기에 등록한 뒤, 토너먼트 설정의 “브레이크 영상”에서 어떤 영상을 틀지 고릅니다."
        actions={(
          <>
            <Button onClick={() => setDialog('upload')} disabled={!canUpload} title={canUpload ? undefined : '지금은 영상 파일 올리기가 꺼져 있습니다'} data-testid="video-upload">영상 파일 올리기</Button>
            <Button variant="primary" onClick={() => setDialog('youtube')} data-testid="video-youtube">유튜브 영상 등록</Button>
          </>
        )}
      />

      {u && (
        <p className="font-num text-xs text-ink-300" data-testid="video-usage">
          저장 공간 {mb(u.used_bytes)}MB / {mb(u.quota_bytes)}MB 사용 · 유튜브 영상은 저장 공간을 쓰지 않습니다.
          {!u.allow_video_upload && ' 지금은 영상 파일 올리기가 꺼져 있어 유튜브 주소로만 등록할 수 있습니다.'}
        </p>
      )}

      {q.loading && !q.data ? <Loading /> : q.error && !q.data ? <ErrorNote message={q.error} onRetry={() => void q.reload()} /> : count === 0 ? (
        <EmptyState
          title="등록한 영상이 없습니다"
          description="매장 홍보 영상이나 스폰서 영상을 등록해 두면 브레이크마다 자동으로 틀 수 있습니다."
          action={<Button variant="primary" onClick={() => setDialog('youtube')}>유튜브 영상 등록</Button>}
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {q.data!.map((v) => (
            <li key={v.id} className={`flex flex-col gap-3 oh-card p-3 ${v.is_enabled ? '' : 'opacity-70'}`} data-testid="video-card">
              <button type="button" className="group relative block" onClick={() => setPreview(v)} aria-label={`${v.title} 미리 보기`}>
                <Thumb video={v} />
                <span data-theme="dark" className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/0 text-3xl text-white/0 transition group-hover:bg-black/45 group-hover:text-white"><PlayIcon /></span>
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white" title={v.title}>{v.title}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <Badge tone={v.source === 'youtube' ? 'red' : 'blue'}>{v.source === 'youtube' ? '유튜브' : '올린 파일'}</Badge>
                  {v.source === 'upload' && <span className="font-num text-xs text-ink-300">{mb(v.size_bytes)}MB</span>}
                  {!v.is_enabled && <Badge>사용 안 함</Badge>}
                </div>
                {v.description && <p className="mt-1.5 line-clamp-2 text-xs text-ink-300">{v.description}</p>}
              </div>
              <div className="mt-auto flex flex-wrap items-center justify-between gap-2">
                <Toggle checked={v.is_enabled} onChange={(on) => void toggle(v, on)} label="사용" disabled={busy} />
                <div className="flex gap-1.5">
                  <Button size="sm" onClick={() => setPreview(v)}>미리 보기</Button>
                  <Button size="sm" onClick={() => setEditing(v)}>고치기</Button>
                  <Button size="sm" variant="danger" disabled={busy} onClick={() => void remove(v)}>삭제</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog === 'youtube' && <YoutubeDialog onClose={() => setDialog(null)} onSaved={saved} />}
      {dialog === 'upload' && <UploadDialog onClose={() => setDialog(null)} onSaved={saved} />}
      {editing && <EditDialog video={editing} onClose={() => setEditing(null)} onSaved={saved} />}
      {preview && <PreviewDialog video={preview} onClose={() => setPreview(null)} />}
    </div>
  )
}
