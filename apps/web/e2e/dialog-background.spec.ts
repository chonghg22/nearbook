import { expect, test } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

test('mobile search covers the page behind it', async ({ page }) => {
  await page.goto('/qna')
  await page.getByRole('button', { name: '검색 열기' }).click()
  const dialog = page.getByRole('dialog', { name: '검색' })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveCSS('background-color', 'rgb(250, 249, 246)')
})

test('mobile menu stays white, including the gap inside the focus ring', async ({ page }) => {
  await page.goto('/qna')
  await page.getByRole('button', { name: /메뉴/ }).first().click()
  const menu = page.getByRole('dialog')
  await expect(menu).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  const close = menu.getByRole('button', { name: '닫기' })
  await close.focus()
  await expect(close).toHaveCSS('box-shadow', /^rgb\(255, 255, 255\) 0px 0px 0px 2px/)
})
