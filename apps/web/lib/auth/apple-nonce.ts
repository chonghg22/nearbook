/** 로그인 한 번에만 쓰는 비밀값. 원문은 이 쿠키에만 있고, 앱과 Apple에는 SHA-256만 간다. */
export const APPLE_NONCE_COOKIE = 'nb_apple'
export const APPLE_NONCE_PATH = '/auth-api/apple'

export async function createAppleNonce() {
  const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))
  return { secret, nonce: Buffer.from(hash).toString('hex') }
}
