// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { act, cleanup, render, screen } from '@testing-library/react'
import { renderToString } from 'react-dom/server'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { POST } from '@/app/api/analytics/event/route'
import { HeroSection } from '@/app/_components/hero-section'
import { IOS_APP_MODE_SCRIPT } from '@/components/layout/ios-app-mode'
import { SavedPlaceText } from '@/components/layout/saved-place-text'
import { umamiLoader } from '@/components/layout/umami-script'
import { LocationBar } from '@/components/location-bar'
import { InstallPrompt } from '@/components/pwa/install-prompt'
import { PwaRouteTracker } from '@/components/pwa/pwa-route-tracker'
import { trackEvent } from './analytics'
import { isIosAppUserAgent } from './ios-app'
import { markUsefulAction } from './pwa-install-eligibility'
import { LocationProvider } from './use-location-context'

vi.mock('next/navigation', () => ({ usePathname: () => '/', useRouter: () => ({ push: vi.fn() }) }))

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'
const APP = `${IPHONE} NearBookiOS/1.0.0`
const ANDROID = 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36'

const setAgent = (value: string) => vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(value)
const runHeadScript = () => new Function(IOS_APP_MODE_SCRIPT)()
let fetcher: ReturnType<typeof vi.fn>

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  fetcher = vi.fn(async () => Response.json({ ok: true }))
  vi.stubGlobal('fetch', fetcher)
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false }) })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  delete document.documentElement.dataset.app
})

it('recognises only the iOS app', () => {
  expect(isIosAppUserAgent(APP)).toBe(true)
  for (const other of [IPHONE, ANDROID, '', null, undefined, 'FakeNearBookiOS/1']) expect(isIosAppUserAgent(other)).toBe(false)
})

it('marks the page only in the app, and the styles hide the site frame there', () => {
  for (const [agent, mark] of [[IPHONE, undefined], [ANDROID, undefined], [APP, 'ios']] as const) {
    setAgent(agent)
    runHeadScript()
    expect(document.documentElement.dataset.app).toBe(mark)
  }
  expect(readFileSync('app/globals.css', 'utf8')).toContain("html[data-app='ios'] body > :is(header, footer) { display: none; }")
})

it('adds the Umami script everywhere but in the app, with the same address and site id', () => {
  const source = 'https://stats.example/script.js?a=</script>'
  const added = () => [...document.head.querySelectorAll<HTMLScriptElement>('script[data-website-id]')]
  const load = umamiLoader(source, 'site-1')
  expect(load).not.toContain('</script>')
  setAgent(APP)
  new Function(load)()
  expect(added()).toEqual([])
  for (const agent of [IPHONE, ANDROID]) {
    setAgent(agent)
    new Function(load)()
    const [script, ...more] = added()
    expect(more).toEqual([])
    expect([script!.getAttribute('src'), script!.dataset.websiteId]).toEqual([source, 'site-1'])
    script!.remove()
  }
})

it('sends no analytics from the app and creates no identifier', async () => {
  setAgent(APP)
  render(<PwaRouteTracker />)
  await trackEvent('search', { q: '한강' })
  expect(fetcher).not.toHaveBeenCalled()
  expect(localStorage.getItem('nearbook-anonymous-id')).toBeNull()

  const request = (agent: string) =>
    new NextRequest('http://localhost/api/analytics/event', { method: 'POST', body: '{"type":"x"}', headers: { 'user-agent': agent } })
  expect((await POST(request(APP))).status).toBe(202)
  expect(fetcher).not.toHaveBeenCalled()
  await POST(request(ANDROID))
  expect(fetcher).toHaveBeenCalledOnce()
})

it('still sends analytics from Safari on an iPhone', async () => {
  setAgent(IPHONE)
  await trackEvent('search', {})
  expect(fetcher).toHaveBeenCalled()
})

it('never shows the install guide in the app', () => {
  vi.useFakeTimers()
  for (const [agent, shown] of [[IPHONE, true], [APP, false]] as const) {
    sessionStorage.clear()
    setAgent(agent)
    render(<InstallPrompt />)
    act(() => markUsefulAction())
    act(() => vi.advanceTimersByTime(31_000))
    expect(screen.queryByLabelText('홈 화면에 추가') !== null).toBe(shown)
    cleanup()
  }
})

it('says where choices are kept: the app in the app, the browser elsewhere and in the shared HTML', async () => {
  const note = <SavedPlaceText>이때는 지금 쓰는 브라우저에만 저장됩니다.</SavedPlaceText>
  for (const [agent, place] of [[IPHONE, '이 브라우저에'], [APP, '이 앱에']] as const) {
    setAgent(agent)
    render(<LocationProvider><LocationBar /></LocationProvider>)
    expect(await screen.findByText(new RegExp(`${place} 저장됩니다`))).toBeTruthy()
    cleanup()
  }
  expect(renderToString(note)).toContain('브라우저에만')
  render(note)
  expect(screen.getByText('이때는 지금 쓰는 앱에만 저장됩니다.')).toBeTruthy()
})

it('breaks the home title only between words', () => {
  setAgent(IPHONE)
  render(<LocationProvider><HeroSection monthlyKeywords={[]} /></LocationProvider>)
  expect(screen.getByRole('heading', { level: 1 }).className).toContain('break-keep')
})
