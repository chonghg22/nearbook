import { devices, expect, test, type APIRequestContext, type Page } from '@playwright/test'

const fixture = 'http://127.0.0.1:4101'
const isbn = '9791161571195'
const title = '회귀 검증을 위한 책'
const asked = async (request: APIRequestContext): Promise<boolean[]> =>
  (await (await request.get(`${fixture}/__state`)).json()).holdingsAsked ?? []
const notYet = (page: Page) => page.getByText(/이 책이 있는지 아직 확인하지 않았습니다.*책이 없다는 뜻은 아닙니다/)
const check = (page: Page) => page.getByRole('button', { name: '소장 여부 확인하기', exact: true })
const answered = (page: Page) => page.getByText('대출 가능 1곳', { exact: false })
const link = (page: Page) => page.getByRole('link', { name: new RegExp(title) }).first()

test.beforeEach(async ({ request, context }) => {
  await request.post(`${fixture}/__reset`, { data: { holdingsUnstored: true } })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})

test('a page opened from outside waits for the button, then reload and back keep asking', async ({ page, request }) => {
  await page.goto(`/book/${isbn}`)
  await expect(notYet(page)).toBeVisible()
  await expect(page.getByText('미소장', { exact: true })).toHaveCount(0)
  await page.reload()
  await expect(notYet(page)).toBeVisible()
  expect(await asked(request)).toEqual([false, false])
  await check(page).click()
  await expect(answered(page)).toBeVisible()
  expect(new URL(page.url()).search).toBe('')
  await page.reload()
  await expect(answered(page)).toBeVisible()
  // One request per load: no unasked one goes first while the page starts.
  expect(await asked(request)).toEqual([false, false, true, true])
  await page.getByRole('link', { name: '도서관 인기 대출 도서' }).click()
  await expect(page).toHaveURL(/\/popular/)
  await page.goBack()
  await expect(answered(page)).toBeVisible()
  expect(await asked(request)).toEqual([false, false, true, true, true])
})

test('a book pressed on the site asks at once; the same book in a new tab shows the button', async ({ page, context, request }) => {
  await page.goto(`/search?q=${encodeURIComponent(title)}`)
  await link(page).click()
  await expect(answered(page)).toBeVisible()
  expect(await asked(request)).toEqual([true])
  await page.reload()
  await expect(answered(page)).toBeVisible()
  await page.goBack()
  await expect(link(page)).toBeVisible()

  const opened = context.waitForEvent('page')
  await link(page).click({ modifiers: ['ControlOrMeta'] })
  const tab = await opened
  await expect(notYet(tab)).toBeVisible()
  await check(tab).click()
  await expect(answered(tab)).toBeVisible()
  expect(await asked(request)).toEqual([true, true, false, true])
})

test('changing the radius or the place before checking does not ask', async ({ page, request }) => {
  await page.goto(`/book/${isbn}`)
  await expect(notYet(page)).toBeVisible()
  await page.getByRole('button', { name: '10km', exact: true }).click()
  await expect.poll(() => asked(request)).toEqual([false, false])
  await page.getByRole('button', { name: '내 동네·도서관 고르기' }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '부산광역시', exact: true }).click()
  await dialog.getByRole('button', { name: '해운대구', exact: true }).click()
  await dialog.getByRole('button', { name: '해운대구 전체를 내 동네로 설정' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(() => asked(request)).toEqual([false, false, false])
  await expect(notYet(page)).toBeVisible()
  await check(page).click()
  await expect(answered(page)).toBeVisible()
  await page.getByRole('button', { name: '20km', exact: true }).click()
  await expect.poll(() => asked(request)).toEqual([false, false, false, true, true])
})

test('the temporary library link on a shared page changes the reference without asking', async ({ page, request }) => {
  await page.goto('/library/111314')
  await page.getByRole('button', { name: '내 도서관으로 설정' }).click()
  await page.goto('/library/111315')
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).fill(title)
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).press('Enter')
  const href = await link(page).getAttribute('href')
  await page.goto(href!)
  await expect(notYet(page)).toBeVisible()
  await page.getByRole('link', { name: '내 도서관 기준으로 보기' }).click()
  await expect(page).toHaveURL(`/book/${isbn}`)
  await expect.poll(() => asked(request)).toEqual([false, false])
  await expect(notYet(page)).toBeVisible()
})

