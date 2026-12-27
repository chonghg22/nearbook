import axios from 'axios'
import { AffiliatesService } from './affiliates.service'

describe('AffiliatesService', () => {
  const service = () => new AffiliatesService()
  const get = jest.spyOn(axios, 'get').mockResolvedValue({ data: '<error/>' })
  beforeEach(() => get.mockClear())
  afterAll(() => get.mockRestore())

  it('links only to stores whose ISBN search opens the book, without calling the closed Aladin API', async () => {
    const items = await service().getAffiliateOptions('9788936434120')

    expect(get).not.toHaveBeenCalled()
    expect(items.map(({ provider, url }) => [provider, url])).toEqual([
      ['kyobo', 'https://search.kyobobook.co.kr/search?keyword=9788936434120'],
      ['aladin', 'https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=All&SearchWord=9788936434120'],
    ])
  })

  it.each(['', '8936434128', '978893643412X', '9788936434120&x=1'])('offers no link for %p, which is not an ISBN-13', async (isbn) => {
    expect(await service().getAffiliateOptions(isbn)).toEqual([])
  })
})
