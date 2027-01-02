// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import LoginPage from './page'
const mocked = vi.hoisted(() => ({
  params: new URLSearchParams('next=/me/libraries'),
}))
const reviewLogin = vi.hoisted(() => vi.fn(async () => false))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('@/lib/auth/api', () => ({ reviewLoginEnabled: reviewLogin }))
vi.mock('next/navigation', () => ({ useSearchParams: () => mocked.params }))
const original = window.location
let location: { href: string }
beforeEach(() => {
  mocked.params = new URLSearchParams('next=/me/libraries')
  location = { href: 'https://near.example/login' }
  Object.defineProperty(window, 'location', { configurable: true, value: location })
})
afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'location', { configurable: true, value: original })
})
it('deduplicates login start and hands the internal return route to the server login route', async () => {
  render(await LoginPage())
  const button = screen.getByRole('button', { name: /카카오로 시작하기/ })
  fireEvent.click(button)
  const first = location.href
  location.href = 'unchanged'
  fireEvent.click(button)
  expect(first).toBe('/auth/kakao?next=%2Fme%2Flibraries')
  expect(location.href).toBe('unchanged')
  expect((button as HTMLButtonElement).disabled).toBe(true)
})
it('unsafe incoming next is replaced by the same-origin main fallback', async () => {
  mocked.params = new URLSearchParams('next=https://evil.example/')
  render(await LoginPage())
  fireEvent.click(screen.getByRole('button'))
  expect(location.href).toBe('/auth/kakao?next=%2F')
})
it('the actual login route displays callback failure recovery without starting OAuth', async () => {
  mocked.params = new URLSearchParams('error=auth&next=/me/wishlist')
  render(await LoginPage())
  expect(screen.getByRole('alert').textContent).toContain('로그인이 완료되지 않았습니다')
  expect(location.href).toBe('https://near.example/login')
})
it('shows the reviewer link only when the server says it is on, and keeps the return route', async () => {
  render(await LoginPage())
  expect(screen.queryByText(/심사용|Reviewer/)).toBeNull()
  cleanup()
  reviewLogin.mockResolvedValueOnce(true)
  render(await LoginPage())
  const link = screen.getByRole('link', { name: '심사용 로그인 (Reviewer sign-in)' })
  expect(link.getAttribute('href')).toBe('/login/review?next=%2Fme%2Flibraries')
})
