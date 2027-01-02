// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { logOut } from '@/lib/auth/log-out'
import { NotificationSettingsForm } from './notification-settings-form'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-client', () => ({ authenticatedApiFetch: api, personalApiFetch: api }))
vi.mock('@/lib/auth/client', () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'me' } } }), signOut: async () => {} } }) }))
vi.mock('@/lib/pwa-privacy.mjs', () => ({ clearPwaCaches: async () => {} }))

/** 한 회원의 서버 기록과, 저마다 구독을 하나씩 갖는 브라우저 둘. */
let server: string[]
const browsers: Record<string, string | null> = {}
let made = 0

function switchTo(browser: string) {
  cleanup()
  // 로그아웃은 새 페이지가 열릴 때까지 화면을 숨긴다.
  document.body.style.visibility = ''
  localStorage.clear()
  const subscription = () => {
    const endpoint = browsers[browser]
    return endpoint ? { endpoint, toJSON: () => ({ endpoint }), unsubscribe: async () => { browsers[browser] = null; return true } } : null
  }
  const registration = { pushManager: {
    getSubscription: async () => subscription(),
    subscribe: async () => { browsers[browser] = `https://push.invalid/${browser}-${made += 1}`; return subscription() },
  } }
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { ready: Promise.resolve(registration), getRegistration: async () => registration } })
}
/** 설정 화면을 새로 열고 서버의 답까지 기다린 뒤 단추를 돌려준다. */
async function openSettings(browser: string) {
  switchTo(browser)
  api.mockClear()
  render(<NotificationSettingsForm emailOnAvailable hasLibrary email={null} emailStatus="active" digestFrequency="daily" softBounceCount={0} lastBounceReason={null} />)
  await new Promise((resolve) => setTimeout(resolve, 20))
  return screen.getByRole('button', { name: /^푸시 (켜짐|꺼짐)$/ })
}
async function press(browser: string, before: string, after: string) {
  const button = await openSettings(browser)
  expect(button.textContent).toBe(before)
  fireEvent.click(button)
  await waitFor(() => expect(button.textContent).toBe(after))
}

beforeEach(() => {
  server = []
  Object.assign(browsers, { pc: null, phone: null })
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AAAA')
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('Notification', { requestPermission: async () => 'granted' })
  vi.stubGlobal('PushManager', class {})
  api.mockReset().mockImplementation(async (path: string, init?: RequestInit) => {
    const endpoint = init?.body ? JSON.parse(String(init.body)).endpoint : undefined
    if (path.endsWith('/status')) return Response.json({ data: { enabled: server.length > 0, subscriptions: server.map((value) => ({ endpoint: value })) } })
    // 진짜 API처럼 주소가 없으면 모두 지운다.
    if (path.endsWith('/delete')) server = endpoint ? server.filter((value) => value !== endpoint) : []
    else server = [...new Set([...server, endpoint])]
    return Response.json({ data: {} })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

it('each browser turns only its own push on and off', async () => {
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  await press('phone', '푸시 꺼짐', '푸시 켜짐')
  expect(server).toEqual([browsers.pc, browsers.phone])
  await press('pc', '푸시 켜짐', '푸시 꺼짐')
  expect(server).toEqual([browsers.phone])
  expect((await openSettings('pc')).textContent).toBe('푸시 꺼짐')
  expect((await openSettings('phone')).textContent).toBe('푸시 켜짐')
})

it('a browser that logged out can turn push on again after signing in, and the other one never notices', async () => {
  await press('phone', '푸시 꺼짐', '푸시 켜짐')
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  const phone = browsers.phone
  vi.stubGlobal('location', { replace: vi.fn() })
  await logOut()
  expect(browsers).toMatchObject({ pc: null, phone })
  expect(server).toEqual([phone])
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  expect(server).toEqual([phone, browsers.pc])
})

it('a browser that lost its subscription shows off, and turning it on again leaves the other browser alone', async () => {
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  await press('phone', '푸시 꺼짐', '푸시 켜짐')
  browsers.pc = null
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  expect(server).toContain(browsers.phone)
  expect(server).toContain(browsers.pc)
})

it('a subscription the server no longer has shows off and can be registered again', async () => {
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  server = []
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  expect(server).toEqual([browsers.pc])
})

it('a subscription that disappears while the page is open is turned off without touching other browsers', async () => {
  await press('phone', '푸시 꺼짐', '푸시 켜짐')
  await press('pc', '푸시 꺼짐', '푸시 켜짐')
  const button = await openSettings('pc')
  browsers.pc = null
  fireEvent.click(button)
  await waitFor(() => expect(button.textContent).toBe('푸시 꺼짐'))
  expect(server).toContain(browsers.phone)
})
