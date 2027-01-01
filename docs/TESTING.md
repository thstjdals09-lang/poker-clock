# 시험 방법

모든 시험은 이 저장소만으로 돈다. Docker 나 Supabase 계정이 필요 없다.
서버가 필요한 시험은 임시 Postgres(embedded-postgres)와 PostgREST, 그리고 Supabase 의 로그인·실시간·저장소·함수를 흉내 내는 대역 서버(`tools/local-stack/`)를 스스로 띄우고 끝나면 지운다.

| 명령 | 내용 | 걸리는 시간 |
|---|---|---|
| `npm run test:unit` | 클락 계산 | 1초 |
| `npm run test:db` | 마이그레이션·권한·매장 격리·엔진·조작·실시간 신호 | 약 40초 |
| `npm run test:api` | supabase-js 로 실제 흐름 | 약 30초 |
| `npm run test:e2e` | 설치된 크롬으로 화면 전체 흐름 + 화면 크기 6종 | 약 2분 |
| `npm test` | 단위 → DB → API 차례로 | |
| `npm run test:all` | 위 전부 + 화면 | |

## 화면 시험(e2e)

- 설치돼 있는 크롬을 화면 없이 띄운다(내려받는 브라우저 없음). 크롬 한 개에 메모리 약 350MB.
- `tests/e2e/flow.test.ts`: 관리자가 매장 발급 → 매장 로그인 → 스트럭쳐 빌더 → 토너먼트 → 클락 조작 → 손님 화면 실시간 반영 → 새로고침·네트워크 단절 → 다른 매장 격리 → 설정·비밀번호 변경 → 로그아웃.
- `tests/e2e/multi.test.ts`: 그룹 동시 조작, 운영자용 멀티 클락, 레이아웃 저장, TV 용 주소.
- `tests/e2e/responsive.test.ts`: 4K·풀HD·노트북·태블릿(가로/세로)·휴대폰에서 가로 넘침, 클락 화면의 겹침·잘림, 타이머 크기.
- 화면 사진이 `test-results/e2e/` 에 남는다. **화면을 고쳤으면 사진을 직접 열어 본다.** 숫자로 재는 점검은 통과했는데 눈으로 보면 어색한 경우가 실제로 있었다.

## 직접 눌러 보기

```bash
npm run stack     # 로컬 서버 + 관리자 계정 + 예시 매장. .env.local 에 접속 정보를 적는다
npm run dev       # 다른 터미널에서
```

`npm run stack` 이 로그인 정보를 화면에 알려 준다. 데이터는 임시라서 끝내면 사라진다.
