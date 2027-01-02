# 배포 방법

서비스는 두 부분이다.

- **서버**: Supabase 프로젝트 하나 (DB·로그인·실시간·파일 저장). `supabase/` 폴더의 내용을 올린다.
- **화면**: 빌드한 정적 파일(`dist/`). 어느 정적 호스팅에나 올라간다.

## 지금 상태 (2027-01-01)

| 부분 | 상태 |
|---|---|
| 서버 | **올렸다.** Supabase 프로젝트 `poker-clock` (ref `wtuoxrqwshgqmnhhrffj`, 서울, 조직 `cookierun-crumble-guide`, 무료 요금제). 마이그레이션 18개(8번째는 홍보물·매장 안내 정보, 9번째는 서비스 이름, 10번째는 프라이즈·진행 숫자, 11번째는 반복 게임·공유·신청·신고·통계·오류 기록, 12번째는 브레이크 영상을 관리자 전용으로, 13번째는 직원 계정, 14번째는 좌석 배치, 15번째는 티켓, 16번째는 직접 적는 등수별 상금, 17번째는 대회사 티켓, 18번째는 손님 지갑), 계정 발급 함수, 가입 끄기, 첫 최고 관리자까지 끝났고 `npm run verify:remote` 10가지가 모두 정상이다. 매장 3곳(`store-1` ~ `store-3`)을 발급했다 |
| 화면 | **올렸다.** GitHub Pages: <https://thstjdals09-lang.github.io/poker-clock/> (사용자 결정). 무료 계정의 조건이라 저장소를 공개로 바꿨다. 공개 전에 커밋 기록에 비밀 값이 없는지 확인했다. 올린 뒤 실제 주소에서 손님 첫 화면·매장 화면·관리자 로그인을 확인했다 |

- 화면을 다시 올릴 때: GitHub 의 Actions → Deploy → Run workflow (또는 `gh workflow run deploy-pages.yml`). 코드를 푸시한다고 저절로 올라가지는 않는다.
- 서버 주소와 공개용 열쇠(anon)는 GitHub 저장소 변수(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`)에 넣어 두었다. 자동 정지 방지(`keep-alive.yml`)와 GitHub Pages 배포가 이 값을 쓴다.
- DB 비밀번호, 최고 관리자(`admin`)의 비밀번호, 발급한 매장 3곳(`store1` ~ `store3`)의 처음 비밀번호는 이 PC 의 `.env.deploy.local` 에만 있다(git 에 올라가지 않는다). 처음 로그인한 뒤 바꾼다.
- 테스트용 계정 두 개를 따로 만들었다(2027-01-01, 사용자 요청): 매장 운영자 `teststore`(매장 `테스트 매장`, 주소 `test-store`, 예시 게임 2개)와 최고 관리자 `testadmin`. 비밀번호는 같은 파일의 `TEST_STORE_PASSWORD`, `TEST_ADMIN_PASSWORD` 에 있다. `테스트 매장`은 손님 화면 목록에도 보이므로, 실제 손님에게 알리기 전에 관리자 화면에서 지우거나 매장 설정에서 목록 표시를 끈다. `testadmin` 은 화면에서 지울 수 없어 Supabase 대시보드(Authentication → Users)에서 지운다.
- DB 를 고쳤을 때(마이그레이션 추가): `npx supabase db push --remote` 를 먼저 하고 화면을 올린다. 새 화면이 새 DB 함수를 부르기 때문이다. 계정 발급 함수(`supabase/functions/admin-users/`)를 고쳤으면 `npx supabase functions deploy admin-users --remote` 도 한다.
- 무료 요금제는 계정 전체에서 켜진 프로젝트가 2개까지다. 자리를 만들려고 `holdem-ar` 프로젝트를 정지했다(대시보드에서 다시 켤 수 있다. 다시 켜려면 다른 프로젝트 하나를 정지해야 한다).
- 대시보드에서 직접 해야 하는 것 하나가 남았다: **Realtime → Settings → "Allow public access" 끄기.** 이 서비스는 권한을 확인하는 비공개 채널만 쓴다. 켜져 있어도 공개 채널로는 아무 신호도 보내지 않으므로 새는 정보는 없지만, 끄는 편이 깔끔하다.

## 1. 서버 (Supabase)

**이 서비스 전용의 새 프로젝트**에 올린다. 마이그레이션이 `public` 스키마 함수의 실행 권한을 모두 걷어 내고 허용 목록만 다시 주기 때문에, 다른 서비스가 쓰는 프로젝트에 올리면 그 서비스의 함수가 막힌다.

위 프로젝트에 이미 올렸다. 다른 프로젝트에 새로 올릴 때는 아래 순서다 (Supabase CLI 3.x 기준. 원격 프로젝트에 적용하는 명령에는 `--remote` 가 필요하다).

```bash
npx supabase login                                  # 사람이 자기 터미널에서 직접 한다. PowerShell 에서는 npx.cmd supabase login
npx supabase link --project-ref <프로젝트 ref>
npx supabase db push --remote                       # supabase/migrations/ 의 파일을 차례로 적용
npx supabase functions deploy admin-users --remote  # 매장·계정 발급 함수
npx supabase config push                            # supabase/config.toml 의 설정(가입 끄기)을 적용
```

`supabase login` 은 AI 도구가 띄운 터미널에서는 일부러 거절된다. 본인이 연 터미널에서 실행한다.

함수에 필요한 값(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`)은 Supabase 가 자동으로 넣어 준다. 서비스 열쇠는 이 함수 안에서만 쓰고 화면 코드에는 들어가지 않는다.

