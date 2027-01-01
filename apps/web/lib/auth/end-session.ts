import { revokeSession } from './api'

/**
 * 이 브라우저에서 끝냈지만 서버에 아직 닿지 않은 세션. 화면에서는 바로 로그아웃하고,
 * 다음에 세션을 읽을 때(/auth-api/session) 다시 끝낸다. 남겨 두면 기기 알림도 계속 간다.
 */
export const ENDING_COOKIE = 'nb_out'
const TOKEN = /^[A-Za-z0-9_-]{43}$/
const MAX_TOKENS = 3
/** 세션이 쓰이지 않고 남을 수 있는 가장 긴 시간. 그 뒤에는 서버에서 스스로 끝난다. */
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60

interface CookieReader {
  get(name: string): { value: string } | undefined
}
interface CookieWriter {
  set(name: string, value: string, options: { httpOnly: boolean; sameSite: 'lax'; path: string; secure: boolean; maxAge: number }): unknown
}

const waiting = (store: CookieReader) => (store.get(ENDING_COOKIE)?.value ?? '').split('.').filter((token) => TOKEN.test(token))

/** `token`과 전에 끝내지 못한 세션을 끝낸다. 이 브라우저의 쿠키에 있던 세션만 받으므로 다른 기기의 로그인은 그대로다. */
export async function endSessions(store: CookieReader, response: CookieWriter, token: string | undefined, options: { secure: boolean; timeoutMs: number }) {
  const before = waiting(store)
  const tokens = [...new Set([...before, ...(token && TOKEN.test(token) ? [token] : [])])].slice(-MAX_TOKENS)
  if (!tokens.length) return
  const ended = await Promise.all(tokens.map((value) => revokeSession(value, options.timeoutMs)))
  const left = tokens.filter((_, i) => !ended[i])
  if (left.length || before.length)
    response.set(ENDING_COOKIE, left.join('.'), {
      httpOnly: true, sameSite: 'lax', path: '/', secure: options.secure, maxAge: left.length ? MAX_AGE_SECONDS : 0,
    })
}
