// 사용법: node capture.mjs <before|after>  (next dev 3101, fixture-api 4102가 떠 있어야 한다)
// 390px 모바일 첫 화면과 전체 페이지를 찍는다.
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(path.resolve('apps/web/package.json'))
const { chromium } = require('@playwright/test')
const label = process.argv[2]
if (!['before', 'after'].includes(label)) throw new Error('label must be before|after')
const outDir = path.dirname(fileURLToPath(import.meta.url))
const cases = [
  { name: 'empty', id: 141029 },
  { name: 'list', id: 124003 },
]

const browser = await chromium.launch()
const page = await browser.newPage({
  viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
  serviceWorkers: 'block', locale: 'ko-KR',
})
for (const c of cases) {
  await page.goto(`http://127.0.0.1:3101/library/${c.id}`, { waitUntil: 'networkidle' })
  // 설치 안내·쿠키 등 떠다니는 요소가 첫 화면을 가리지 않게 잠시 기다린다.
  await page.waitForTimeout(800)
  // 로컬 dev 서버 표시(Next dev indicator)는 운영 화면에 없으므로 숨긴다.
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' })
  const title = await page.title()
  const description = await page.locator('meta[name="description"]').getAttribute('content')
  console.log(JSON.stringify({ label, case: c.name, title, description }))
  await page.screenshot({ path: path.join(outDir, `${label}-${c.name}-first-screen.png`) })
  await page.screenshot({ path: path.join(outDir, `${label}-${c.name}-full.png`), fullPage: true })
}
await browser.close()
