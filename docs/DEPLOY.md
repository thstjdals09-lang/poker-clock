# 배포 방법

서비스는 두 부분이다.

- **서버**: Supabase 프로젝트 하나 (DB·로그인·실시간·파일 저장). `supabase/` 폴더의 내용을 올린다.
- **화면**: 빌드한 정적 파일(`dist/`). 어느 정적 호스팅에나 올라간다.

아직 실제로 배포하지 않았다. 아래 두 가지는 계정 주인이 정해야 해서 남겨 두었다.

| 정할 것 | 선택지 |
|---|---|
| Supabase 프로젝트 자리 | 지금 쓰는 무료 조직에는 켜진 프로젝트가 이미 2개라 새로 만들 수 없다. ① 안 쓰는 프로젝트 하나를 정지한다 ② 유료(Pro, 월 25달러)로 올린다 ③ 다른 계정으로 만든다 |
| 화면을 올릴 곳 | ① GitHub Pages — 무료 계정은 저장소를 공개로 바꿔야 한다 ② Cloudflare Pages — 가입이 필요하지만 저장소는 비공개로 둘 수 있고 전송량 제한이 없다 |

## 1. 서버 (Supabase)

**이 서비스 전용의 새 프로젝트**에 올린다. 마이그레이션이 `public` 스키마 함수의 실행 권한을 모두 걷어 내고 허용 목록만 다시 주기 때문에, 다른 서비스가 쓰는 프로젝트에 올리면 그 서비스의 함수가 막힌다.

```bash
npx supabase login
npx supabase link --project-ref <프로젝트 ref>
npx supabase db push                        # supabase/migrations/ 의 7개 파일을 차례로 적용
npx supabase functions deploy admin-users   # 매장·계정 발급 함수
```

함수에 필요한 값(`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`)은 Supabase 가 자동으로 넣어 준다. 서비스 열쇠는 이 함수 안에서만 쓰고 화면 코드에는 들어가지 않는다.

대시보드에서 할 설정:

1. **Authentication → Sign In / Providers**: "Allow new users to sign up" 을 끈다. 계정은 최고 관리자만 발급한다. (켜 둬도 스스로 가입한 계정은 매장에 속하지 않아 아무 기능도 쓸 수 없지만, 끄는 편이 깔끔하다.)
2. **Realtime → Settings**: "Allow public access" 를 끈다. 이 서비스는 권한을 확인하는 비공개 채널만 쓴다.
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

손님 자격으로 서버에 접속해 8가지를 본다: 서버 시각, 전체 목록, 테이블 직접 읽기 차단, 운영 함수 차단, 공개 채널 구독, 운영 채널 차단, 손님 업로드 차단, 계정 발급 함수. 데이터를 만들거나 바꾸지 않는다.

그다음 사람이 직접 확인할 것. 로컬 시험 환경은 Supabase 를 흉내 낸 것이라 아래는 실제 프로젝트에서만 알 수 있다.

- [ ] `#/admin/login` 으로 로그인해 매장 3곳을 발급한다. 실패하면 Supabase 가 `.invalid` 이메일을 거절하는 것일 수 있다. 그때는 실제 소유한 도메인을 화면의 `VITE_LOGIN_EMAIL_DOMAIN` 과 함수의 `LOGIN_EMAIL_DOMAIN`(`npx supabase secrets set LOGIN_EMAIL_DOMAIN=...`)에 똑같이 넣는다
- [ ] 매장 계정으로 로그인해 게임을 만들고 시작한 뒤, 다른 기기의 손님 화면이 1초 안에 따라오는지 본다
- [ ] 손님 화면을 1분쯤 열어 두고 "실시간 연결을 다시 잇는 중입니다" 안내가 뜨지 않는지 본다. 뜨면 Realtime 설정을 다시 본다(그동안에도 화면은 주기적 확인으로 동작한다)
- [ ] 매장 TV 브라우저에서 유튜브 브레이크 영상이 자동으로 재생되고 소리를 켤 수 있는지 본다
- [ ] 로고와 영상 파일을 올려 본다(영상은 50MB 이하 mp4·webm)
- [ ] 알림 소리를 켜고 레벨이 넘어갈 때 소리가 나는지 듣는다

## 4. 운영

- **자동 정지 방지**: 무료 프로젝트는 1주일 동안 요청이 없으면 정지된다. `.github/workflows/keep-alive.yml` 이 하루 한 번 서버 시각을 묻는다. 저장소 변수(위 두 값)가 있어야 동작한다.
- **백업**: 무료 요금제에는 자동 백업이 없다. 필요하면 `npx supabase db dump -f backup.sql` 로 직접 받아 둔다.
- **한도** (자세한 표는 [PLAN.md](PLAN.md) 6절): 실시간 동시 접속 200이 가장 먼저 닿는다. 넘으면 새로 여는 화면은 주기적 확인으로 동작한다(표시는 계속되고 반영이 몇 초 늦다). 대책은 Supabase Pro(동시 접속 500).
- **DB 를 고칠 때**: `supabase/migrations/` 에 새 파일을 추가하고 `npm test` 를 통과시킨 뒤 `npx supabase db push`. 새 함수를 만들었으면 권한 목록(`app.apply_function_grants`)에 넣고 마이그레이션 끝에서 다시 부른다. 목록에 없는 함수가 있으면 적용이 일부러 실패한다.
