/**
 * Known crawler / automation user agents. Matched requests are served provider data from cache
 * only, so crawlers never spend the external API budget. A missing UA is NOT treated as a bot:
 * the web app reaches this API through the Next.js /api rewrite, and a proxy that drops the
 * header must not silently turn every visitor into cache-only.
 */
const CRAWLER_UA = new RegExp(
  [
    '(?<!cu)bot\\b', // Googlebot/2.1, bingbot, Applebot, AhrefsBot, GPTBot ... (not the CUBOT phone brand)
    'crawler', 'crawling', 'spider', 'slurp', 'yeti', 'daumoa', 'facebookexternalhit', 'bingpreview',
    'mediapartners-google', 'adsbot', 'google-inspectiontool', 'feedfetcher', 'headlesschrome',
    'lighthouse', 'chrome-lighthouse', 'pagespeed', 'ptst', 'python-requests', 'python-urllib',
    'scrapy', 'curl/', 'wget/', 'go-http-client', 'java/', 'okhttp', 'libwww-perl', 'httpclient',
  ].join('|'),
  'i'
)

export function isCrawlerUserAgent(userAgent: string | string[] | undefined | null): boolean {
  const ua = Array.isArray(userAgent) ? userAgent.join(' ') : userAgent
  if (!ua) return false
  return CRAWLER_UA.test(ua)
}

/**
 * Positive check for budgets reserved for people. Every current browser and in-app browser starts with
 * "Mozilla/"; server-side fetches, scripts and a missing UA do not, and never spend those budgets.
 */
export function isBrowserUserAgent(userAgent: string | string[] | undefined | null): boolean {
  const ua = Array.isArray(userAgent) ? userAgent.join(' ') : userAgent
  return !!ua && /^Mozilla\//.test(ua) && !isCrawlerUserAgent(ua)
}

/** The iOS app adds `NearBookiOS/<version>` to its browser user agent. Everything it opens is opened by a person. */
const IOS_APP_UA = /\bNearBookiOS\//

/**
 * Who may spend the holdings share: the web app's mark (a book opened inside the site, the check button) or the
 * iOS app. Everyone else gets stored answers only. Both can be imitated; the daily holdings and regular shares
 * still bound the cost.
 */
export function mayCheckHoldings(userAgent: string | undefined, mark: string | undefined): boolean {
  return isBrowserUserAgent(userAgent) && (mark === '1' || IOS_APP_UA.test(userAgent ?? ''))
}
