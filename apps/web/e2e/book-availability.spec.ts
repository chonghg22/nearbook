import { test, expect } from '@playwright/test'

const fixture = 'http://127.0.0.1:4101'
const path = '/book/9791161571195'

for (const method of ['get', 'head'] as const) {
  test(`an unacquired book returns 200 with noindex on ${method.toUpperCase()}`, async ({ request }) => {
    await request.post(`${fixture}/__reset`, { data: { bookStatus: 409 } })
    const response = await request[method](path)
    expect(response.status()).toBe(200)
    expect(response.headers()['x-robots-tag']).toBe('noindex')
    expect(response.headers()['cache-control']).toContain('no-store')
    expect(response.headers()['retry-after']).toBeUndefined()
    expect(response.headers()['location']).toBeUndefined()
    const html = await response.text()
    if (method === 'head') {
      expect(html).toBe('')
    } else {
      expect(html).toContain('도서 정보 준비 중')
      expect(html).toContain('<meta name="robots" content="noindex"/>')
      expect(html).toContain('도서 정보 가져오기')
    }
    const state = await (await request.get(`${fixture}/__state`)).json()
    expect(state.bookReads).toBe(1)
    expect(state.acquisitionWrites).toBe(0)
  })

  test(`a genuine upstream error stays retryable on ${method.toUpperCase()}`, async ({ request }) => {
    await request.post(`${fixture}/__reset`, { data: { bookStatus: 503 } })
    const response = await request[method](path)
    expect(response.status()).toBe(503)
    expect(response.headers()['retry-after']).toBe('3600')
    expect(response.headers()['cache-control']).toBe('no-store')
    const html = await response.text()
    if (method === 'head') expect(html).toBe('')
    else expect(html).toContain('도서 정보를 잠시 불러올 수 없습니다')
  })
}

test('non-JavaScript crawlers receive the preparation robots tag in the head', async ({ request }) => {
  await request.post(`${fixture}/__reset`, { data: { bookStatus: 409 } })
  const response = await request.get(path, { headers: { 'User-Agent': 'bingbot' } })
  expect(response.status()).toBe(200)
  expect((await response.text()).split('</head>')[0]).toContain('<meta name="robots" content="noindex"/>')
})

test('acquired books render their own metadata and content', async ({ request }) => {
  await request.post(`${fixture}/__reset`, { data: { bookStatus: 200 } })
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  expect(response.headers()['x-robots-tag']).toBeUndefined()
  const html = await response.text()
  expect(html).toContain('<h1')
  expect(html).toContain('회귀 검증을 위한 책')
  expect(html).toMatch(/<title>[^<]*회귀 검증을 위한 책/)
  const head = await request.head(path)
  expect(head.status()).toBe(200)
  expect(await head.text()).toBe('')
})

test('genuine absence keeps the existing not-found content and noindex policy', async ({ request }) => {
  await request.post(`${fixture}/__reset`, { data: { bookStatus: 404 } })
  const response = await request.get(path)
  // The existing Next.js not-found render can stream a 200 before notFound() resolves.
  expect([200, 404]).toContain(response.status())
  expect(response.headers()['retry-after']).toBeUndefined()
  expect(response.headers()['x-robots-tag']).toBeUndefined()
  const html = await response.text()
  expect(html).toContain('책을 찾을 수 없습니다')
  expect(html).toMatch(/<meta name="robots" content="noindex[^"]*"/)
  expect(html).not.toContain('도서 정보 준비 중')
})
