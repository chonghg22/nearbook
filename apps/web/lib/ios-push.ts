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
  lastSync = null
  return 'on'
}

export async function turnOffIosPush(): Promise<boolean> {
  const before = readOptIn()
  // 맞추는 중이던 등록이 해제 뒤에 도착하지 않게 먼저 끄고 기다린다.
  writeOptIn(null)
  await lastSync?.done
  lastSync = null
  const response = await personalApiFetch('/me/ios-device', { method: 'DELETE' }).catch(() => null)
  if (!response?.ok) writeOptIn(before)
  return response?.ok ?? false
}

let lastSync: { key: string; done: Promise<void> } | null = null

/**
 * 서버의 등록을 이 기기의 지금 상태에 맞춘다. 권한 창은 띄우지 않는다.
 * - 이 계정이 여기서 켰고 권한이 있으면 지금 토큰으로 등록한다.
 * - 이 계정이 켰지만 기기 설정에서 권한을 껐으면 해제한다. 켠 기록은 남아, 다시 허용하면 이어진다.
 * - 이 계정이 켜지 않았으면 이 기기에 남은 다른 계정의 등록을 지운다.
 */
export async function syncIosPush(signedInUser: string): Promise<PushState | null> {
  if (!hasIosBridge()) return null
  const state = await askIosApp('push-status').catch(() => null)
  if (!state) return null
  const optedIn = readOptIn() === signedInUser
  const key = [signedInUser, optedIn, state.permission, state.token].join(':')
  if (lastSync?.key !== key) {
    const sync = { key, done: apply(state, optedIn).then((ok) => { if (!ok && lastSync === sync) lastSync = null }) }
    lastSync = sync
  }
  await lastSync?.done
  return state
}

async function apply(state: PushState, optedIn: boolean): Promise<boolean> {
  try {
    if (state.permission === 'granted') {
      if (!state.token) return false
      if (optedIn) return await register(state)
      return (await personalApiFetch('/me/ios-device/release', { method: 'POST', body: JSON.stringify({ token: state.token }) })).ok
    }
    return !optedIn || (await personalApiFetch('/me/ios-device', { method: 'DELETE' })).ok
  } catch {
    return false // 다음에 화면이 보일 때 다시 맞춘다.
  }
}
