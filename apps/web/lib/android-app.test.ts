// @vitest-environment jsdom
import { createElement as h } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/.well-known/assetlinks.json/route'
import { InstallPrompt } from '@/components/pwa/install-prompt'
import { PwaRouteTracker } from '@/components/pwa/pwa-route-tracker'
import { config } from '@/middleware'
import { ANDROID_CERT_SHA256_FINGERPRINTS, buildAssetLinks, isAndroidApp } from './android-app'
import { trackEvent } from './analytics'
import { markUsefulAction } from './pwa-install-eligibility'

vi.mock('next/navigation', () => ({ usePathname: () => '/' }))

const fingerprint = Array(32).fill('AB').join(':') // 형식 시험용 값

function referrer(value: string) {
  Object.defineProperty(document, 'referrer', { configurable: true, value })
}
const events = (fetcher: ReturnType<typeof vi.fn>) =>
  fetcher.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)))

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  referrer('')
  window.history.replaceState(null, '', '/')
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  delete window.umami
})

describe('assetlinks.json', () => {
  it('returns 200 application/json built from the configured fingerprints', async () => {
    const response = GET()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(await response.json()).toEqual([
      {
        relation: ['delegate_permission/common.handle_all_urls'],
        target: {
          namespace: 'android_app',
          package_name: 'com.nearbook.app',
          sha256_cert_fingerprints: ANDROID_CERT_SHA256_FINGERPRINTS,
        },
      },
    ])
  })
  it('lists the three Play certificates and the upload certificate', () => {
    expect(ANDROID_CERT_SHA256_FINGERPRINTS).toEqual([
      '33:78:CF:4C:A1:5C:60:D2:13:73:5D:59:9F:4C:A6:28:3D:58:16:77:FD:46:17:3A:68:63:E3:8E:48:29:35:C6',
      '3A:CF:85:67:5C:DB:B2:69:2B:E4:55:19:8F:3D:C7:58:1E:E1:51:B1:8C:23:2F:06:DA:59:E1:1F:03:1B:5B:3E',
      '51:8E:A4:24:CA:70:30:F9:79:B9:84:6B:EC:9F:10:D0:B9:01:B0:D4:24:34:EB:B3:8B:80:3A:62:4D:84:46:B7',
      '0D:4E:73:D9:07:D7:9C:1E:4B:8C:2E:B0:2C:8C:FF:A3:7A:77:2E:D6:5F:9C:36:C6:4F:43:EC:04:95:5F:36:1A',
    ])
    expect(new Set(ANDROID_CERT_SHA256_FINGERPRINTS).size).toBe(4)
  })
  it('publishes no statement for an empty list', () => {
    expect(buildAssetLinks([])).toEqual([])
  })
  it('lists every given certificate for the app package', () => {
    const second = Array(32).fill('09').join(':')
    expect(buildAssetLinks([fingerprint, second])[0]!.target).toEqual({
      namespace: 'android_app',
      package_name: 'com.nearbook.app',
      sha256_cert_fingerprints: [fingerprint, second],
    })
  })
  it.each(['', 'AB:CD', fingerprint.toLowerCase(), fingerprint.replaceAll(':', ''), `SHA256: ${fingerprint}`])(
    'rejects malformed fingerprint %j',
    (value) => expect(() => buildAssetLinks([value])).toThrow(/fingerprint/),
  )
  it('is not handled by the session middleware', () => {
    const matcher = new RegExp(`^${config.matcher[0]}$`)
    expect(matcher.test('/.well-known/assetlinks.json')).toBe(false)
    expect(matcher.test('/me')).toBe(true)
  })
})

describe('inside the Android app', () => {
  it('is detected from the start URL and remembered for the tab only', () => {
    expect(isAndroidApp()).toBe(false)
    window.history.replaceState(null, '', '/?source=android-app')
    expect(isAndroidApp()).toBe(true)
    window.history.replaceState(null, '', '/search')
    expect(isAndroidApp()).toBe(true)
    expect(localStorage.length).toBe(0)
  })
  it('is detected from this app referrer, not a similarly named one', () => {
    referrer('android-app://com.nearbook.app.other/')
    expect(isAndroidApp()).toBe(false)
    referrer('android-app://com.nearbook.app')
    expect(isAndroidApp()).toBe(true)
  })
  it('never shows the install prompt', () => {
    referrer('android-app://com.nearbook.app/')
    markUsefulAction()
    render(h(InstallPrompt))
    act(() => {
      window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }))
    })
    expect(screen.queryByRole('complementary', { name: '홈 화면에 추가' })).toBeNull()
  })
  it('marks own events and reports one app session to Umami', async () => {
    const fetcher = vi.fn(async () => new Response())
    vi.stubGlobal('fetch', fetcher)
    const umami = { track: vi.fn(), identify: vi.fn() }
    window.umami = umami
    window.history.replaceState(null, '', '/?source=android-app')
    render(h(PwaRouteTracker))
    cleanup()
    render(h(PwaRouteTracker))
    await trackEvent('search_submit')
    expect(events(fetcher).every((event) => event.payload.appPlatform === 'android-app')).toBe(true)
    expect(events(fetcher).some((event) => event.type === 'source_visit')).toBe(true)
    expect(umami.identify).toHaveBeenCalledExactlyOnceWith({ platform: 'android-app' })
    expect(umami.track).toHaveBeenCalledExactlyOnceWith('android_app_open')
  })
  it('leaves browser visits unmarked', async () => {
    const fetcher = vi.fn(async () => new Response())
    vi.stubGlobal('fetch', fetcher)
    const umami = { track: vi.fn(), identify: vi.fn() }
    window.umami = umami
    render(h(PwaRouteTracker))
    await trackEvent('search_submit')
    expect(events(fetcher).some((event) => 'appPlatform' in event.payload)).toBe(false)
    expect(umami.identify).not.toHaveBeenCalled()
    expect(umami.track).not.toHaveBeenCalled()
  })
})
