import { NextResponse, type NextRequest } from 'next/server'
import { refreshSession } from '@/lib/auth/api'
import { RETURN_PATH_HEADER } from '@/lib/auth-return-path'
import {
  ACCESS_COOKIE,
  LEGACY_COOKIE,
  REFRESH_COOKIE,
  clearSessionCookies,
  isSecureRequest,
  writeSessionCookies,
  type IssuedSession,
} from '@/lib/auth/session-cookies'
import { verifyAccessToken } from '@/lib/auth/token'
import { bookIsbnFromPath, bookUnavailableResponse, bookAvailability } from '@/lib/book-availability'

/** Refresh the access token shortly before it expires so SSR and /auth-api/session see a valid one. */
const REFRESH_BEFORE_SECONDS = 60

export async function middleware(request: NextRequest) {
  const isbn = ['GET', 'HEAD'].includes(request.method) ? bookIsbnFromPath(request.nextUrl.pathname) : null
  let preparingUrl: URL | undefined
  if (isbn) {
    const state = await bookAvailability(isbn)
    if (state === 'unavailable') return bookUnavailableResponse(isbn, request.method === 'HEAD')
    if (state === 'unacquired') {
      preparingUrl = new URL(request.url)
      preparingUrl.pathname = '/book-preparing'
      preparingUrl.searchParams.set('isbn', isbn)
    }
  }

  const secure = isSecureRequest(request.url)
  const access = request.cookies.get(ACCESS_COOKIE)?.value
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value
  const legacy = request.cookies.getAll().map((c) => c.name).filter((name) => LEGACY_COOKIE.test(name))

  let issued: IssuedSession | null = null
  let clear = false
  const secret = process.env.AUTH_JWT_SECRET
  if (refresh && secret) {
    const fresh = await verifyAccessToken(access, secret, { minRemainingSeconds: REFRESH_BEFORE_SECONDS })
    if (!fresh) {
      const result = await refreshSession(refresh)
      if (result.status === 'ok') issued = result.session
      else if (result.status === 'rejected') clear = true
      // 'unavailable': keep cookies; the next request retries.
    }
  }

  // Propagate to this request so Server Components and route handlers read the updated cookies.
  if (issued) request.cookies.set(ACCESS_COOKIE, issued.accessToken)
  if (clear) {
    request.cookies.delete(ACCESS_COOKIE)
    request.cookies.delete(REFRESH_COOKIE)
  }
  for (const name of legacy) request.cookies.delete(name)

  // Always overwritten, so a visitor cannot choose it with a header of their own.
  request.headers.set(RETURN_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`)
  const forwarded = { request: { headers: request.headers } }
  const response = preparingUrl ? NextResponse.rewrite(preparingUrl, forwarded) : NextResponse.next(forwarded)
  if (issued) writeSessionCookies(response.cookies, issued, secure)
  if (clear) clearSessionCookies(response.cookies, secure)
  for (const name of legacy) response.cookies.set(name, '', { path: '/', maxAge: 0 })
  if (issued || clear || preparingUrl) response.headers.set('Cache-Control', 'private, no-store')
  if (preparingUrl) response.headers.set('X-Robots-Tag', 'noindex')
  return response
}

export const config = {
  matcher: [
    /*
     * 정적 자산·이미지·favicon, 공개 API 프록시 제외. 나머지 경로에서 세션 갱신
     */
    '/((?!_next/static|_next/image|favicon.ico|api/|\\.well-known/|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
