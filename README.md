# POKER CLOCK — 멀티매장 토너먼트 클락

여러 홀덤 매장이 하나의 서비스에서 각자 토너먼트 클락을 운영하고, 손님은 로그인 없이 모든 매장의 진행 상황을 실시간으로 보는 플랫폼.

- 계획과 설계: [docs/PLAN.md](docs/PLAN.md)
- 진행 상황: [docs/PROGRESS.md](docs/PROGRESS.md)

## 개발

```bash
npm install
npm test          # 단위 시험 + DB 시험 (임시 Postgres 를 스스로 띄운다)
npm run db:check  # 마이그레이션이 빈 DB 에 적용되는지 확인
npm run dev       # 화면 개발 서버
```

구성: React + TypeScript + Vite + Tailwind (화면), Supabase (Postgres·Auth·Realtime·Storage).
DB 정의는 `supabase/migrations/` 에 있다.
