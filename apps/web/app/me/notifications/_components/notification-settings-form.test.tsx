// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NotificationSettingsForm } from './notification-settings-form'

const api = vi.hoisted(() => vi.fn())
const ios = vi.hoisted(() => ({ app: false, device: null as null | object }))
vi.mock('@/lib/use-ios-app', () => ({ useIosApp: () => ios.app }))
vi.mock('@/lib/ios-bridge', () => ({ hasIosBridge: () => ios.app, askIosApp: async () => ({}), IosBridgeError: Error }))
vi.mock('@/lib/ios-push', () => ({ getIosDevice: async () => ios.device, syncIosPush: async () => null, turnOffIosPush: vi.fn(), turnOnIosPush: vi.fn() }))
vi.mock('@/lib/auth/client', () => ({ createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) } }) }))
vi.mock('@/lib/api-client', () => ({ authenticatedApiFetch: api, personalApiFetch: api }))

const show = (email: string | null, { on = true, hasLibrary = true } = {}) => render(
  <NotificationSettingsForm emailOnAvailable={on} hasLibrary={hasLibrary} email={email} emailStatus="active" digestFrequency="daily" softBounceCount={0} lastBounceReason={null} />
)
const MAIL = '위시한 책이 내 기본 도서관에서 대출 가능해지면 매일 새벽 한 번, 묶음 메일로 알려드립니다.'
const NO_MAIL = '위시한 책이 내 기본 도서관에서 대출 가능해지면 새벽에 알려드립니다. 하루에 정해진 권수만 차례로 확인해 늦거나 오지 않을 수 있습니다.'
const NO_ADDRESS = '이메일 주소가 없어 메일은 보내지 않습니다. 아래에서 푸시 알림을 켜 주세요.'

const OFF = '맨 위의 알림을 켜야 푸시 알림이 옵니다.'
const NO_LIBRARY = '내 도서관을 먼저 등록해 주세요.'

afterEach(() => {
  cleanup()
  localStorage.clear()
  Object.assign(ios, { app: false, device: null })
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})

it('promises mail only to a reader with an address', () => {
  show('reader@example.com')
  expect(screen.getByText(MAIL)).toBeTruthy()
  expect(screen.getByText('수신 주소: reader@example.com')).toBeTruthy()
  expect(screen.queryByText(NO_ADDRESS)).toBeNull()
})

it.each([null, ''])('tells a reader without an address (%j) what really happens', (email) => {
  show(email)
  expect(screen.getByText(NO_MAIL)).toBeTruthy()
  expect(screen.getByText(NO_ADDRESS)).toBeTruthy()
  expect(screen.queryByText(/묶음 메일|수신 주소/)).toBeNull()
})

it('says the same about web push and repeats to everyone', async () => {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'AAAA')
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('Notification', { requestPermission: async () => 'granted' })
  vi.stubGlobal('PushManager', class {})
  const subscription = { endpoint: 'https://push.invalid/1', toJSON: () => ({ endpoint: 'https://push.invalid/1' }) }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true, value: (() => {
      const registration = { pushManager: { getSubscription: async () => subscription } }
      return { ready: Promise.resolve(registration), getRegistration: async () => registration }
    })(),
  })
  api.mockImplementation(async () => Response.json({ data: { enabled: true, subscriptions: [{ endpoint: 'https://push.invalid/another-device' }] } }))
  show('reader@example.com')
  expect(screen.getByText(/^새벽 확인 뒤 이 브라우저로 알려드립니다\./)).toBeTruthy()
  expect(screen.getByText('중복 방지: 같은 책·도서관 조합은 매일 받으면 7일, 매주 받으면 14일 안에는 다시 보내지 않습니다.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '푸시 꺼짐' }))
  expect(await screen.findByText('푸시 알림을 켰습니다.')).toBeTruthy()
  expect(localStorage.getItem('nearbook-web-push')).toBe('me')
})

it.each(['reader@example.com', null])('says in the web push box why nothing would arrive (%j)', async (email) => {
  show(email)
  expect(screen.queryByText(OFF)).toBeNull()
  expect(screen.queryByText(NO_LIBRARY)).toBeNull()
  api.mockImplementation(async () => Response.json({ data: { emailOnAvailable: false } }))
  fireEvent.click(screen.getByRole('button', { name: '알림 켜짐' }))
  expect(await screen.findByText(OFF)).toBeTruthy()
  cleanup()
  show(email, { hasLibrary: false })
  expect(screen.getByText(NO_LIBRARY)).toBeTruthy()
})

it('points a reader without an address in the iOS app to the app alerts, and only while that box is there', async () => {
  ios.app = true
  show(null, { on: false, hasLibrary: false })
  expect(screen.getByText('이메일 주소가 없어 메일은 보내지 않습니다.')).toBeTruthy()
  for (const text of [OFF, NO_LIBRARY]) expect(screen.queryByText(text)).toBeNull()
  cleanup()
  ios.device = { registered: false, coverage: 'limited' }
  show(null)
  expect(await screen.findByText('이메일 주소가 없어 메일은 보내지 않습니다. 아래에서 앱 알림을 켜 주세요.')).toBeTruthy()
  expect(screen.getByRole('button', { name: '앱 알림 켜기' })).toBeTruthy()
  expect(screen.queryByText(/푸시 알림/)).toBeNull()
})
