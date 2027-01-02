# iOS 앱과 웹·서버 사이의 약속

작성일 2027-01-01(같은 날 4절 주소와 `coverage`, 6절을 고침. 2027-01-02에 4절의 계정 전환·권한 꺼짐과 6절을 고침). 대상은 `apps/ios`(User-Agent에 `NearBookiOS/`가 들어가는 앱)다. Apple 로그인, 찜한 책 알림, 로그아웃과 계정 삭제를 다룬다.

## 1. 원칙

- **화면과 세션은 웹이 맡고, 앱은 OS 기능만 빌려준다.** Apple 단추, 알림 켜기 단추, 서버 호출은 모두 웹 화면에 있다. 앱은 Apple 로그인 창을 띄우고 APNs 기기 토큰을 건네준다.
- **앱은 세션 쿠키를 만지지 않는다.** 서버 호출이 WKWebView 안의 같은 출처 `fetch`로 나가므로 응답의 `Set-Cookie`가 곧바로 그 웹뷰의 쿠키 저장소에 들어간다. `URLSession`으로 부르거나 `WKHTTPCookieStore`로 옮기지 않는다.
- 모든 탭의 웹뷰가 기본 데이터 저장소(`WKWebsiteDataStore.default()`)를 함께 써야 한 번 로그인하면 모든 탭이 로그인된다.
- 서버 설정이 없거나 앱에 다리(2절)가 없으면 단추가 나오지 않는다. 카카오 로그인과 메일 알림은 지금처럼 동작한다. 그래서 서버와 앱을 어느 순서로 내도 된다.

## 2. 웹 ↔ 앱 다리

앱은 `WKScriptMessageHandlerWithReply`를 이름 `nearbook`으로, 페이지 세계(`.page`)에 등록한다.

```swift
configuration.userContentController.addScriptMessageHandler(handler, contentWorld: .page, name: "nearbook")
```

웹은 `await window.webkit.messageHandlers.nearbook.postMessage({ type, ... })`로 부르고 답을 기다린다.

**앱이 반드시 확인할 것**: `message.frameInfo.isMainFrame`이 참이고 `frameInfo.securityOrigin`의 프로토콜·호스트·포트가 `AppConfig.baseURL`과 같을 때만 답한다. 아니면 `unavailable`로 거절한다. 카카오 로그인 화면도 같은 웹뷰에서 열리기 때문이다.

실패는 `replyHandler(nil, "<코드>")`로 알린다. 코드는 아래 셋뿐이다.

| 코드 | 뜻 | 웹 동작 |
| --- | --- | --- |
| `canceled` | 사용자가 창을 닫음(`ASAuthorizationError.canceled`) | 안내 없이 원래 화면 |
| `unavailable` | 이 기기나 빌드에서 쓸 수 없음, 출처가 다름 | "이 기기에서 사용할 수 없습니다" |
| `failed` | 그 밖의 오류 | "다시 시도해 주세요" |

### `apple-sign-in`

요청 `{ "type": "apple-sign-in", "nonce": "<소문자 16진수 64자>" }`

- `ASAuthorizationAppleIDRequest.nonce`에 받은 값을 **그대로** 넣는다. 다시 해시하지 않는다(서버가 이미 SHA-256으로 만든 값이다).
- `requestedScopes = [.fullName]`. 메일은 요청하지 않는다. 서버가 쓰지 않고 저장하지 않는다.

답

```json
{ "identityToken": "<JWT 문자열>", "authorizationCode": "<문자열>", "fullName": "홍길동" }
```

- `identityToken`과 `authorizationCode`는 `Data`를 UTF-8 문자열로 바꾼 것이다. 둘 중 하나라도 없으면 `failed`.
- `fullName`은 `PersonNameComponentsFormatter`로 만든 문자열이고 없으면 뺀다. Apple은 처음 한 번만 준다.
- 앱은 이 값들을 저장하거나 기록에 남기지 않는다.

### `push-status`

요청 `{ "type": "push-status" }`. **권한 창을 띄우지 않는다.** 알림 설정 화면은 열릴 때와 다시 보일 때(기기 설정에서 돌아올 때)마다 묻는다.

답

```json
{ "permission": "granted", "token": "<16진수>", "environment": "production" }
```

- `permission`: `granted`(authorized, provisional, ephemeral), `denied`, `undetermined`.
- `granted`이면 `registerForRemoteNotifications()`로 받은 지금 토큰을 넣는다. 토큰을 10초 안에 받지 못하면 `token` 없이 답한다.
- `token`: 기기 토큰 바이트의 소문자 16진수. 길이를 고정하지 않는다.
- `environment`: 서명 프로필의 `aps-environment`가 `development`이면 `sandbox`, 아니면 `production`. TestFlight와 App Store는 `production`이다.

### `push-enable`

요청 `{ "type": "push-enable" }`. 사용자가 웹의 "앱 알림 켜기"를 눌렀을 때만 온다.

