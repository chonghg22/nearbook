// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NotificationSettingsForm } from './notification-settings-form'

const api = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api-client', () => ({ authenticatedApiFetch: api, personalApiFetch: api }))

const show = (email: string | null) => render(
  <NotificationSettingsForm emailOnAvailable email={email} emailStatus="active" digestFrequency="daily" softBounceCount={0} lastBounceReason={null} />
)
const MAIL = '위시한 책이 내 기본 도서관에서 대출 가능해지면 매일 새벽 한 번, 묶음 메일로 알려드립니다.'
const NO_MAIL = '위시한 책이 내 기본 도서관에서 대출 가능해지면 새벽에 알려드립니다. 하루에 정해진 권수만 차례로 확인해 늦거나 오지 않을 수 있습니다.'
const NO_ADDRESS = '이메일 주소가 없어 메일은 보내지 않습니다. 아래에서 푸시 알림을 켜 주세요.'

afterEach(() => {
  cleanup()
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
  const subscription = { toJSON: () => ({ endpoint: 'https://push.invalid/1' }) }
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true, value: { ready: Promise.resolve({ pushManager: { getSubscription: async () => subscription } }) },
  })
  api.mockImplementation(async () => Response.json({ data: { enabled: false } }))
  show('reader@example.com')
  expect(screen.getByText(/^새벽 확인 뒤 이 브라우저로 알려드립니다\./)).toBeTruthy()
  expect(screen.getByText('중복 방지: 같은 책·도서관 조합은 매일 받으면 7일, 매주 받으면 14일 안에는 다시 보내지 않습니다.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '푸시 꺼짐' }))
  expect(await screen.findByText('푸시 알림을 켰습니다.')).toBeTruthy()
})
