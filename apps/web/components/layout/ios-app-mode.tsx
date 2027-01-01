/**
 * iOS 앱에서 머리글·바닥글·설치 안내를 화면이 그려지기 전에 없애고 Umami를 끈다.
 *
 * 홈 같은 페이지는 서버가 만든 HTML을 저장해 모두에게 준다. 서버에서 User-Agent로 나누면
 * 앱용과 웹용이 섞이거나 모든 페이지가 캐시를 잃는다. 그래서 HTML은 하나로 두고
 * <head>의 스크립트가 표시를 남기면 globals.css가 숨긴다.
 * 통계 스크립트보다 먼저 있어야 한다.
 */
export const IOS_APP_MODE_SCRIPT = `if(/\\bNearBookiOS\\//.test(navigator.userAgent)){document.documentElement.dataset.app='ios';try{localStorage.setItem('umami.disabled','1')}catch(e){}}`

export function IosAppMode() {
  return <script dangerouslySetInnerHTML={{ __html: IOS_APP_MODE_SCRIPT }} />
}
