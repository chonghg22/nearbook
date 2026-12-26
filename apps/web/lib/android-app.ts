/** Android 앱(TWA)과 웹이 함께 쓰는 값. 앱 쪽 값은 apps/android 와 맞아야 한다. */
export const ANDROID_PACKAGE_NAME = 'com.nearbook.app'

/**
 * 앱 서명 인증서 SHA-256 지문. `AB:CD:…`(대문자 16진수 32쌍) 형식으로 넣는다.
 * 지문은 비밀값이 아니다. 목록이 비면 assetlinks.json 은 `[]` 이고, 앱은 주소창이 보이는 상태로 열린다.
 */
export const ANDROID_CERT_SHA256_FINGERPRINTS: readonly string[] = [
  // Play 앱 서명 키: 지금 Play 가 만든 설치 파일의 서명 (2026-12-26 확인)
  '33:78:CF:4C:A1:5C:60:D2:13:73:5D:59:9F:4C:A6:28:3D:58:16:77:FD:46:17:3A:68:63:E3:8E:48:29:35:C6',
  // Play Console 의 "모든 인증서 지문 복사"에 함께 나온 값 (이전 키·양자 내성 키로 추정)
  '3A:CF:85:67:5C:DB:B2:69:2B:E4:55:19:8F:3D:C7:58:1E:E1:51:B1:8C:23:2F:06:DA:59:E1:1F:03:1B:5B:3E',
  '51:8E:A4:24:CA:70:30:F9:79:B9:84:6B:EC:9F:10:D0:B9:01:B0:D4:24:34:EB:B3:8B:80:3A:62:4D:84:46:B7',
  // 업로드 키: APK 를 직접 설치해 시험할 때
  '0D:4E:73:D9:07:D7:9C:1E:4B:8C:2E:B0:2C:8C:FF:A3:7A:77:2E:D6:5F:9C:36:C6:4F:43:EC:04:95:5F:36:1A',
]

const FINGERPRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/

export function buildAssetLinks(fingerprints: readonly string[] = ANDROID_CERT_SHA256_FINGERPRINTS) {
  const invalid = fingerprints.filter((value) => !FINGERPRINT.test(value))
  if (invalid.length) throw new Error(`Invalid SHA-256 certificate fingerprint: ${invalid.join(', ')}`)
  if (!fingerprints.length) return []
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls'],
      target: {
        namespace: 'android_app',
        package_name: ANDROID_PACKAGE_NAME,
        sha256_cert_fingerprints: [...fingerprints],
      },
    },
  ]
}

const SESSION_KEY = 'nearbook-android-app'

/**
 * 앱에서 연 탭인지 확인한다. 첫 화면의 `source=android-app` 이나 referrer 를 보고 탭 단위로 기억한다.
 * TWA 는 Chrome 저장소를 함께 쓰므로 localStorage 에 두면 일반 방문까지 앱으로 집계된다.
 * display-mode 만으로는 설치한 웹앱(PWA)과 구분되지 않아 쓰지 않는다.
 */
export function isAndroidApp(): boolean {
  if (typeof window === 'undefined') return false
  const launched =
    new URLSearchParams(window.location.search).get('source') === 'android-app' ||
    `${document.referrer}/`.startsWith(`android-app://${ANDROID_PACKAGE_NAME}/`)
  try {
    if (launched) window.sessionStorage.setItem(SESSION_KEY, '1')
    return launched || window.sessionStorage.getItem(SESSION_KEY) === '1'
  } catch {
    return launched
  }
}
