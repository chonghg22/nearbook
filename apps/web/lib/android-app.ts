/** Android 앱(TWA)과 웹이 함께 쓰는 값. 앱 쪽 값은 apps/android 와 맞아야 한다. */
export const ANDROID_PACKAGE_NAME = 'com.nearbook.app'

/**
 * 앱 서명 인증서 SHA-256 지문. `AB:CD:…`(대문자 16진수 32쌍) 형식으로 넣는다.
 * 지문은 비밀값이 아니다. 비어 있으면 assetlinks.json 은 `[]` 이고, 앱은 주소창이 보이는 상태로 열린다.
 */
export const ANDROID_CERT_SHA256_FINGERPRINTS: readonly string[] = [
  // Play 앱 서명 키 (Play Console > 앱 서명, 첫 업로드 뒤)
  // 업로드 키 (keytool -list -v 의 SHA256)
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
