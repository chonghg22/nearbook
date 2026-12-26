import { expect, test } from '@playwright/test'

test('serves assetlinks.json directly as JSON without cookies or redirects', async ({ request }) => {
  const response = await request.get('/.well-known/assetlinks.json', { maxRedirects: 0 })
  expect(response.status()).toBe(200)
  expect(response.headers()['content-type']).toContain('application/json')
  expect(response.headers()['set-cookie']).toBeUndefined()
  const [statement, ...rest] = await response.json()
  expect(rest).toEqual([])
  expect(statement.target.package_name).toBe('com.nearbook.app')
  expect(statement.target.sha256_cert_fingerprints).toHaveLength(4)
  for (const value of statement.target.sha256_cert_fingerprints) expect(value).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
})

test.describe('offline inside the app', () => {
  test.use({ serviceWorkers: 'allow' })
  for (const cached of [true, false]) {
    test(`offline navigation is a 200 guidance screen (${cached ? 'precached' : 'cache cleared'})`, async ({ page, context }) => {
      await page.goto('/?source=android-app')
      await page.evaluate(async () => {
        await navigator.serviceWorker.register('/sw.js')
        await navigator.serviceWorker.ready
      })
      await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
      if (!cached) await page.evaluate(async () => { for (const key of await caches.keys()) await caches.delete(key) })
      await context.setOffline(true)
      const response = await page.goto('/search')
      expect(response?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: '인터넷 연결이 끊겼어요' })).toBeVisible()
      await context.setOffline(false)
    })
  }
})