- `undetermined`이면 권한 창(`[.alert, .sound, .badge]`)을 띄우고, 이미 정해졌으면 창 없이 지금 상태를 답한다.
- 답은 `push-status`와 같다. 거부는 오류가 아니라 `permission: "denied"`다.

### `open-settings`

요청 `{ "type": "open-settings" }`. 앱의 알림 설정(`UIApplication.openNotificationSettingsURLString`)을 연다. 답은 `{}`.

앱은 첫 실행 때 권한 창을 먼저 띄우지 않는다. 웹의 단추가 시작점이다.

## 3. Apple 로그인

```
웹 /login(앱에서만 단추) ─ POST /auth-api/apple/nonce ─▶ 웹 서버: nonce 원문은 httpOnly 쿠키, 해시는 응답
웹 ─ nearbook: apple-sign-in(nonce 해시) ─▶ 앱 ─ Apple 창 ─▶ 토큰과 인가 코드
웹 ─ POST /auth-api/apple/session ─▶ 웹 서버 ─▶ API POST /auth/apple/session ─▶ 검증, Apple 코드 교환
웹 서버 ─ Set-Cookie: nb_at, nb_rt ─▶ 웹뷰, 웹이 원래 보던 화면으로 이동
```

아래 주소는 **웹 화면이 부른다. 앱이 직접 부르지 않는다.** 앱 시험용 가짜 서버를 만들 때 참고한다.

`POST /auth-api/apple/nonce` → `200 { "nonce": "<16진수 64자>" }` + 쿠키 `nb_apple`(10분). 꺼져 있으면 `404 { "error": "not_found" }`.

`POST /auth-api/apple/session`, 본문 `{ identityToken, authorizationCode, fullName? }`

| 상태 | 본문 | 뜻 |
| --- | --- | --- |
| 200 | `{ "ok": true }` | 세션 쿠키 두 개가 들어갔다 |
| 401 | `{ "error": "login_failed" }` | 토큰·nonce·코드가 틀리거나 만료되거나 이미 썼다. 처음부터 다시 한다 |
| 403 | `{ "error": "forbidden" }` | 다른 출처에서 불렀다 |
| 404 | `{ "error": "not_found" }` | 서버 설정이 없어 꺼져 있다 |
| 503 | `{ "error": "unavailable" }` | Apple이나 API가 답하지 않는다. 처음부터 다시 한다 |

한 번 쓴 토큰과 코드는 다시 쓸 수 없다. 재시도는 항상 nonce부터 시작한다.

Apple 계정은 늘 새 계정이다. 같은 사람의 카카오 계정과 자동으로 합치지 않는다.

세션 쿠키 `nb_at`(15분)과 `nb_rt`(최대 30일, 쓸 때마다 연장, 로그인부터 최대 90일)는 httpOnly다. 카카오 로그인과 똑같고 갱신은 웹 서버가 한다.

## 4. 알림 기기 등록

기기 토큰은 **로그인 세션에 묶인다.** 앱이 할 일은 다리의 답뿐이고 등록·해제는 웹이 한다.

| 언제 | 누가 | 무엇 |
| --- | --- | --- |
| 알림 설정에서 켬 | 웹 | `push-enable` → `granted`이면 등록 |
| 앱을 열 때, 로그인한 뒤, 앱이 다시 보일 때 | 웹 | `push-status`를 묻고 아래 세 줄 가운데 하나를 한다. 상태가 그대로면 다시 보내지 않는다 |
| └ 이 계정이 이 기기에서 켰고 권한이 있음 | 웹 | 지금 토큰으로 등록(토큰이 바뀐 경우도 여기서 맞는다) |
| └ 이 계정이 켰지만 기기 설정에서 알림이 꺼짐 | 웹 | 이 세션의 기기 해제. 켠 기록은 남아서 다시 허용하고 앱으로 돌아오면 다시 등록된다 |
| └ 이 계정은 켜지 않았고 권한이 있음 | 웹 | 이 토큰에 남은 **다른 세션의** 등록 해제 |
| 알림 설정에서 끔 | 웹 | 이 세션의 기기 해제 |
| 로그아웃 | 서버 | 세션과 함께 기기 토큰 삭제. 서버에 닿지 않으면 화면에서는 로그아웃되고, 웹이 하루 안에 로그인 상태를 다시 읽을 때 끝낸다 |
| 계정 삭제 | 서버 | 계정과 함께 기기 토큰 삭제 |
| 로그아웃하지 않고 다른 계정으로 로그인 | 웹·서버 | 이 웹뷰의 쿠키에 있던 앞 세션만 끝내고 그 기기 토큰을 지운다(카카오, Apple, 심사용 모두). 다른 기기의 로그인은 그대로다. 새 계정은 직접 켜야 한다 |
| APNs가 무효라고 답함 | 서버 | 토큰 삭제 |

로그아웃이 서버에 닿지 않고 하루 안에 앱을 다시 열지도 않으면, 앞 계정의 세션과 기기 등록이 남아 알림이 그 폰에 계속 갈 수 있다. 그 뒤에는 앱을 여는 것만으로 멈추지 않는다. 그 폰에서 누구든 로그인하면 앞 등록이 지워져 멈추고, 로그인하지 않아도 세션이 만료되면(마지막 사용부터 최대 30일) 멈춘다.

