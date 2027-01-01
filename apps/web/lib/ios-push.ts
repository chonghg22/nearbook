import { personalApiFetch } from './api-client'
import { createClient } from './auth/client'
import { askIosApp, hasIosBridge, type PushState } from './ios-bridge'

/** 이 기기에서 앱 알림을 켠 계정. 다른 계정으로 로그인하면 그 계정이 직접 켜야 한다. */
const OPT_IN_KEY = 'nearbook-ios-push'

export type PushCoverage = 'full' | 'limited' | 'shared' | 'no-library'
export interface IosDevice {
  registered: boolean
  coverage: PushCoverage
}

const userId = async () => (await createClient().auth.getUser()).data.user?.id ?? null

function readOptIn() {
  try { return window.localStorage.getItem(OPT_IN_KEY) } catch { return null }
}
function writeOptIn(value: string | null) {
  try {
    if (value) window.localStorage.setItem(OPT_IN_KEY, value)
    else window.localStorage.removeItem(OPT_IN_KEY)
  } catch { /* 저장하지 못하면 다음 로그인 뒤 다시 켜면 된다. */ }
}
export const forgetIosPush = () => writeOptIn(null)

async function register(state: PushState) {
  if (state.permission !== 'granted' || !state.token || !state.environment) return false
  const response = await personalApiFetch('/me/ios-device', {
    method: 'PUT',
    body: JSON.stringify({ token: state.token, environment: state.environment }),
  })
  return response.ok
}

/** null이면 서버에 APNs 설정이 없거나 답이 없다. 이때는 앱 알림 칸을 보이지 않는다. */
export async function getIosDevice(): Promise<IosDevice | null> {
  const response = await personalApiFetch('/me/ios-device').catch(() => null)
  return response?.ok ? ((await response.json()) as IosDevice) : null
}

export async function turnOnIosPush(): Promise<'on' | 'denied' | 'failed'> {
  const state = await askIosApp('push-enable')
  if (state.permission === 'denied') return 'denied'
  if (!(await register(state))) return 'failed'
  writeOptIn(await userId())
  return 'on'
}

export async function turnOffIosPush(): Promise<boolean> {
  const response = await personalApiFetch('/me/ios-device', { method: 'DELETE' })
  if (response.ok) writeOptIn(null)
  return response.ok
}

/** 새로 로그인했거나 Apple이 토큰을 바꿨을 때 다시 등록한다. 권한 창은 띄우지 않는다. */
export async function syncIosPush(signedInUser: string): Promise<void> {
  if (!hasIosBridge() || readOptIn() !== signedInUser) return
  try {
    await register(await askIosApp('push-status'))
  } catch { /* 다음에 앱을 열 때 다시 맞춘다. */ }
}
