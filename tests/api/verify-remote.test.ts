import { describe, expect, it } from 'vitest'
import { verifyDeployment } from '../../tools/scripts/verify-remote.ts'
import { stack } from './helpers.ts'

// 배포 확인 도구(npm run verify:remote)가 제대로 된 서버를 정상으로, 잘못된 서버를 문제로 판정하는지 본다.
describe('배포 확인 도구', () => {
  it('제대로 설정된 서버는 모든 항목이 정상이다', async () => {
    const s = stack()
    const checks = await verifyDeployment(s.url, s.anonKey)
    expect(checks.filter((c) => !c.ok)).toEqual([])
    expect(checks.map((c) => c.name)).toEqual([
      '서버 시각', '전체 목록', '홍보물 목록', '덧붙은 기능', '테이블 직접 읽기 차단', '운영 함수 차단', '공개 채널 구독', '운영 채널 차단', '손님 업로드 차단', '계정 발급 함수',
    ])
  })

  it('권한이 너무 넓은 열쇠(서비스 열쇠)로 보면 문제로 판정한다', async () => {
    const s = stack()
    const checks = await verifyDeployment(s.url, s.serviceKey)
    const bad = checks.filter((c) => !c.ok).map((c) => c.name)
    expect(bad).toContain('테이블 직접 읽기 차단')
  })

  it('닿지 않는 주소는 문제로 판정하고 멈춘다', async () => {
    const checks = await verifyDeployment('http://127.0.0.1:9', 'x')
    expect(checks.length).toBe(1)
    expect(checks[0].ok).toBe(false)
  })
})