그 밖의 설정:

1. **가입 끄기**: `supabase/config.toml` 의 `[auth] enable_signup = false` 가 `config push` 로 적용된다. 계정은 최고 관리자만 발급한다. (켜 둬도 스스로 가입한 계정은 매장에 속하지 않아 아무 기능도 쓸 수 없지만, 끄는 편이 깔끔하다.)
2. **Realtime → Settings**: 대시보드에서 "Allow public access" 를 끈다.
3. **첫 최고 관리자 계정**: Authentication → Users → Add user 로 이메일 `admin@poker-clock.invalid`(로그인 아이디 `admin` 에 해당)와 비밀번호를 넣고 "Auto Confirm User" 를 켠 채 만든다. 그다음 SQL Editor 에서:

   ```sql
   insert into public.users (id, login_id, role, display_name)
   select id, 'admin', 'super_admin', '관리자'
   from auth.users where email = 'admin@poker-clock.invalid';
   ```

   이후의 매장과 계정은 모두 화면(`#/admin`)에서 발급한다.

## 2. 화면

빌드할 때 두 값이 필요하다. 둘 다 공개해도 되는 값이다(대시보드 Project Settings → API).

- `VITE_SUPABASE_URL` — 프로젝트 주소
- `VITE_SUPABASE_ANON_KEY` — 공개용 열쇠(anon). **서비스 열쇠(service_role)는 절대 넣지 않는다**

### GitHub Pages

1. 저장소를 공개로 바꾼다(무료 계정의 조건). 저장소에는 비밀 값이 없다.
2. Settings → Pages → Source 를 "GitHub Actions" 로 바꾼다.
3. Settings → Secrets and variables → Actions → **Variables** 에 위 두 값을 넣는다.
4. Actions → Deploy → Run workflow. 빌드한 뒤 서버 설정을 확인(`verify:remote`)하고 통과해야 올린다.

주소는 해시(`#/...`) 방식이라 `https://<계정>.github.io/poker-clock/` 같은 하위 폴더에서도 그대로 동작한다.

### Cloudflare Pages

저장소를 연결하고 아래처럼 설정한다.

| 항목 | 값 |
|---|---|
| Build command | `npm run build` |
| Build output directory | `dist` |
| Environment variables | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `NODE_VERSION=26` |

## 3. 배포 뒤 확인

```bash
# .env.local 또는 환경 변수에 위 두 값을 넣고
npm run verify:remote
```

손님 자격으로 서버에 접속해 10가지를 본다: 서버 시각, 전체 목록, 홍보물 목록·덧붙은 기능(마이그레이션이 화면보다 먼저 올라갔는지), 테이블 직접 읽기 차단, 운영 함수 차단, 공개 채널 구독, 운영 채널 차단, 손님 업로드 차단, 계정 발급 함수. 데이터를 만들거나 바꾸지 않는다.

