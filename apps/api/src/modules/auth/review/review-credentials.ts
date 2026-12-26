import { createHash, scrypt, timingSafeEqual } from 'crypto'

/** 심사용 로그인 설정. 비밀번호는 `scripts/review-login-hash.cjs`가 만든 해시로만 둔다. */
export interface ReviewCredentials {
  id: string
  salt: Buffer
  hash: Buffer
}

// Fixed cost so a mistyped value can neither weaken the hash nor exhaust memory.
// ':' instead of '$' keeps the value literal in env files and shells.
const HASH_PATTERN = /^scrypt:16384:8:5:([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]{43})$/
const ID_PATTERN = /^[A-Za-z0-9._-]{4,64}$/

/** Any missing or malformed value turns the whole feature off. */
export function parseReviewCredentials(id: string | undefined, passwordHash: string | undefined): ReviewCredentials | null {
  const match = HASH_PATTERN.exec(passwordHash ?? '')
  if (!id || !ID_PATTERN.test(id) || !match) return null
  return { id, salt: Buffer.from(match[1], 'base64url'), hash: Buffer.from(match[2], 'base64url') }
}

const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest()

/** Always does the full work, so timing reveals neither which field was wrong nor how close it was. */
export async function matchesReviewCredentials(expected: ReviewCredentials, id: string, password: string) {
  const derived = await new Promise<Buffer>((resolve, reject) =>
    scrypt(password, expected.salt, expected.hash.length, { N: 16384, r: 8, p: 5 }, (error, key) =>
      error ? reject(error) : resolve(key)
    )
  )
  const passwordOk = timingSafeEqual(derived, expected.hash)
  const idOk = timingSafeEqual(digest(id), digest(expected.id))
  return passwordOk && idOk
}
