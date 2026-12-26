import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

// 오너 결정(2026-12-26): 웹과 앱에 광고를 넣지 않는다. 다시 넣으려면 처리방침·약관·Play 광고 신고를 함께 바꾼다.
const root = fileURLToPath(new URL('..', import.meta.url))
const SKIPPED = /(^|\/)(node_modules|\.next|test-results|playwright-report|e2e)(\/|$)|\.test\.[a-z]+$|\.(png|ico|jpe?g|webp|woff2?|tsbuildinfo)$/
const AD_MARKERS = /adsense|adsbygoogle|googlesyndication|doubleclick\.net|googleadservices|adservice\.google|ca-pub/i

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (SKIPPED.test(relative(root, path))) return []
    return entry.isDirectory() ? sources(path) : [path]
  })
}

it('ships no advertising code, settings or copy', () => {
  const files = sources(root)
  expect(files.length).toBeGreaterThan(100)
  expect(files.filter((file) => AD_MARKERS.test(readFileSync(file, 'utf8'))).map((file) => relative(root, file))).toEqual([])
  expect(existsSync(join(root, 'public/ads.txt'))).toBe(false)
})
