// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import ReviewLoginPage from './page'

const mocked = vi.hoisted(() => ({ params: new URLSearchParams(), enabled: vi.fn() }))
vi.mock('@/lib/auth/api', () => ({ reviewLoginEnabled: mocked.enabled }))
vi.mock('next/navigation', () => ({
  useSearchParams: () => mocked.params,
  notFound: () => { throw new Error('NOT_FOUND') },
}))
const original = window.location
const replace = vi.fn()
const fetchMock = vi.fn()

beforeEach(() => {
  mocked.params = new URLSearchParams('next=/me/wishlist')
  mocked.enabled.mockReset().mockResolvedValue(true)
  replace.mockReset()
  fetchMock.mockReset().mockResolvedValue(new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(window, 'location', { configurable: true, value: { replace } })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'location', { configurable: true, value: original })
})

async function submit(username = ' store-reviewer ', password = ' typed value ') {
  render(await ReviewLoginPage())
  fireEvent.change(screen.getByLabelText('아이디 (Username)'), { target: { value: username } })
  fireEvent.change(screen.getByLabelText('비밀번호 (Password)'), { target: { value: password } })
  fireEvent.click(screen.getByRole('button', { name: '로그인 (Sign in)' }))
}

it('does not exist while the login is off', async () => {
  mocked.enabled.mockResolvedValue(false)
  await expect(ReviewLoginPage()).rejects.toThrow('NOT_FOUND')
})

it('sends the credentials once in the body and opens the requested internal page', async () => {
  await submit()
  fireEvent.submit(screen.getByRole('button').closest('form')!)
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/me/wishlist'))
  expect(fetchMock).toHaveBeenCalledOnce()
  const [url, init] = fetchMock.mock.calls[0]!
  expect(url).toBe('/auth-api/review-login')
  expect(init.method).toBe('POST')
  // Only the username is trimmed: a phone keyboard adds a space after a suggestion.
  expect(JSON.parse(init.body)).toEqual({ username: 'store-reviewer', password: ' typed value ' })
})

it.each(['//evil.example', '/.//evil.example', '/a/..//evil.example', '/%2e//evil.example'])('never leaves this origin after signing in (%s)', async (next) => {
  mocked.params = new URLSearchParams({ next })
  await submit()
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
})

it.each([
  [401, 'Incorrect username or password'],
  [429, 'Too many attempts'],
  [404, 'turned off'],
  [503, 'Could not sign in'],
])('explains %s in Korean and English and allows another try', async (status, text) => {
  fetchMock.mockResolvedValue(new Response('{}', { status }))
  await submit()
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(text))
  expect(replace).not.toHaveBeenCalled()
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false)
})
