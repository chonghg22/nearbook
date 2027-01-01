# iOS 앱용 서버: 설정, 배포, 되돌리기

작성일 2027-01-01. 앱과의 약속은 [`ios-app-api.md`](ios-app-api.md), 개인정보처리방침 전후 문안은 [`ios-privacy-draft.md`](ios-privacy-draft.md)에 있다.

## 정한 것과 이유

### 계정 삭제는 우리 자료를 먼저 지운다

1. 한 트랜잭션에서 회원 자료를 모두 지우고 "연결 끊기 할 일"(`provider_unlink_jobs`)을 적는다.
2. 곧바로 한 번 Apple 토큰 취소나 카카오 연결 끊기를 부른다(최대 5초). 결과와 상관없이 사용자에게는 삭제 완료로 답한다.
3. 실패하면 매시 17분에 다시 시도한다. 간격은 30분에서 12시간까지 늘어난다. 성공하거나 7일이 지나면 할 일을 지우고, 7일이 지난 경우 운영 알림을 보낸다.

- Apple은 토큰이 없어도 계정 삭제 요청은 반드시 이행하라고 한다([TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)). 취소 호출이 실패했을 때를 따로 적은 문장은 찾지 못했다. 외부 회사의 장애로 삭제가 막히면 안 된다고 보고 같은 원칙을 적용했다.
- 카카오는 탈퇴 과정에 연결 끊기 요청을 반드시 넣으라고 한다([카카오 로그인 이해하기](https://developers.kakao.com/docs/latest/ko/kakaologin/common)).
- Apple 취소는 이미 무효인 토큰에도 200을 준다([문서](https://developer.apple.com/documentation/signinwithapplerestapi/revoke-tokens)). 카카오의 "연결되지 않은 사용자"(-101)는 끝난 것으로 본다. 그래서 여러 번 불러도 된다.
- 그사이 같은 사람이 다시 가입했으면 할 일을 버린다. 새 연결을 끊으면 안 되기 때문이다.

### Apple이 보내는 알림

`consent-revoked`, `account-deleted`를 받으면 그 Apple 계정의 회원 자료를 지운다. TN3194가 두 경우 모두 회원 자료 삭제를 요구한다. 계정을 만든 시각보다 앞선 알림은 무시한다. 우리가 토큰을 취소한 뒤 같은 사람이 다시 가입한 경우를 지키기 위해서다.

### 찜 알림은 정보나루 조회를 늘리지 않는다

- 메일 알림을 받는 회원: 기존 확인 결과로 메일과 함께 앱 알림을 보낸다. 조회 수는 그대로다.
- 메일이 닿지 않는 회원(지금 로그인으로 만든 계정은 메일을 저장하지 않는다): 그날 위 확인에서 이미 얻은 결과만 쓴다.
- `IOS_PUSH_DAILY_LOOKUPS`를 올리면 그 수만큼 더 확인한다. 기존 하루 예산(LOW)과 실행당 300권 상한 안에서만 쓴다.
- 여러 명이 찜한 책은 한 번만 조회한다. 오래 확인하지 못한 책부터 보고, 같은 날이면 기다리는 사람이 많은 책이 먼저다. 못 본 책은 다음 날 앞에 온다. 예산이 없어 조회하지 못한 책은 자리를 잃지 않는다.

### 같은 알림을 두 번 보내지 않는다

보내기 전에 기록(`notification_logs.type = 'wishlist_push'`)을 남긴다. 같은 책은 7일(주간은 14일) 안에 다시 보내지 않는다. Apple이 확실히 거절하면 기록을 실패로 바꿔 다음 날 다시 보내고, 답을 못 받으면 보낸 것으로 본다. 메일 기록과 따로라서 메일만 실패해도 앱 알림이 되풀이되지 않는다.

## 오너가 준비할 것

값은 API 서버의 환경 파일에만 넣는다. 저장소와 대화에 적지 않는다. 웹에는 새 값이 없다.

| 기능 | 환경변수 | 어디서 |
| --- | --- | --- |
| Apple 로그인 | `APPLE_TEAM_ID` | Apple 개발자 계정의 Membership |
| | `APPLE_CLIENT_ID` | 앱의 번들 ID `com.nearbook.app` |
| | `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | Keys에서 Sign in with Apple을 켠 키. `.p8`은 한 번만 받을 수 있다 |
| | `APPLE_TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32`. 바꾸면 이미 저장한 토큰을 취소할 수 없다 |
| 앱 알림 | `APNS_TOPIC` | 번들 ID와 같다 |
| | `APNS_KEY_ID`, `APNS_PRIVATE_KEY` | Keys에서 APNs를 켠 키. 개발용과 운영용을 모두 쓸 수 있는 키로 만든다 |
| | `IOS_PUSH_DAILY_LOOKUPS` | 추가 조회 상한. 기본 0. 출시 전에 정한다 |
| 카카오 연결 끊기 | `KAKAO_ADMIN_KEY` | 카카오 개발자 콘솔 → 앱 → 어드민 키 |

- App ID에 Sign in with Apple과 Push Notifications를 켠다.
- Sign in with Apple의 서버 간 알림 주소: `https://api.near-book.com/webhooks/apple`. TLS 1.2 이상이어야 한다.
- 카카오 어드민 키: **지금 쓰는 REST API 키로는 연결을 끊을 수 없어 새 값이 필요하다.** 사용 가능 API에 연결 끊기가 허용돼 있어야 한다. 허용 IP를 등록했다면 API 서버의 IP도 넣는다(등록하지 않으면 제한이 없다).
- 기능마다 값이 모두 있고 형식이 맞아야 켜진다. 일부만 있으면 시작 로그에 경고가 남고 꺼진다.

## 배포 순서

`main`에 병합하면 API와 웹이 자동 배포된다.

1. **웹의 앱 모드 PR**을 먼저 병합한다. 개인정보처리방침의 "iOS 앱에서는 이용 통계를 수집하지 않는다"가 이 PR로 사실이 된다.
2. DB를 백업하고 `packages/db/src/migrations/0013_ios_app.sql`을 적용한다. 새 표 다섯 개만 만들고 기존 표는 바꾸지 않는다. 표의 주인 역할로 실행한다. 로그인 세션 표에 쓸 수 있는 역할에 같은 권한을 준다.
3. `KAKAO_ADMIN_KEY`를 넣는다. 계정 삭제 안내와 개인정보처리방침이 "연결 끊기를 요청한다"고 말하므로 병합 전에 있어야 한다.
4. 개인정보처리방침 문안을 승인받고 시행일(`apps/web/app/privacy/page.tsx`의 `UPDATED_AT`, `apps/web/app/sitemap.ts`의 `PRIVACY_UPDATED_AT`)을 배포일로 바꾼다.
5. 이 PR을 병합한다. Apple 값이 없으면 Apple 로그인과 앱 알림은 꺼진 채다.
6. Apple 등록이 끝나면 값을 넣고 API를 다시 시작한다. `GET /auth/apple`이 200이면 켜진 것이다.

마이그레이션보다 API가 먼저 나가도 로그인, 로그아웃, 계정 삭제는 지금처럼 동작한다(시험함). 다만 2번 전에 3번이나 6번의 값을 넣으면 안 된다.

## 되돌리기

- **기능만 끄기**: 해당 환경변수를 비우고 API를 다시 시작한다. 웹의 단추도 사라진다. 이미 만든 Apple 계정의 로그인 세션은 유지되지만 다시 로그인할 수는 없다.
- **이전 API로**: 그대로 되돌리면 된다. 이전 API는 새 표를 모르고 새 표는 기존 표에 딸려 지워진다. 이전 API가 도는 동안의 차이
  - Apple 계정을 삭제해도 Apple 연결은 끊기지 않는다. 사용자가 직접 끊어야 한다.
  - 로그아웃해도 기기 토큰이 남는다. 알림은 가지 않고, 새 API의 다음 알림 작업이 지운다.
  - 앱 알림을 보낸 책은 이전 API가 최근에 알린 것으로 보아 최대 7일(주간 14일) 동안 메일이 가지 않을 수 있다.
  - 남은 연결 끊기 할 일이 7일 뒤 자동으로 지워지지 않는다. 오래 되돌려 둘 때는 `DELETE FROM nearbook.provider_unlink_jobs WHERE created_at < now() - interval '7 days'`를 실행한다.
- **표 지우기**(완전히 그만둘 때만, 이전 API로 되돌린 뒤): `DROP TABLE nearbook.ios_devices, nearbook.apple_refresh_tokens, nearbook.auth_used_nonces, nearbook.provider_unlink_jobs, nearbook.wishlist_app_checks;`

## 확인하지 못한 것

- 실제 Apple, 카카오, APNs와의 통신. 시험은 모두 가짜 서버로 했다.
- 연결되지 않은 사용자에게 카카오 연결 끊기가 -101을 주는지. 공통 오류표에만 있고 연결 끊기 항목에는 없다.
- Apple 서버 간 알림의 본문 모양(`{"payload": "..."}`)은 문서 예시를 따랐다. 재전송 규칙은 문서에서 찾지 못했다.
- 위치정보법상 신고가 필요한지.