세션이 끝나면(30일 동안 열지 않음) 알림도 멈춘다. 다시 로그인하면 이어진다.

웹이 부르는 주소는 `/api/me/ios-device`다(API의 `/me/ios-device`, 로그인 토큰 필요).

- `PUT { "token": "<소문자 16진수>", "environment": "production" | "sandbox" }` → `204`
- `DELETE` → `204`. 등록이 없어도 성공이다.
- `POST /api/me/ios-device/release { "token": "<소문자 16진수>" }` → `204`. 같은 토큰을 가진 다른 세션의 등록을 지운다. 내 등록은 그대로다.
- `GET` → `200 { "registered": false, "coverage": "shared" }`
- 오류: `400`(토큰이나 환경 값이 틀림), `401`(로그인하지 않았거나 끝난 세션), `404`(서버에 APNs 설정이 없음)

### 알림을 얼마나 보낼 수 있는지: `coverage`

메일 알림을 받는 회원의 책은 매일 모두 확인한다. 메일 주소가 없거나 메일 알림을 끈 회원은 정보나루 조회를 아끼려고 하루에 정해진 수만 확인한다(웹 푸시만 켠 회원과 합쳐 센다. 운영 값 50). 그래서 등록됐다는 것만으로 "알려 드린다"고 말하면 안 된다.

| 값 | 실제로 확인하는 범위 | 화면에서 해도 되는 말 |
| --- | --- | --- |
| `full` | 찜한 책 전부 | 빌릴 수 있게 되면 알려 드려요 |
| `limited` | 하루 상한 안에서 차례로(운영 설정) | 차례로 확인해요. 늦거나 오지 않을 수 있어요 |
| `shared` | 그날 다른 확인에서 이미 얻은 결과만(서버 설정이 0일 때) | 일부만 알려 드려요. 오지 않는 책이 많아요 |
| `no-library` | 확인하지 않음(기본 도서관 없음) | 내 도서관을 먼저 등록해 주세요 |

이 문구는 웹의 알림 설정 화면이 보여 준다. **앱의 권한 안내, 첫 화면 소개, App Store 설명에서도 모든 찜한 책을 알려 준다고 약속하지 않는다.** 앱이 직접 상태를 보여 줄 필요는 없다.

## 5. 알림 내용과 눌렀을 때

```json
{
  "aps": {
    "alert": { "title": "찜한 책을 빌릴 수 있어요", "body": "책 제목 외 2권 · 도서관 이름" },
    "interruption-level": "passive",
    "thread-id": "wishlist"
  },
  "path": "/me/wishlist?source=push"
}
```

- 새벽 4시 확인 뒤 보내므로 소리와 진동이 없다(`passive`, `sound` 없음). 앱 아이콘 숫자도 쓰지 않는다.
- 누르면 `path`를 `AppConfig.baseURL`에 붙여 연다. **`path`가 `/`로 시작하고 `//`로 시작하지 않으며, 만든 주소의 출처가 `baseURL`과 같을 때만** 연다. 아니면 홈을 연다.
- 앱이 꺼진 상태에서 눌러도(`didReceive response`) 같은 화면을 연다.
- 배너는 뜨지 않는다. 앱이 열려 있어도 알림 센터에만 쌓인다. `willPresent`가 `.banner`를 돌려줘도 `passive`이면 배너가 나오지 않는 것을 iOS 26.3 시뮬레이터에서 확인했다. 새벽에 보내므로 이대로 둔다. `willPresent`는 `[.list]`를 돌려주면 된다.
- 로그아웃된 상태면 웹이 로그인 화면으로 보냈다가 `path`의 화면으로 돌려보낸다.

## 6. 로그아웃과 계정 삭제

앱이 따로 할 일은 없다. 지금처럼 `/me`와 `/account-deletion`을 연다.

계정 삭제는 우리 자료를 먼저 지우고 Apple 토큰 취소나 카카오 연결 끊기를 이어서 한다. 외부 호출이 늦거나 실패해도 화면에는 삭제 완료로 보이고 서버가 뒤에서 다시 시도한다.

사용자가 기기 설정에서 Apple 로그인 사용을 중단하거나 Apple 계정을 지우면 Apple이 서버에 알린다. 서버는 **그 Apple 계정의 우리동네책 계정을 삭제한다.** 중단한 뒤 다시 Apple로 로그인한 계정은 지우지 않는다. 이유는 [`ios-server.md`](ios-server.md)에 있다. 앱은 다음 화면에서 로그아웃 상태가 된다.

## 7. 앱 프로젝트에 필요한 것

- Capabilities: Sign in with Apple, Push Notifications.
- 번들 ID `com.near-book.app`. 서버는 이 값을 토큰의 대상(`aud`)과 APNs 주제(`apns-topic`)로 확인한다.
- User-Agent에 `NearBookiOS/<버전>`. 웹은 이것으로만 앱을 알아본다.
