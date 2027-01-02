import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { endSessions } from '@/lib/auth/end-session'
import { getServerSession } from '@/lib/auth/server'
import { isSecureRequest } from '@/lib/auth/session-cookies'

export const dynamic = 'force-dynamic'

/** Same-origin session read for client components; middleware has already refreshed the cookie. */
export async function GET(request: Request) {
  const session = await getServerSession()
  const response = NextResponse.json(
    { session },
    { headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } },
  )
  // Finishes a logout that did not reach the API. Short, because the page waits for this answer.
  await endSessions(await cookies(), response.cookies, undefined, { secure: isSecureRequest(request.url), timeoutMs: 2_000 })
  return response
}
