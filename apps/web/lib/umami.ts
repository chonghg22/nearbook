declare global {
  interface Window {
    umami?: { track: (name: string) => unknown; identify: (data: Record<string, string>) => unknown }
  }
}

const SENT_KEY = 'nearbook-android-app-reported'

/** Umami 세션에 앱 이용을 표시한다(탭당 한 번). 스크립트는 늦게 뜰 수 있어 몇 번 기다린다. */
export function reportAndroidAppSession(attempt = 0): void {
  try {
    if (window.sessionStorage.getItem(SENT_KEY)) return
    if (!window.umami) {
      if (attempt < 10) window.setTimeout(() => reportAndroidAppSession(attempt + 1), 500)
      return
    }
    window.sessionStorage.setItem(SENT_KEY, '1')
    window.umami.identify({ platform: 'android-app' })
    window.umami.track('android_app_open')
  } catch {
    // 통계 실패가 화면 동작을 막으면 안 된다.
  }
}
