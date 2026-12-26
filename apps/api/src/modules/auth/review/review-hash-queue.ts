/** Waiting checks. At roughly 0.1-0.3s each the last one is still answered well within the web's 8s timeout. */
export const REVIEW_HASH_WAITING = 4

/**
 * Runs one password check at a time. scrypt occupies a Node worker thread and a CPU, and the same few threads
 * resolve database host names, so checks running together would stall sign-in refresh for every reader.
 */
export class ReviewHashQueue {
  private pending = 0
  private last: Promise<unknown> = Promise.resolve()

  /** Null when too many are already waiting; the task is then never started. */
  run<T>(task: () => Promise<T>): Promise<T> | null {
    if (this.pending > REVIEW_HASH_WAITING) return null
    this.pending++
    const result = this.last.then(task).finally(() => this.pending--)
    this.last = result.catch(() => undefined)
    return result
  }
}
