import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import PrivacyPage from '@/app/privacy/page'
import TermsPage from '@/app/terms/page'

it.each([['terms', TermsPage], ['privacy', PrivacyPage]])('%s states the minimum age', (_name, Screen) => {
  const html = renderToStaticMarkup(<Screen />)
  expect(html).toContain('만 14세 미만은 우리동네책을 이용할 수 없습니다.')
  expect(html).toContain('개인정보와 위치정보는 알고 수집하지 않으며')
})
