# OVERLAY HUNTER — 멀티매장 토너먼트 클락

여러 홀덤 매장이 하나의 서비스에서 각자 토너먼트 클락을 운영하고, 손님은 로그인 없이 모든 매장의 진행 상황을 실시간으로 보는 플랫폼.

- 계획과 설계: [docs/PLAN.md](docs/PLAN.md)
- 진행 상황: [docs/PROGRESS.md](docs/PROGRESS.md)
- 시험 방법: [docs/TESTING.md](docs/TESTING.md)
- 디자인(로고·색·다크/라이트 모드): [docs/DESIGN.md](docs/DESIGN.md)
- 서비스 주소: <https://thstjdals09-lang.github.io/poker-clock/> · 배포 방법: [docs/DEPLOY.md](docs/DEPLOY.md)

## 화면

| 주소 | 누가 | 내용 |
|---|---|---|
| `#/` | 손님 (로그인 없음) | 매장들의 이벤트·홍보 포스터, 어느 매장에서 어떤 게임이 열리는지, 검색·필터 |
| `#/s/{매장}` | 손님 | 매장 정보(주소·지도·전화·영업 시간·링크), 오늘의 게임, 이벤트·홍보 포스터 |
| `#/c/{클락}` | 손님 · 매장 TV | 게임 하나의 진행 상황(`?tv=1` 은 TV·방송용) |
| `#/seats/{게임}` | 손님 | 좌석표와 내 자리 찾기 (매장이 공개를 켠 게임만, 앉은 사람의 이름과 자리만) |
| `#/wallet` | 손님 (닉네임·비밀번호로 만드는 지갑) | 내가 가진 티켓, 쓸 수 있는 매장, 그 티켓을 받는 오늘의 게임, 내역. 보기만 한다 |
| `#/store` | 매장 운영자 | 대시보드, 토너먼트, 클락 실행(그룹 동시 조작), 멀티 클락(클락마다 창 하나), 좌석 배치, 티켓·참가 등록(닉네임으로 찾아 참가시키면 엔트리가 저절로 오르고, 회원을 골라 티켓을 보낸다. 상금도 같은 기능. 대회사 티켓은 협력 매장끼리 함께 쓴다), 스트럭쳐, 디자인, 홍보물 관리, 직원 계정, 매장·계정 설정 |
| `#/store` | 매장 직원 | 운영자가 만들어 준 계정. 클락 진행·인원 집계·좌석 배치·참가 등록만 하고 설정은 보거나 고칠 수 없다 |
| `#/admin` | 최고 관리자 | 매장·계정 발급과 관리, 티켓 발부·회수와 유통 기록, 대회사와 협력 매장 관리, 홍보물 내리기, 전체 현황, 서비스 설정 |

## 개발

```bash
npm install
npm run stack     # 로컬 서버(임시 DB) + 예시 매장. 접속 정보를 .env.local 에 적는다
npm run dev       # 다른 터미널에서 화면 개발 서버
npm test          # 단위 → DB → API 시험
npm run test:e2e  # 설치된 크롬으로 화면 시험
npm run test:load # 손님 화면 200개 동시 접속 시험
```

Docker 나 Supabase 계정 없이 위 명령이 모두 돈다.

## 실제 서비스에 연결

빌드할 때 아래 값을 환경 변수(또는 `.env.local`)로 준다. 예시는 [.env.example](.env.example).

- `VITE_SUPABASE_URL` — Supabase 프로젝트 주소
- `VITE_SUPABASE_ANON_KEY` — 공개용 열쇠(anon). 서비스 열쇠(service_role)는 화면 코드에 넣지 않는다

DB 정의는 `supabase/migrations/`, 계정 발급 함수는 `supabase/functions/admin-users/` 에 있다. 올리는 순서와 올린 뒤 확인(`npm run verify:remote`)은 [docs/DEPLOY.md](docs/DEPLOY.md).

구성: React + TypeScript + Vite + Tailwind (화면), Supabase (Postgres·Auth·Realtime·Storage).
