// usage: node shoot.mjs <outDir> <label>   (needs web on 127.0.0.1:3100 + mock api on 4101)
import { createRequire } from 'node:module'
const require = createRequire(process.env.PW_FROM)
const { chromium } = require('@playwright/test')
const [out, label] = process.argv.slice(2)
const pages = [['home', '/'], ['libraries', '/libraries'], ['book', '/book/9791161571195'], ['search', '/search?q=%ED%95%9C%EA%B0%95']]
const widths = [['pc', { width: 1440, height: 900 }, false], ['mobile', { width: 390, height: 844 }, true]]
const browser = await chromium.launch()
for (const [wname, viewport, isMobile] of widths) {
  const ctx = await browser.newContext({ viewport, isMobile, hasTouch: isMobile, deviceScaleFactor: isMobile ? 2 : 1, serviceWorkers: 'block', locale: 'ko-KR' })
  // Only local hosts; everything else (fonts CDN, maps, ads, analytics) is blocked so captures stay offline.
  await ctx.route('**/*', (r) => { const u = new URL(r.request().url()); return ['127.0.0.1', 'localhost'].includes(u.hostname) ? r.continue() : r.abort() })
  const page = await ctx.newPage()
  for (const [name, path] of pages) {
    await page.goto('http://127.0.0.1:3100' + path, { waitUntil: 'networkidle' }).catch(() => {})
    await page.waitForTimeout(1500)
    await page.screenshot({ path: `${out}/${name}-${wname}-${label}.png`, fullPage: true })
    console.log('shot', name, wname)
  }
  await ctx.close()
}
await browser.close()
