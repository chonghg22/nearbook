import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

const screens = {
  privacy: async () => (await import('@/app/privacy/page')).default,
  terms: async () => (await import('@/app/terms/page')).default,
  footer: async () => (await import('@/components/layout/site-footer')).SiteFooter,
}

// The production image passes unset build args as empty strings.
describe.each(Object.entries(screens))('%s', (name, load) => {
  it('shows the public contact address when the build values are empty', async () => {
    vi.stubEnv('NEXT_PUBLIC_CONTACT_EMAIL', '')
    vi.stubEnv('NEXT_PUBLIC_OPERATOR_NAME', '')
    const Screen = await load()
    const html = renderToStaticMarkup(<Screen />)
    expect(html).toContain('href="mailto:chonghg22@gmail.com"')
    expect(html).toContain('>chonghg22@gmail.com</a>')
    if (name === 'footer') expect(html).toContain('>Jack Laps</li>')
  })

  it('prefers configured build values', async () => {
    vi.stubEnv('NEXT_PUBLIC_CONTACT_EMAIL', 'help@example.com')
    vi.stubEnv('NEXT_PUBLIC_OPERATOR_NAME', 'Example Dev')
    const Screen = await load()
    const html = renderToStaticMarkup(<Screen />)
    expect(html).toContain('href="mailto:help@example.com"')
    if (name === 'footer') expect(html).toContain('>Example Dev</li>')
  })
})
