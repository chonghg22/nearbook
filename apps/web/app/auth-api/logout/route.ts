import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { endSessions } from '@/lib/auth/end-session'
import { LEGACY_COOKIE, REFRESH_COOKIE, clearSessionCookies, isSecureRequest } from '@/lib/auth/session-cookies'

export async function POST(request: Request) {
  const store = await cookies()
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } })
  const legacy = store.getAll().map((c) => c.name).filter((name) => LEGACY_COOKIE.test(name))
  const secure = isSecureRequest(request.url)
  clearSessionCookies(response.cookies, secure, legacy)
  await endSessions(store, response.cookies, store.get(REFRESH_COOKIE)?.value, { secure, timeoutMs: 8_000 })
  return response
}
