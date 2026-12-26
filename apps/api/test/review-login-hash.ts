import { spawnSync } from 'child_process'
import { resolve } from 'path'

export const hashScript = resolve(__dirname, '../scripts/review-login-hash.cjs')

/** Hash for a test password. Fails here with the script's own message instead of leaving the login off (404s). */
export function makeReviewHash(password: string) {
  const made = spawnSync(process.execPath, [hashScript], { input: `${password}\n`, encoding: 'utf8' })
  const hash = /^REVIEW_LOGIN_PASSWORD_HASH=(\S+)\n$/.exec(made.stdout ?? '')?.[1]
  if (made.status !== 0 || !hash)
    throw new Error(`review-login-hash.cjs failed (exit ${made.status}, signal ${made.signal}): ${made.error?.message ?? made.stderr}`)
  return hash
}
