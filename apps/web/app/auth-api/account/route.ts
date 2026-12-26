import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { deleteAccount } from '@/lib/auth/api'
import { publicOrigin } from '@/lib/auth/origin'
import { getServerSession, sessionFromAccessToken } from '@/lib/auth/server'
import { LEGACY_COOKIE, clearSessionCookies, isSecureRequest } from '@/lib/auth/session-cookies'

const reply = (body: object, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/**
 * Deletes the signed-in account and clears this browser's session. The cookie alone is not enough:
 * the page must also present its bearer token (which a cross-site request cannot read or attach),
 * and both must name the same account so a login switched in another tab is never deleted by mistake.
 */
export async function DELETE(request: Request) {
  if (request.headers.get('origin') !== publicOrigin(request)) return reply({ error: 'forbidden' }, 403)

  const session = await getServerSession()
  const bearer = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1]
  const shown = await sessionFromAccessToken(bearer)
  if (!session || !shown) return reply({ error: 'authentication_required' }, 401)
  if (session.user.id !== shown.user.id) return reply({ error: 'account_changed' }, 409)

  const result = await deleteAccount(session.access_token)
  // Keep the cookies on failure so the same request can simply be repeated; the API is idempotent.
  if (result === 'rejected') return reply({ error: 'authentication_required' }, 401)
  if (result === 'unavailable') return reply({ error: 'unavailable' }, 503)

  const response = reply({ ok: true }, 200)
  const legacy = (await cookies()).getAll().map((c) => c.name).filter((name) => LEGACY_COOKIE.test(name))
  clearSessionCookies(response.cookies, isSecureRequest(request.url), legacy)
  return response
}
