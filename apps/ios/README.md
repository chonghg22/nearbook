# 우리동네책 iOS 앱 (iPhone · iPad)

SwiftUI로 만든 앱 화면 안에서 운영 웹(`www.near-book.com`)을 보여 준다. 방식을 고른 이유와 심사 위험은 [docs/ios-app.md](../../docs/ios-app.md)에 있다.

- 번들 ID `com.near-book.app`(Android의 `com.nearbook.app`과 다름. Apple에서 그 이름을 쓸 수 없었다), 1.0.0 (1)
- 최소 iOS·iPadOS 18.0, Xcode 26, Swift 6. 외부 라이브러리 없음
- `package.json`이 없어 pnpm·turbo와 기존 CI·배포 대상에 들어가지 않는다. CI는 이 앱을 빌드하지 않는다.

## 구조

| 파일 | 하는 일 |
| --- | --- |
| `RootView` | 탭 5개. iPad는 위쪽 탭 막대와 사이드바(둘러보기 포함) |
| `WebPage`, `WebScreen` | 웹뷰 하나와 제목·뒤로·공유·진행·오류 화면 |
| `WebPageScript` | 웹 머리글·바닥글 숨기기, 웹 글자를 기기 글자 크기에 맞추기, `/scan` 링크를 앱 스캐너로 보내기 |
| `WebBridge` | 웹이 부르는 앱 기능(Apple 로그인 창, 알림 권한과 기기 토큰). 약속은 `docs/ios-app-api.md` |
| `PushNotifications` | 알림 권한, 기기 토큰, 눌렀을 때 여는 화면 |
| `LinkPolicy` | 주소를 웹뷰·Safari 화면·다른 앱 중 어디에서 열지 정하기, 공유할 주소 만들기 |
| `ScannerScreen`, `BarcodeCamera`, `ISBN` | 바코드 스캔, 카메라 권한 안내, ISBN 숫자 입력 |
| `LibrariesScreen`, `NearbyLibraries` | 위치로 가까운 도서관 찾기(Apple 지도와 목록) |
| `MyScreen` | 계정, 계정 삭제, 도움말, 개인정보처리방침, 약관 |

## 실행과 시험

Xcode에서 `NearBook.xcodeproj`를 열고 시뮬레이터를 골라 실행한다. 서명은 필요 없다. 앱은 밝은 모드로 고정되어 있다.

Sign in with Apple과 푸시 권한은 `NearBook.entitlements`에 있다. 시뮬레이터 빌드는 개발자 등록 없이 되고, 실제 기기 빌드부터 팀과 앱 ID 설정이 필요하다. `APS_ENVIRONMENT`는 Debug가 `development`, Release가 `production`이다.

알림을 눌렀을 때는 시뮬레이터에서 볼 수 있다(알림을 먼저 허용해야 한다). 실제 알림처럼 `interruption-level`을 `passive`로 보내면 배너 없이 알림 센터에만 쌓인다.

```sh
echo '{"aps":{"alert":{"title":"찜한 책을 빌릴 수 있어요"}},"path":"/me/wishlist?source=push"}' | xcrun simctl push <기기 ID> com.near-book.app -
```

흐름 시험은 웹의 E2E용 로컬 서버를 쓴다. 운영이나 정보나루로 요청하지 않는다.

```sh
# 저장소 루트에서. 3100(웹)과 4101(가짜 API) 포트를 쓴다.
apps/ios/scripts/fixture-server.sh

# 다른 터미널, apps/ios에서
xcrun simctl location <기기 ID> set 37.5665,126.9780
xcodebuild test -project NearBook.xcodeproj -scheme NearBook -destination 'id=<기기 ID>'
```

디버그 빌드만 읽는 환경변수:

- `NEARBOOK_BASE_URL`: 웹 주소를 바꾼다.
- `NEARBOOK_NEARBY_MAX_AGE`: 가까운 도서관 목록을 오래됐다고 보는 시간(초). 기본은 300이다.
- `NEARBOOK_LAUNCH_NOTIFICATION`: 꺼진 앱을 이 주소의 알림으로 연 것처럼 시작한다
- `NEARBOOK_START_PATH`: 홈 탭에서 처음 열 주소
- `NEARBOOK_OFFLINE=1`: 연결이 끊긴 것으로 본다. 시뮬레이터는 Mac의 연결을 그대로 쓰기 때문이다.

화면 모음은 `TEST_RUNNER_NEARBOOK_GALLERY=1 xcodebuild test … -only-testing:NearBookUITests/GalleryTests`로 찍는다. 기본 주소가 운영 웹이므로 필요할 때만 돌린다.

웹의 앱 모드, Apple 단추, 앱 알림 화면까지 이어 보려면 그 화면이 든 웹을 3100번에, `apps/web/e2e/server.mjs`를 4101번에 띄운다. 그다음 시뮬레이터에서 앱을 지우고 `TEST_RUNNER_NEARBOOK_APP_MODE=1 xcodebuild test … -only-testing:NearBookUITests/AppModeTests`를 돌린다. 이 시험은 디버그 빌드에만 있는 `NEARBOOK_FAKE_APPLE=1`로 Apple 창 대신 가짜 서버용 값을 돌려준다.

두 포트를 다른 일에 쓰고 있으면 시험에 `TEST_RUNNER_NEARBOOK_TEST_WEB`과 `TEST_RUNNER_NEARBOOK_TEST_API`로 주소를 알려 준다.
