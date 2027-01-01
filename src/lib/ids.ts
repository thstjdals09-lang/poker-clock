const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/** 주소의 "a,b,c" 를 id 목록으로. 형식이 틀린 것과 중복은 버린다. */
export function parseIdList(value: string | null, max = 50): string[] {
  if (!value) return []
  return [...new Set(value.split(',').map((s) => s.trim().toLowerCase()).filter(isUuid))].slice(0, max)
}

/** 주소의 "id:열쇠,id:열쇠" 를 {id: 열쇠} 로 */
export function parseKeyMap(value: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!value) return out
  for (const part of value.split(',')) {
    const [id, key] = part.split(':')
    if (isUuid(id) && key && /^[0-9a-f]{16,64}$/i.test(key)) out[id.toLowerCase()] = key
  }
  return out
}
