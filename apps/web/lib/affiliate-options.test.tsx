// @vitest-environment jsdom
import { createElement as h } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AffiliateOptions } from '@/components/book/affiliate-options'
import { trackEvent } from '@/lib/analytics'

vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))

const isbn = '9788936434120'
const item = (provider: string, url: string) => ({ provider, type: 'new', price: null, url, available: true })
const kyobo = item('kyobo', `https://search.kyobobook.co.kr/search?keyword=${isbn}`)
const aladin = item('aladin', `https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=All&SearchWord=${isbn}`)

function show(data: unknown[]) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data }) })
  vi.stubGlobal('fetch', fetchMock)
  const view = render(h(SWRConfig, { value: { provider: () => new Map() } }, h(AffiliateOptions, { isbn })))
  return { ...view, fetchMock }
}

describe('AffiliateOptions', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('says the links are store searches and does not claim a commission', async () => {
    const { container } = show([kyobo, aladin])
    const link = await screen.findByRole('link', { name: /교보문고에서 검색하기/ })
    expect(link.getAttribute('href')).toBe(kyobo.url)
    expect(link.getAttribute('target')).toBe('_blank')
    expect(screen.getByRole('link', { name: /알라딘에서 검색하기/ }).getAttribute('href')).toBe(aladin.url)
    expect(container.textContent).not.toMatch(/후원금|수수료|제휴|대여/)

    fireEvent.click(link)
    expect(trackEvent).toHaveBeenCalledWith('affiliate_click', { isbn, provider: 'kyobo' })
  })

  it('hides stores that do not open the book, and the whole section when none is left', async () => {
    const { container, fetchMock } = show([
      item('millie', 'https://www.millie.co.kr/v3/search?keyword=x'),
      item('ridi', 'https://ridibooks.com/search?q=x'),
      item('welaaa', 'https://www.welaaa.com/search?q=x'),
    ])
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    await waitFor(() => expect(container.innerHTML).toBe(''))
  })
})
