import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

// The production image passes unset build args as empty strings.
it('shows a contact address and developer name even when the build values are empty', async () => {
  vi.stubEnv('NEXT_PUBLIC_CONTACT_EMAIL', '')
  vi.stubEnv('NEXT_PUBLIC_OPERATOR_NAME', '')
  const { default: Page } = await import('./page')
  const html = renderToStaticMarkup(<Page />)
  expect(html).toMatch(/href="mailto:[^"?@]+@[^"?]+\?subject=/)
  expect(html).toContain('<dd>Jack Laps</dd>')
})

it('prefers configured build values', async () => {
  vi.stubEnv('NEXT_PUBLIC_CONTACT_EMAIL', 'help@example.com')
  vi.stubEnv('NEXT_PUBLIC_OPERATOR_NAME', 'Example Dev')
  const { default: Page } = await import('./page')
  const html = renderToStaticMarkup(<Page />)
  expect(html).toContain('mailto:help@example.com?')
  expect(html).toContain('<dd>Example Dev</dd>')
})
