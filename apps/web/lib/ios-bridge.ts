import { isIosApp } from './ios-app'

// 앱과 맞춘 약속: docs/ios-app-api.md 2절
export interface AppleCredential {
  identityToken: string
  authorizationCode: string
  fullName?: string
}
export interface PushState {
  permission: 'granted' | 'denied' | 'undetermined'
  token?: string
  environment?: 'production' | 'sandbox'
}
interface Replies {
  'apple-sign-in': AppleCredential
  'push-status': PushState
  'push-enable': PushState
  'open-settings': unknown
}
export type IosBridgeFailure = 'canceled' | 'unavailable' | 'failed'

export class IosBridgeError extends Error {
  constructor(readonly reason: IosBridgeFailure) {
    super(reason)
  }
}

type Handler = { postMessage: (message: object) => Promise<unknown> }
function handler(): Handler | undefined {
  if (!isIosApp()) return undefined
  return (window as { webkit?: { messageHandlers?: { nearbook?: Handler } } }).webkit?.messageHandlers?.nearbook
}

/** 다리가 없는 앱 버전에서는 단추를 보이지 않는다. */
export const hasIosBridge = () => handler() !== undefined

export async function askIosApp<T extends keyof Replies>(type: T, data: object = {}): Promise<Replies[T]> {
  const target = handler()
  if (!target) throw new IosBridgeError('unavailable')
  try {
    return (await target.postMessage({ type, ...data })) as Replies[T]
  } catch (error) {
    // WebKit은 앱이 준 오류 문자열을 그대로 또는 Error로 감싸 준다.
    const text = error instanceof Error ? error.message : String(error)
    throw new IosBridgeError(text === 'canceled' || text === 'unavailable' ? text : 'failed')
  }
}
