import { isIPv4 } from 'net'

export const REVIEW_WINDOW_MS = 15 * 60 * 1000
/** Failures one visitor may make per window. Typing mistakes fit; guessing does not. */
export const REVIEW_FAILURES_PER_CLIENT = 10
/**
 * Failures of everyone together. This only bounds hashing work; the generated password is what stops guessing.
 * It is high because reaching it also locks the reviewer out: that takes hundreds of separate networks.
 */
export const REVIEW_FAILURES_TOTAL = 3000

/** One IPv6 site can own a whole /48 (65,536 networks), so count that prefix rather than the address. */
export function clientKey(ip: string) {
  if (isIPv4(ip)) return ip
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) return mapped[1]
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return groups.slice(0, 3).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

/**
 * Counts failed sign-ins in memory (the API runs as one container and this needs no table).
 * An attempt is counted before the password is checked, so parallel requests cannot slip past the limit,
 * and given back when it succeeds.
 */
export class ReviewAttemptLimiter {
  private windowEnds = 0
  private total = 0
  private readonly clients = new Map<string, number>()

  /** Returns a function that gives the attempt back, or null when the limit is reached. */
  take(ip: string | null, now = Date.now()): (() => void) | null {
    if (now >= this.windowEnds) {
      this.windowEnds = now + REVIEW_WINDOW_MS
      this.total = 0
      this.clients.clear()
    }
    const key = ip === null ? null : clientKey(ip)
    const used = key === null ? 0 : (this.clients.get(key) ?? 0)
    if (used >= REVIEW_FAILURES_PER_CLIENT || this.total >= REVIEW_FAILURES_TOTAL) return null
    this.total++
    if (key !== null) this.clients.set(key, used + 1)
    const window = this.windowEnds
    return () => {
      if (window !== this.windowEnds) return
      this.total--
      if (key !== null) this.clients.set(key, (this.clients.get(key) ?? 1) - 1)
    }
  }
}
