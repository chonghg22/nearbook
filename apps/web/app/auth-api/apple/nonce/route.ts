import { NextResponse } from 'next/server'
import { appleLoginEnabled } from '@/lib/auth/api'
import { APPLE_NONCE_COOKIE, APPLE_NONCE_PATH, createAppleNonce } from '@/lib/auth/apple-nonce'
import { publicOrigin } from '@/lib/auth/origin'

const reply = (body: object, status: number) =>
  NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** Starts Sign in with Apple in the iOS app. The secret stays in this browser's httpOnly cookie. */
export async function POST(request: Request) {
  const origin = publicOrigin(request)
  if (request.headers.get('origin') !== origin) return reply({ error: 'forbidden' }, 403)
  if (!(await appleLoginEnabled())) return reply({ error: 'not_found' }, 404)

  const { secret, nonce } = await createAppleNonce()
  const response = reply({ nonce }, 200)
  response.cookies.set(APPLE_NONCE_COOKIE, secret, {
    httpOnly: true,
    sameSite: 'strict',
    secure: origin.startsWith('https:'),
    path: APPLE_NONCE_PATH,
    maxAge: 600,
  })
  return response
}
