// 실시간 채널 공유.
// 같은 채널을 화면의 여러 부분이 함께 듣는다(같은 주제를 두 번 구독하면 서버가 앞의 것을 끊는다).
// 채널에는 "무엇이 바뀌었다"는 신호만 온다. 내용은 항상 서버에서 다시 읽는다.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'

type MessageHandler = (event: string, payload: unknown) => void
type StatusHandler = (joined: boolean) => void

interface Entry {
  channel: RealtimeChannel
  joined: boolean
  messages: Set<MessageHandler>
  statuses: Set<StatusHandler>
  closeTimer?: ReturnType<typeof setTimeout>
}

const hubs = new WeakMap<SupabaseClient, Map<string, Entry>>()

/** 화면 전환 직후 같은 채널을 다시 쓰는 경우가 많아 잠깐 기다렸다가 닫는다 */
const CLOSE_DELAY_MS = 1500

export function listenTopic(
  client: SupabaseClient,
  topic: string,
  onMessage: MessageHandler,
  onStatus?: StatusHandler,
): () => void {
  let hub = hubs.get(client)
  if (!hub) {
    hub = new Map()
    hubs.set(client, hub)
  }
  let entry = hub.get(topic)
  if (!entry) {
    const created: Entry = {
      channel: client.channel(topic, { config: { private: true } }),
      joined: false,
      messages: new Set(),
      statuses: new Set(),
    }
    created.channel.on('broadcast', { event: '*' }, (msg: { event: string; payload?: unknown }) => {
      for (const fn of created.messages) {
        try {
          fn(msg.event, msg.payload)
        } catch (err) {
          console.error('[realtime] handler failed', err)
        }
      }
    })
    created.channel.subscribe((status) => {
      const joined = status === 'SUBSCRIBED'
      if (joined === created.joined) return
      created.joined = joined
      for (const fn of created.statuses) fn(joined)
    })
    hub.set(topic, created)
    entry = created
  }
  const e = entry
  clearTimeout(e.closeTimer)
  e.messages.add(onMessage)
  if (onStatus) {
    e.statuses.add(onStatus)
    if (e.joined) onStatus(true)
  }

  return () => {
    e.messages.delete(onMessage)
    if (onStatus) e.statuses.delete(onStatus)
    if (e.messages.size > 0) return
    e.closeTimer = setTimeout(() => {
      if (e.messages.size > 0) return
      hub.delete(topic)
      void client.removeChannel(e.channel)
    }, CLOSE_DELAY_MS)
  }
}
