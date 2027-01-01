import { defineConfig } from 'vitest/config'

// unit: 브라우저·DB 없이 도는 빠른 시험
// api : 로컬 시험 환경 전체(Postgres + PostgREST + 로그인·실시간·저장소 대역)에 supabase-js 로 접속
// db  : 실제 Postgres 를 임시로 띄워 마이그레이션·권한·엔진을 확인 (시작에 10초쯤 걸린다)
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['tests/unit/**/*.test.ts'],
          environment: 'node',
        },
      },
      {
        test: {
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['tests/db/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: {
          name: 'api',
          include: ['tests/api/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['tests/api/global-setup.ts'],
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 180_000,
        },
      },
    ],
  },
})
