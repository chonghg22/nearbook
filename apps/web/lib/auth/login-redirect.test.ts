import { expect, it, vi } from 'vitest'
import { RETURN_PATH_HEADER } from '../auth-return-path'
import { redirectToLogin } from './login-redirect'

const mocked = vi.hoisted(() => ({ path: null as string | null }))
vi.mock('next/headers', () => ({ headers: async () => ({ get: (name: string) => (name === RETURN_PATH_HEADER ? mocked.path : null) }) }))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url) } }))

it.each([
  ['/me', '/me'],
  ['/me?source=push', '/me?source=push'],
  ['/me/wishlist?source=push', '/me/wishlist?source=push'],
  ['/me/notifications?a=1&next=https://evil.example', '/me/notifications?a=1&next=https://evil.example'],
  [null, '/me'], ['https://evil.example/me', '/me'], ['//evil.example/me', '/me'], ['/\\evil.example', '/me'],
  ['/me/..//evil.example', '/me'], ['/me/../login', '/me'], ['/menu', '/me'],
])('returns from %s to %s', async (path, next) => {
  mocked.path = path
  await expect(redirectToLogin()).rejects.toThrow(`/login?next=${encodeURIComponent(next)}`)
})
