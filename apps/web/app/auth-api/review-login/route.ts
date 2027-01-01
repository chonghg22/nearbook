import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { openReviewSession } from '@/lib/auth/api'
import { endSessions } from '@/lib/auth/end-session'
import { publicOrigin } from '@/lib/auth/origin'
import { LEGACY_COOKIE, REFRESH_COOKIE, writeSessionCookies } from '@/lib/auth/session-cookies'

const reply = (body: object, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

async function readCredentials(request: Request) {
  try {
    const { username, password } = (await request.json()) as { username?: unknown; password?: unknown }
    if (typeof username !== 'string' || !username || username.length > 64) return null
    if (typeof password !== 'string' || !password || password.length > 128) return null
    return { username, password }
  } catch {
    return null
  }
}

/** App reviewer sign-in. The API checks the credentials; the page has already validated where to go next. */
export async function POST(request: Request) {
  const origin = publicOrigin(request)
  // Another site must not be able to sign this browser into the reviewer account.
  if (request.headers.get('origin') !== origin) return reply({ error: 'forbidden' }, 403)
  const credentials = await readCredentials(request)
  if (!credentials) return reply({ error: 'login_failed' }, 401)

  const result = await openReviewSession(
    credentials,
    request.headers.get('user-agent'),
    request.headers.get('cf-connecting-ip')
  )
  if (result.status !== 'ok') {
    if (result.httpStatus === 404) return reply({ error: 'not_found' }, 404)
    if (result.httpStatus === 429) return reply({ error: 'too_many_attempts' }, 429)
    return result.status === 'rejected' ? reply({ error: 'login_failed' }, 401) : reply({ error: 'unavailable' }, 503)
  }

  const response = reply({ ok: true }, 200)
  const secure = origin.startsWith('https:')
  const store = await cookies()
  writeSessionCookies(response.cookies, result.session, secure)
  // The session this browser had before would otherwise stay open, with its phone registered for alerts.
  await endSessions(store, response.cookies, store.get(REFRESH_COOKIE)?.value, { secure, timeoutMs: 3_000 })
  for (const legacy of store.getAll().filter((cookie) => LEGACY_COOKIE.test(cookie.name)))
    response.cookies.set(legacy.name, '', { path: '/', maxAge: 0 })
  return response
}