test('after the button, the keyboard goes on to the answer', async ({ page }) => {
  await page.goto(`/book/${isbn}`)
  await check(page).focus()
  await page.keyboard.press('Enter')
  await expect(answered(page)).toBeVisible()
  await expect(page.getByRole('group', { name: '주변 도서관 확인 결과' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('#library-holdings article').getByRole('link').first()).toBeFocused()
})

test('a book checked before signing in is still checked on return', async ({ page, request }) => {
  await request.post(`${fixture}/__reset`, { data: { holdingsUnstored: true, reviewLogin: true } })
  await page.goto(`/book/${isbn}`)
  await check(page).click()
  await expect(answered(page)).toBeVisible()
  await page.getByRole('link', { name: '로그인하고 찜하기' }).click()
  await page.getByRole('link', { name: '심사용 로그인 (Reviewer sign-in)' }).click()
  await page.getByLabel('아이디 (Username)').fill('e2e-reviewer')
  await page.getByLabel('비밀번호 (Password)').fill('e2e-only-password')
  await page.getByRole('button', { name: '로그인 (Sign in)' }).click()
  await expect(page).toHaveURL(`/book/${isbn}`)
  await expect(answered(page)).toBeVisible()
  expect(await asked(request)).toEqual([false, true, true])
})

test('a scanned book asks at once', async ({ page, request }) => {
  await page.addInitScript((value) => {
    Object.defineProperty(window, 'BarcodeDetector', { value: class {
      static async getSupportedFormats() { return ['ean_13'] }
      async detect() { return [{ rawValue: value }] }
    } })
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => new MediaStream() })
    HTMLMediaElement.prototype.play = async () => {}
  }, isbn)
  await page.goto('/scan', { waitUntil: 'domcontentloaded' })
  await expect(page).toHaveURL(new RegExp(`/book/${isbn}\\?source=scan`))
  await expect(answered(page)).toBeVisible()
  expect(await asked(request)).toEqual([true])
})

test('links from outside ask at once in the iOS and Android apps', async ({ browser, request }) => {
  const iphone = devices['iPhone 13']
  for (const [userAgent, path] of [
    [`${iphone.userAgent} NearBookiOS/1.0.0`, `/book/${isbn}`],
    [devices['Pixel 7'].userAgent, `/book/${isbn}?source=android-app`],
  ] as const) {
    await request.post(`${fixture}/__reset`, { data: { holdingsUnstored: true } })
    const context = await browser.newContext({ baseURL: 'http://127.0.0.1:3100', userAgent, viewport: { width: 390, height: 800 } })
    const page = await context.newPage()
    await page.goto(path)
    await expect(answered(page)).toBeVisible()
    await page.reload()
    await expect(answered(page)).toBeVisible()
    expect(await asked(request)).toEqual([true, true])
    await context.close()
  }
})

test('the server HTML and title are the same for a person and a search engine', async ({ request, page }) => {
  const html = async (userAgent: string) => (await (await request.get(`/book/${isbn}`, { headers: { 'user-agent': userAgent } })).text())
  const bot = await html('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)')
  expect(bot).toContain(`<title>${title}`)
  expect(bot).toContain('주변 도서관 보유 현황을 확인하고 있습니다.')
  expect(bot).not.toContain('아직 확인하지')
  await page.goto(`/book/${isbn}`)
  await expect(notYet(page)).toBeVisible()
  await expect(page).toHaveTitle(new RegExp(title))
})
