import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { openAppleSession } from '@/lib/auth/api'
import { APPLE_NONCE_COOKIE, APPLE_NONCE_PATH } from '@/lib/auth/apple-nonce'
import { endSessions } from '@/lib/auth/end-session'
import { publicOrigin } from '@/lib/auth/origin'
import { LEGACY_COOKIE, REFRESH_COOKIE, writeSessionCookies } from '@/lib/auth/session-cookies'

const text = (value: unknown, max: number) => (typeof value === 'string' && value && value.length <= max ? value : null)

async function readCredential(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>
    const identityToken = text(body.identityToken, 4096)
    const authorizationCode = text(body.authorizationCode, 1024)
    if (!identityToken || !authorizationCode) return null
    const fullName = text(body.fullName, 256)
    return { identityToken, authorizationCode, ...(fullName && { fullName }) }
  } catch {
    return null
  }
}

/** Trades what the iOS app received from Apple for the same session cookies as Kakao sign-in. */
export async function POST(request: Request) {
  const origin = publicOrigin(request)
  const reply = (body: object, status: number) => {
    const response = NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
    // One try per nonce, whatever the result.
    if (status !== 403) response.cookies.set(APPLE_NONCE_COOKIE, '', { path: APPLE_NONCE_PATH, maxAge: 0 })
    return response
  }
  // Another site must not be able to sign this browser into someone else's account.
  if (request.headers.get('origin') !== origin) return reply({ error: 'forbidden' }, 403)

  const store = await cookies()
  const nonce = store.get(APPLE_NONCE_COOKIE)?.value
  const credential = await readCredential(request)
  if (!nonce || !credential) return reply({ error: 'login_failed' }, 401)

  const result = await openAppleSession({ ...credential, nonce }, request.headers.get('user-agent'))
  if (result.status !== 'ok') {
    if (result.httpStatus === 404) return reply({ error: 'not_found' }, 404)
    return result.status === 'rejected' ? reply({ error: 'login_failed' }, 401) : reply({ error: 'unavailable' }, 503)
  }

  const response = reply({ ok: true }, 200)
  const secure = origin.startsWith('https:')
  writeSessionCookies(response.cookies, result.session, secure)
  // The session this browser had before would otherwise stay open, with its phone registered for alerts.
  await endSessions(store, response.cookies, store.get(REFRESH_COOKIE)?.value, { secure, timeoutMs: 3_000 })
  for (const legacy of store.getAll().filter((cookie) => LEGACY_COOKIE.test(cookie.name)))
    response.cookies.set(legacy.name, '', { path: '/', maxAge: 0 })
  return response
}
