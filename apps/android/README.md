# 우리동네책 Android 앱

`https://www.near-book.com`을 그대로 담는 TWA(Trusted Web Activity) 앱이다. 패키지는 `com.nearbook.app`.
[android-browser-helper](https://github.com/GoogleChrome/android-browser-helper)의 액티비티를 매니페스트에서 바로 쓰므로 Java/Kotlin 코드는 없다.
`package.json`이 없어 pnpm/turbo 작업과 기존 CI에는 포함되지 않는다.

## 빌드

JDK 17 이상(21로 확인)과 Android SDK(platform 36)가 필요하다.

```sh
cd apps/android
export ANDROID_HOME=<Android SDK 경로>
export NEARBOOK_KEYSTORE_PROPERTIES=<keystore.properties 경로>   # 없으면 debug 키로 서명
./gradlew :app:lintRelease :app:assembleRelease :app:bundleRelease
```

- AAB(Play 업로드용): `app/build/outputs/bundle/release/app-release.aab`
- APK(시험용): `app/build/outputs/apk/release/app-release.apk`

`업로드 키 설정이 없어…` 경고가 나온 결과물은 debug 서명이라 Play에 올릴 수 없다.

## 서명

업로드 키는 저장소에 넣지 않는다. `keystore.properties` 형식(`storeFile`은 이 파일이 있는 폴더 기준):

```properties
storeFile=upload.p12
storePassword=...
keyAlias=upload
keyPassword=...
```

지문 확인: `keytool -printcert -jarfile app-release.aab`

## 버전 올리기

`app/build.gradle.kts`의 `versionCode`를 1 이상 올리고(Play는 같은 값을 다시 받지 않는다) `versionName`을 바꾼다.
웹만 바뀐 경우에는 앱을 새로 올릴 필요가 없다.

## assetlinks

`https://www.near-book.com/.well-known/assetlinks.json`에 앱 서명 지문이 있어야 주소창이 사라지고 앱 링크가 열린다. 없으면 주소창이 보이는 Custom Tab으로 동작한다.

1. Play Console에 첫 AAB를 올리고 Play 앱 서명 화면에서 **앱 서명 키** SHA-256을 확인한다. Play가 설치하는 앱은 업로드 키가 아니라 이 키로 서명된다.
2. 웹의 assetlinks.json에 `com.nearbook.app`과 앱 서명 키 지문을 넣는다. 직접 설치한 APK도 쓰려면 업로드 키 지문도 함께 넣는다.
3. 확인: `adb shell pm verify-app-links --re-verify com.nearbook.app` 뒤 `adb shell pm get-app-links com.nearbook.app`이 `verified`인지 본다.

배포 전에 주소창 없는 화면을 보려면(시험 기기의 Chrome에서만):

```sh
adb shell "echo '_ --disable-digital-asset-link-verification-for-url=\"https://www.near-book.com\"' > /data/local/tmp/chrome-command-line"
adb shell am set-debug-app --persistent com.android.chrome
adb shell am force-stop com.android.chrome
```

끝나면 `adb shell am clear-debug-app`과 위 파일 삭제로 되돌린다.

## 정해 둔 것

- **지원 버전**: target 36은 [Play 요구](https://developer.android.com/google/play/requirements/target-sdk)(2026-08-31부터 새 앱은 API 36 이상). min 26은 라이브러리 최소(24)보다 높고, 적응형 아이콘이 기본 지원되어 옛 형식 아이콘을 따로 둘 필요가 없는 첫 버전이다.
- **대체 동작**: TWA를 지원하지 않는 브라우저에서는 Custom Tabs로 연다. WebView는 쓰지 않는다.
- **권한**: 알림(`POST_NOTIFICATIONS`)만 선언한다. 웹 푸시를 앱 이름으로 보여주기 위해서다. 카메라·위치는 브라우저가 묻는다.
- **앱 링크**: `www.near-book.com` 전체. 단 `/auth/`는 뺀다. 다른 브라우저에서 시작한 카카오 로그인의 콜백을 앱이 가로채면 로그인이 실패할 수 있어서다. Android 15(API 35) 이상에서만 적용된다.
- **`ManageDataLauncherActivity`는 지우지 않는다**: android-browser-helper 2.8.0은 이 선언이 없으면 앱을 켤 때 죽는다. 길게 누르면 나오는 "Site Settings" 바로가기도 여기서 나오며, 이 버전은 이름이 코드에 영문으로 박혀 있어 바꿀 수 없다.
- **웹과 맞출 값**: 바로가기(`res/xml/shortcuts.xml`)·세로 고정·`theme_color`는 `apps/web/app/manifest.ts`, 아이콘은 `apps/web/app/icon.svg`를 따른다.
