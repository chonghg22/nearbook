import { test, expect, type Page } from '@playwright/test'

const isbn = '9791161571195'
const title = '회귀 검증을 위한 책'
const fixture = 'http://127.0.0.1:4101'
const mine = '검증 도서관'
const other = '지역 검증 도서관 111315'

test.beforeEach(async ({ request, context }) => {
  await request.post(`${fixture}/__reset`, { data: {} })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})
async function setOnLibraryPage(page: Page) {
  await page.goto('/library/111314')
  await page.getByRole('button', { name: '내 도서관으로 설정' }).click()
  await expect(page.getByText('내 도서관으로 설정했습니다')).toBeVisible()
}
const pinned = (page: Page, name: string) => page.getByRole('article', { name, exact: true })

test('set on the library page → reload → home → change → clear', async ({ page, request }) => {
  await setOnLibraryPage(page)
  await page.reload()
  await expect(page.getByText('내 도서관으로 설정했습니다')).toBeVisible()
  await page.goto('/')
  await expect(page.getByRole('heading', { name: '내 도서관 주변 도서관' })).toBeVisible()
  await page.getByRole('button', { name: '지역·도서관 변경' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: '지역 선택', exact: true }).click()
  await dialog.getByRole('button', { name: '경기도', exact: true }).click()
  await dialog.getByRole('button', { name: '이천시', exact: true }).click()
  await dialog.getByRole('button', { name: '이천시 전체를 내 동네로 설정' }).click()
  await expect(page.getByText('경기도 이천시', { exact: true })).toBeVisible()
  await page.reload()
  await expect(page.getByText('경기도 이천시', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '설정 해제' }).click()
  await expect(page.getByText('내 동네를 아직 고르지 않았어요')).toBeVisible()
  await page.reload()
  await expect(page.getByText('내 동네를 아직 고르지 않았어요')).toBeVisible()

  const { events } = await (await request.get(`${fixture}/__state`)).json()
  const changes = events.filter((event: { type: string }) => event.type.startsWith('reference_'))
  expect(
    changes.map((event: { type: string; payload: { referenceKind: string } }) => [
      event.type,
      event.payload.referenceKind,
    ])
  ).toEqual([
    ['reference_set', 'library'],
    ['reference_set', 'region'],
    ['reference_clear', 'region'],
  ])
  expect(JSON.stringify(changes)).not.toMatch(/이천|검증 도서관|37\.56|126\.97/)
})

test('a search from another library is temporary and keeps my library', async ({
  page,
  request,
}) => {
  await setOnLibraryPage(page)
  await page.goto('/library/111315')
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).fill(title)
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).press('Enter')
  await page
    .getByRole('link', { name: new RegExp(title) })
    .first()
    .click()
  await expect(pinned(page, `이번 검색 도서관 ${other}`)).toBeVisible()
  await page.reload()
  await expect(pinned(page, `이번 검색 도서관 ${other}`)).toBeVisible()
  await page.getByRole('link', { name: '내 도서관 기준으로 보기' }).click()
  await expect(pinned(page, `내 도서관 ${mine}`)).toBeVisible()
  await page.goto(`/book/${isbn}`)
  await expect(pinned(page, `내 도서관 ${mine}`)).toBeVisible()
  const { holdingRequests } = await (await request.get(`${fixture}/__state`)).json()
  expect(
    holdingRequests.map((query: string) => new URLSearchParams(query).get('libraryId'))
  ).toEqual(['111315', '111315', '111314', '111314'])
})

test('going back to my library does not wait for the server to render the book again', async ({
  page,
}) => {
  await setOnLibraryPage(page)
  await page.goto('/library/111315')
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).fill(title)
  await page.getByRole('searchbox', { name: '이 도서관에서 책 찾기' }).press('Enter')
  await page
    .getByRole('link', { name: new RegExp(title) })
    .first()
    .click()
  await expect(pinned(page, `이번 검색 도서관 ${other}`)).toBeVisible()
  // The first click used to be lost now and then while React rendered this response, so do not depend on it.
  let rendered = 0
  await page.route(
    (url) => url.pathname === `/book/${isbn}` && url.searchParams.has('_rsc'),
    () => {
      rendered += 1
    }
  )
  await page.getByRole('link', { name: '내 도서관 기준으로 보기' }).click()
  await expect(pinned(page, `내 도서관 ${mine}`)).toBeVisible()
  await expect(page).toHaveURL(`/book/${isbn}`)
  expect(rendered).toBe(0)
  await page.goBack()
  await expect(page).toHaveURL(/\/search\?/)
})

test('an unknown answer and an API without libraryId never read as absence', async ({
  page,
  request,
}) => {
  await setOnLibraryPage(page)
  await request.post(`${fixture}/__reset`, { data: { holdingsUnknown: true } })
  await page.goto(`/book/${isbn}`)
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('아직 확인하지 않음')
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('책이 없다는 뜻은 아닙니다')
  await pinned(page, `내 도서관 ${mine}`).getByRole('button', { name: '소장 여부 확인하기' }).click()
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('확인하지 못함')
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('책이 없다는 뜻은 아닙니다')
  await request.post(`${fixture}/__reset`, { data: {} })
  await pinned(page, `내 도서관 ${mine}`).getByRole('button', { name: '다시 확인' }).click()
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('소장 확인')

  await page.goto('/library/111315')
  await page.getByRole('button', { name: '내 도서관으로 설정' }).click()
  await request.post(`${fixture}/__reset`, { data: { legacyHoldings: true } })
  await page.goto(`/book/${isbn}`)
  await expect(pinned(page, `내 도서관 ${other}`)).toContainText('책이 없다는 뜻은 아닙니다')
  await expect(page.getByRole('link', { name: mine, exact: true })).toBeVisible()
})

test('blocked browser storage still renders every page and keeps the choice for the visit', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError')
      },
    })
  })
  await page.goto('/')
  await expect(page.getByText('내 동네를 아직 고르지 않았어요')).toBeVisible()
  await setOnLibraryPage(page)
  await expect(page.getByText(/저장하지 못했습니다/)).toBeVisible()
  await page.goto(`/book/${isbn}`)
  await expect(page.getByText(/아래는 서울특별시 기준 결과입니다/)).toBeVisible()
})

test('my library stays first after the reviewer signs in, and account favourites take over on the library page', async ({
  page,
  request,
}) => {
  await setOnLibraryPage(page)
  await request.post(`${fixture}/__reset`, { data: { reviewLogin: true } })
  await page.goto('/login?next=/me/wishlist')
  await page.getByRole('link', { name: '심사용 로그인 (Reviewer sign-in)' }).click()
  await page.getByLabel('아이디 (Username)').fill('e2e-reviewer')
  await page.getByLabel('비밀번호 (Password)').fill('e2e-only-password')
  await page.getByRole('button', { name: '로그인 (Sign in)' }).click()
  await expect(page.getByText('독자 reviewer의 비공개 책')).toBeVisible()

  await page.goto(`/book/${isbn}`)
  await expect(pinned(page, `내 도서관 ${mine}`)).toContainText('소장 확인')
  await page.goto('/library/111314')
  await expect(page.getByRole('button', { name: /즐겨찾기 도서관/ })).toBeVisible()
  await expect(page.getByRole('button', { name: '내 도서관으로 설정' })).toHaveCount(0)
})
