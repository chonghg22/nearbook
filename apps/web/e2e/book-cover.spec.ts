import { expect, test } from '@playwright/test'

// Covers must reach the browser from their provider, never through a copy kept by this server.
test('the image optimizer is closed', async ({ request }) => {
  const response = await request.get('/_next/image?url=%2Ficons%2Ficon-192.png&w=256&q=75')
  expect(response.status()).toBe(404)
})
