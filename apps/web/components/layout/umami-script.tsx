/**
 * Umami를 넣는 스크립트. iOS 앱이면 파일 요청도 하지 않는다.
 * <script src>를 HTML에 두면 User-Agent를 보기 전에 브라우저가 먼저 내려받고,
 * 서버에서 빼면 저장된 HTML을 앱과 웹이 함께 쓸 수 없다(ios-app-mode.tsx).
 */
export function umamiLoader(src: string, websiteId: string) {
  const value = (text: string) => JSON.stringify(text).replace(/</g, '\\u003c')
  return `if(!/\\bNearBookiOS\\//.test(navigator.userAgent)){var s=document.createElement('script');s.async=false;s.src=${value(src)};s.dataset.websiteId=${value(websiteId)};document.head.appendChild(s)}`
}

export function UmamiScript({ src, websiteId }: { src: string; websiteId: string }) {
  return <script dangerouslySetInnerHTML={{ __html: umamiLoader(src, websiteId) }} />
}
