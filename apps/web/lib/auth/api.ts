// Server/Edge-only calls from the web tier to the Nearbook API auth endpoints.
import { isProductionApiEnvironment, resolveServerApiBaseUrl } from '../api-base-url.mjs'
import { parseIssuedSession, type IssuedSession } from './session-cookies'

const TIMEOUT_MS = 8_000
const DELETE_TIMEOUT_MS = 15_000
/** The login page waits for this answer; without it the page simply has no such login. */
const LOGIN_STATUS_TIMEOUT_MS = 1_500
/** The API asks Apple for its keys and for the token, five seconds each at most. */
const APPLE_TIMEOUT_MS = 15_000

function apiBase() {
  return resolveServerApiBaseUrl({
    internalUrl: process.env.INTERNAL_API_URL,
    publicUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
    production: isProductionApiEnvironment({ vercelEnv: process.env.VERCEL_ENV, appEnv: process.env.APP_ENV }),
  })
}

export type AuthApiResult =
  | { status: 'ok'; session: IssuedSession }
  | { status: 'rejected'; httpStatus?: number } // definitive 4xx: the credential is unusable
  | { status: 'unavailable'; httpStatus?: number } // network/5xx/misconfiguration: keep existing cookies

async function post(
  path: string,
  body: unknown,
  userAgent?: string | null,
  clientIp?: string | null,
  timeoutMs = TIMEOUT_MS
): Promise<AuthApiResult> {
  let response: Response
  try {
    response = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(userAgent ? { 'User-Agent': userAgent.slice(0, 256) } : {}),
        ...(clientIp ? { 'CF-Connecting-IP': clientIp } : {}),
      },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    return { status: 'unavailable' }
  }
  const httpStatus = response.status
  if (httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429) return { status: 'rejected', httpStatus }
  if (!response.ok) return { status: 'unavailable', httpStatus }
  try {
    const session = parseIssuedSession(await response.json())
    return session ? { status: 'ok', session } : { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

export function openKakaoSession(code: string, redirectUri: string, userAgent?: string | null) {
  return post('/auth/kakao/session', { code, redirectUri }, userAgent)
}

export function openAppleSession(
  credential: { identityToken: string; authorizationCode: string; nonce: string; fullName?: string },
  userAgent?: string | null
) {
  return post('/auth/apple/session', credential, userAgent, null, APPLE_TIMEOUT_MS)
}

/** Whether the API has the app reviewer login switched on. Any doubt counts as off. */
export const reviewLoginEnabled = () => loginEnabled('/auth/review')
/** Same for Sign in with Apple. */
export const appleLoginEnabled = () => loginEnabled('/auth/apple')

async function loginEnabled(path: string): Promise<boolean> {
  try {
    const response = await fetch(`${apiBase()}${path}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(LOGIN_STATUS_TIMEOUT_MS),
    })
    return response.ok && (await response.json())?.enabled === true
  } catch {
    return false
  }
}

/** `clientIp` lets the API count attempts per visitor; every call from here shares one address otherwise. */
export function openReviewSession(
  credentials: { username: string; password: string },
  userAgent?: string | null,
  clientIp?: string | null
) {
  return post('/auth/review/session', credentials, userAgent, clientIp)
}

export function refreshSession(refreshToken: string) {
  return post('/auth/refresh', { refreshToken })
}

/** False when the server may still hold the session, so the caller has to try again later. */
export async function revokeSession(refreshToken: string, timeoutMs = TIMEOUT_MS): Promise<boolean> {
  try {
    const response = await fetch(`${apiBase()}/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    })
    return response.ok
  } catch {
    return false
  }
}

/** `unavailable` also covers a lost response: the account may already be gone, and a retry is safe. */
export async function deleteAccount(accessToken: string): Promise<'ok' | 'rejected' | 'unavailable'> {
  try {
    const response = await fetch(`${apiBase()}/me`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    })
    if (response.ok) return 'ok'
    return response.status === 401 ? 'rejected' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}
