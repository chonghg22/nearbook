/** iOS 앱(WKWebView)과 웹이 함께 쓰는 값. 앱의 `AppConfig.userAgentToken`과 맞아야 한다. */
const IOS_APP_USER_AGENT = /\bNearBookiOS\//

export function isIosAppUserAgent(userAgent: string | null | undefined): boolean {
  return IOS_APP_USER_AGENT.test(userAgent ?? '')
}

export function isIosApp(): boolean {
  return typeof navigator !== 'undefined' && isIosAppUserAgent(navigator.userAgent)
}
