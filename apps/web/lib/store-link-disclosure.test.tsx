import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import QnaPage from '@/app/qna/page'
import TermsPage from '@/app/terms/page'
import { SiteFooter } from '@/components/layout/site-footer'

// 서점 링크에는 제휴 코드가 없다. 제휴 링크를 다시 넣으면 세 화면의 문구를 함께 바꾼다.
it.each([['footer', SiteFooter], ['terms', TermsPage], ['qna', QnaPage]])('%s says store links earn no commission', (_name, Screen) => {
  const text = renderToStaticMarkup(<Screen />).replace(/<[^>]+>/g, '')
  expect(text).toMatch(/수수료를 받지 않습니다|받는 수수료는 없습니다/)
  expect(text).not.toMatch(/제휴|수수료를 받을 수 있/)
})