그다음 사람이 직접 확인할 것. 로컬 시험 환경은 Supabase 를 흉내 낸 것이라 아래는 실제 프로젝트에서만 알 수 있다.

- [x] `.invalid` 이메일 계정: 실제 프로젝트에서 최고 관리자 계정을 만들고 로그인까지 확인했다(2027-01-01). 계정 발급 함수도 관리자 로그인으로 호출되는 것을 확인했다(없는 계정의 비밀번호 재설정 → "계정을 찾을 수 없습니다")
- [ ] `#/admin/login` 으로 로그인해 매장 3곳을 발급한다
- [ ] 매장 계정으로 로그인해 게임을 만들고 시작한 뒤, 다른 기기의 손님 화면이 1초 안에 따라오는지 본다
- [ ] 손님 화면을 1분쯤 열어 두고 "실시간 연결을 다시 잇는 중입니다" 안내가 뜨지 않는지 본다. 뜨면 Realtime 설정을 다시 본다(그동안에도 화면은 주기적 확인으로 동작한다)
- [ ] 매장 TV 브라우저에서 유튜브 브레이크 영상이 자동으로 재생되고 소리를 켤 수 있는지 본다
- [ ] 매장 계정으로 로고를, 관리자 계정으로 브레이크 영상 파일을 올려 본다(영상은 50MB 이하 mp4·webm)
- [ ] 알림 소리를 켜고 레벨이 넘어갈 때 소리가 나는지 듣는다

## 4. 운영

- **자동 정지 방지**: 무료 프로젝트는 1주일 동안 요청이 없으면 정지된다. `.github/workflows/keep-alive.yml` 이 하루 한 번 서버 시각을 묻는다. 저장소 변수(위 두 값)가 있어야 동작한다.
- **백업**: 무료 요금제에는 자동 백업이 없다. `npm run backup` 이 실제 서버의 자료를 이 PC 의 `backups/날짜_시각/` 에 표마다 JSON 파일로 내려받는다.
  - 받는 것: `public` 스키마의 모든 표, 그리고 로그인 계정의 아이디와 만든 날짜. 받지 않는 것: 비밀번호 해시(복구할 때는 비밀번호를 새로 내준다), 올린 그림·영상 파일(Supabase 저장소에 있다). 표와 함수의 구조는 `supabase/migrations/` 에 있다.
  - `.env.deploy.local` 의 `SUPABASE_DB_PASSWORD` 와 `supabase/.temp/pooler-url`(CLI 로 프로젝트를 연결하면 생긴다)이 필요하다. 최근 14개만 남기고, 결과를 `backups/backup.log` 에 한 줄씩 적는다. `backups/` 는 git 에 올라가지 않는다(매장의 자료가 들어 있다).
  - 이 PC 에 Windows 예약 작업 `OverlayHunter-Backup` 을 등록했다(2027-01-01). 매일 05:00 에 돌고, 그때 PC 가 꺼져 있었으면 켠 뒤에 돈다. 끄려면 작업 스케줄러에서 지우거나 `Unregister-ScheduledTask -TaskName OverlayHunter-Backup`.
  - 복구 절차는 자동이 아니다. 새 프로젝트에 마이그레이션을 올린 뒤 JSON 을 표에 넣어야 한다(계정은 새로 발급). Docker 가 있으면 `npx supabase db dump` 로 SQL 통째 백업도 받을 수 있다.
- **한도** (자세한 표는 [PLAN.md](PLAN.md) 6절): 실시간 동시 접속 200이 가장 먼저 닿는다. 넘으면 새로 여는 화면은 주기적 확인으로 동작한다(표시는 계속되고 반영이 몇 초 늦다). 대책은 Supabase Pro(동시 접속 500).
- **DB 를 고칠 때**: `supabase/migrations/` 에 새 파일을 추가하고 `npm test` 를 통과시킨 뒤 `npx supabase db push`. 새 함수를 만들었으면 권한 목록(`app.apply_function_grants`)에 넣고 마이그레이션 끝에서 다시 부른다. 목록에 없는 함수가 있으면 적용이 일부러 실패한다.
