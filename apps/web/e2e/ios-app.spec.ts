import { devices, expect, test, type Browser } from '@playwright/test'

const api = 'http://127.0.0.1:4101'
const baseURL = 'http://127.0.0.1:3100'
const iphone = devices['iPhone 13']

async function open(browser: Browser, userAgent: string, width = 390) {
  const context = await browser.newContext({ ...iphone, baseURL, userAgent, viewport: { width, height: 800 } })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
  return context
}
const events = async (page: import('@playwright/test').Page) => (await (await page.request.get(`${api}/__state`)).json()).events

test.beforeEach(({ request }) => request.post(`${api}/__reset`, { data: {} }))

test('the app and the web share one cached page, and only the app hides the site frame', async ({ browser }) => {
  const app = await open(browser, `${iphone.userAgent} NearBookiOS/1.0.0`)
  const web = await open(browser, iphone.userAgent)
  // 앱이 먼저 받은 캐시를 웹이 받아도, 그 반대여도 서로의 화면이 나오면 안 된다.
  for (const path of ['/', '/terms', '/search']) {
    for (const [context, shown] of [[app, false], [web, true], [app, false]] as const) {
      const page = await context.newPage()
      const errors: string[] = []
      page.on('console', (message) => { if (/hydrat/i.test(message.text())) errors.push(message.text()) })
      await page.goto(path)
      await expect(page.locator('body > header')).toBeVisible({ visible: shown })
      await expect(page.locator('body > footer')).toBeVisible({ visible: shown })
      expect(errors).toEqual([])
      await page.close()
    }
  }
  await app.close()
  await web.close()
})

test('the app never contacts either statistics server while the web still does', async ({ browser }) => {
  for (const [suffix, sends] of [[' NearBookiOS/1.0.0', false], ['', true]] as const) {
    const context = await open(browser, `${iphone.userAgent}${suffix}`)
    const page = await context.newPage()
    const statistics: string[] = []
    const seen: string[][] = []
    page.on('request', (request) => { if (/umami/.test(request.url())) statistics.push(new URL(request.url()).pathname) })
    await page.request.post(`${api}/__reset`, { data: {} })
    for (const path of ['/', '/terms', '/search']) {
      await page.goto(path)
      // 웹은 기록이 도착할 때까지, 앱은 늦게라도 나가는 요청이 없는지 잠깐 기다린다.
      if (sends) await expect.poll(() => statistics.at(-1)).toBe('/umami-send')
      else await page.waitForTimeout(1000)
      seen.push(statistics.splice(0))
    }
    await expect.poll(async () => (await events(page)).length > 0).toBe(sends)
    // 앱은 통계 서버에 접속하지 않고, 웹은 화면을 새로 열 때마다 한 번 받고 한 번 보낸다.
    expect(seen).toEqual(Array(3).fill(sends ? ['/umami.js', '/umami-send'] : []))
    await expect.poll(async () => {
      const { umamiLoads, umamiSites } = await (await page.request.get(`${api}/__state`)).json()
      return [umamiLoads, umamiSites]
    }).toEqual(sends ? [3, Array(3).fill('e2e-site')] : [undefined, undefined])
    await context.close()
  }
})

for (const width of [320, 375, 390, 430]) {
  test(`the home title keeps its words whole at ${width}px`, async ({ browser }) => {
    const context = await open(browser, iphone.userAgent, width)
    const page = await context.newPage()
    await page.goto('/')
    const heading = page.getByRole('heading', { level: 1 })
    const broken = await heading.evaluate((element) => {
      const words: string[] = []
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange()
          range.setStart(node, match.index)
          range.setEnd(node, match.index + match[0].length)
          if (new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size > 1) words.push(match[0])
        }
      }
      return words
    })
    expect(broken).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await context.close()
  })
}

test('the app has its own way to log out, because the site menu is hidden', async ({ browser }) => {
  for (const [suffix, shown] of [[' NearBookiOS/1.0.0', true], ['', false]] as const) {
    const context = await open(browser, `${iphone.userAgent}${suffix}`)
    const page = await context.newPage()
    await page.request.post(`${api}/__reset`, { data: { reviewLogin: true } })
    await page.goto('/login/review?next=/me')
    await page.getByLabel('아이디 (Username)').fill('e2e-reviewer')
    await page.getByLabel('비밀번호 (Password)').fill('e2e-only-password')
    await page.getByRole('button', { name: '로그인 (Sign in)' }).click()
    await expect(page).toHaveURL(/:3100\/me$/)
    const logOut = page.getByRole('main').getByRole('button', { name: '로그아웃' })
    await expect(logOut).toHaveCount(shown ? 1 : 0)
    if (shown) {
      await logOut.click()
      await expect(page).toHaveURL(/:3100\/$/)
      expect((await context.cookies()).some((cookie) => /^nb_(at|rt)$/.test(cookie.name))).toBe(false)
    }
    await context.close()
  }
})
