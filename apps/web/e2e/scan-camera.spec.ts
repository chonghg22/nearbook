import { test, expect, type Page } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const isbn = '9791161571195'

/** One still frame showing the ISBN as an EAN-13 barcode, so the real decoder has something to read. */
function barcodeVideo(value: string) {
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']
  const right = (d: number) => [...L[d]!].map((bit) => (bit === '1' ? '0' : '1')).join('')
  const digits = [...value].map(Number)
  const left = digits.slice(1, 7).map((d, i) =>
    PARITY[digits[0]!]![i] === 'L' ? L[d]! : [...right(d)].reverse().join(''))
  const bars = `101${left.join('')}01010${digits.slice(7).map(right).join('')}101`
  const [width, height, unit] = [640, 480, 4]
  const row = Buffer.alloc(width, 235)
  const start = (width - bars.length * unit) / 2
  ;[...bars].forEach((bit, i) => { if (bit === '1') row.fill(16, start + i * unit, start + (i + 1) * unit) })
  return Buffer.concat([
    Buffer.from(`YUV4MPEG2 W${width} H${height} F10:1 Ip A1:1 C420jpeg\nFRAME\n`),
    ...Array<Buffer>(height).fill(row),
    Buffer.alloc((width * height) / 2, 128),
  ])
}
const video = path.join(tmpdir(), `nearbook-e2e-barcode-${process.pid}.y4m`)
writeFileSync(video, barcodeVideo(isbn))

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
      `--use-file-for-fake-video-capture=${video}`,
    ],
  },
})

declare global {
  interface Window { cameraTracks: MediaStreamTrack[]; cameraRequests: number; allowCamera: () => void }
}
/** Real browser camera tracks; only the moment permission is granted is controlled. */
async function openScan(page: Page, { prompt = false, detector = 'none' as 'none' | 'silent' | 'broken' } = {}) {
  await page.addInitScript(({ prompt, detector }) => {
    window.cameraTracks = []
    window.cameraRequests = 0
    const allowed = prompt ? new Promise<void>((resolve) => { window.allowCamera = resolve }) : Promise.resolve()
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      window.cameraRequests++
      await allowed
      const stream = await open(constraints)
      window.cameraTracks.push(...stream.getTracks())
      return stream
    }
    Object.defineProperty(window, 'BarcodeDetector', { value: class {
      static async getSupportedFormats() { return detector === 'none' ? [] : ['ean_13'] }
      async detect() {
        if (detector === 'broken') throw new Error('인식 실패')
        return []
      }
    } })
  }, { prompt, detector })
  await page.goto('/scan', { waitUntil: 'domcontentloaded' })
}
const tracks = (page: Page) => page.evaluate(() => window.cameraTracks.map((track) => track.readyState))

test.beforeEach(async ({ context }) => {
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.hostname === '127.0.0.1' && ['3100', '4101'].includes(url.port)) await route.continue()
    else await route.abort('blockedbyclient')
  })
})

test('a barcode read from the camera opens the book, stops the camera and can be scanned again', async ({ page }) => {
  await openScan(page)
  await expect(page).toHaveURL(new RegExp(`/book/${isbn}\\?source=scan`))
  expect(await tracks(page)).toEqual(['ended'])
  await page.evaluate(() => history.back())
  await expect.poll(() => tracks(page)).toEqual(['ended', 'ended'])
  await expect(page).toHaveURL(new RegExp(`/book/${isbn}\\?source=scan`))
})

test('closing the scanner turns a running camera off', async ({ page }) => {
  await openScan(page, { detector: 'silent' })
  await expect.poll(() => tracks(page)).toEqual(['live'])
  await expect(page.getByText('책 뒷면 ISBN 바코드를 비춰주세요')).toBeVisible()
  await page.getByRole('link', { name: '닫기' }).click()
  await expect(page).toHaveURL(/\/search/)
  expect(await tracks(page)).toEqual(['ended'])
})

for (const detector of ['none', 'silent'] as const) {
  test(`allowing the camera after leaving does not keep it on (${detector === 'none' ? 'ZXing' : 'native'})`, async ({ page }) => {
    await openScan(page, { prompt: true, detector })
    await expect.poll(() => page.evaluate(() => window.cameraRequests)).toBe(1)
    await page.getByRole('link', { name: '닫기' }).click()
    await expect(page).toHaveURL(/\/search/)
    await page.evaluate(() => window.allowCamera())
    await expect.poll(() => tracks(page), { timeout: 2000 }).toEqual(['ended'])
  })
}

test('a barcode reading error turns the camera off', async ({ page }) => {
  await openScan(page, { detector: 'broken' })
  await expect(page.getByRole('heading', { name: '스캔 불가' })).toBeVisible()
  await expect(page.getByText('인식 실패')).toBeVisible()
  expect(await tracks(page)).toEqual(['ended'])
})
