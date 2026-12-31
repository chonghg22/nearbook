import { test, expect, type APIRequestContext } from '@playwright/test'

const fixture = 'http://127.0.0.1:4101'
const title = '회귀 검증을 위한 책'
const link = (q: string) => `/search?q=${encodeURIComponent(q)}`
type Search = { q: string; searchType: string; page: string; direct: boolean }
const searches = async (request: APIRequestContext): Promise<Search[]> =>
  (await (await request.get(`${fixture}/__state`)).json()).searches ?? []
const marks = async (request: APIRequestContext) => (await searches(request)).map(({ q, direct }) => [q, direct])

test.beforeEach(async ({ request, context }) => {
  await request.post(`${fixture}/__reset`, { data: {} })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})

test('a search box marks its request through the proxy, never the address, and keeps it on reload and back', async ({ page, request }) => {
  await page.goto('/')
  const input = page.getByRole('search', { name: '홈 도서 검색' }).getByRole('combobox')
  await input.fill(title)
  await input.press('Enter')
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  expect(new URL(page.url()).search).toBe(`?${new URLSearchParams({ q: title })}`.replaceAll('+', '%20'))
  expect(await marks(request)).toEqual([[title, true]])
  await page.reload()
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  // One marked request only: no unmarked one goes first while the page starts.
  expect(await marks(request)).toEqual([[title, true], [title, true]])
  await page.getByRole('link', { name: new RegExp(title) }).first().click()
  await expect(page).toHaveURL(/\/book\/\d+/)
  await page.goBack()
  await expect(page).toHaveURL(/\/search\?q=/)
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  expect((await searches(request)).every((search) => search.direct)).toBe(true)
})

test('an author link, a shared address and its pages stay unmarked', async ({ page, request, context }) => {
  await request.post(`${fixture}/__reset`, { data: { searchTotal: 30 } })
  await page.goto('/book/9791161571195')
  await page.getByRole('link', { name: '검증 저자' }).first().click()
  await expect(page.getByText('검색결과 30건')).toBeVisible()
  await page.getByRole('button', { name: '2 페이지' }).click()
  await expect.poll(async () => (await searches(request)).at(-1)?.page).toBe('2')
  expect((await searches(request)).map((search) => search.direct)).not.toContain(true)

  // The address of a direct search says nothing to whoever opens it.
  await page.goto('/search')
  await page.getByRole('textbox', { name: '검색어', exact: true }).fill('공유할 검색')
  await page.getByRole('textbox', { name: '검색어', exact: true }).press('Enter')
  await expect(page.getByText('검색결과 30건')).toBeVisible()
  expect((await searches(request)).at(-1)).toMatchObject({ q: '공유할 검색', direct: true })
  const shared = page.url()
  const other = await (await context.browser()!.newContext()).newPage()
  await other.goto(shared)
  await expect(other.getByText('검색결과 30건')).toBeVisible()
  expect((await searches(request)).at(-1)).toMatchObject({ q: '공유할 검색', direct: false })
  await other.context().close()
})

test('a link with nothing indexed keeps the existing notice, and retry or the search button asks directly', async ({ page, request }) => {
  await request.post(`${fixture}/__reset`, { data: { searchUnindexed: true } })
  await page.goto(link('색인에 없는 책'))
  await expect(page.getByText('검색 정보를 불러오지 못했습니다. 검색 결과가 없다는 뜻은 아닙니다. 잠시 후 다시 시도해 주세요.')).toBeVisible()
  await page.screenshot({ path: `test-results/search-link-unindexed-${test.info().project.name}.png`, fullPage: true })
  await page.getByRole('button', { name: '다시 시도' }).click()
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  expect(await marks(request)).toEqual([['색인에 없는 책', false], ['색인에 없는 책', true]])

  // The same words entered again: the address does not change, the request must.
  await page.goto(link('색인에 없는 다른 책'))
  await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible()
  await page.getByRole('main').getByRole('button', { name: '검색', exact: true }).last().click()
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  expect((await marks(request)).slice(2)).toEqual([['색인에 없는 다른 책', false], ['색인에 없는 다른 책', true]])
})

test('the guide form, a plain page load, is a direct search too', async ({ page, request }) => {
  await page.goto('/guides/national-library-search')
  await page.getByLabel('책 제목 또는 ISBN').fill(title)
  await page.getByLabel('책 제목 또는 ISBN').press('Enter')
  await expect(page.getByText('검색결과 1건')).toBeVisible()
  expect(await marks(request)).toEqual([[title, true]])
})
