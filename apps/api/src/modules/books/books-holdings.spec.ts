import { BooksService } from './books.service'
import { BooksController, parsePreferredLibraryId } from './books.controller'

jest.mock('@nearbook/db', () => ({}))
describe('independent holdings endpoint', () => {
  it('does not require book metadata or affiliate requests to show holding states', async () => {
    const data = { libraries: [], holdings: { nearbyCount: 0 } }
    const libraries = { getNearbyHoldings: jest.fn().mockResolvedValue(data) }
    const affiliates = { getAffiliateOptions: jest.fn() }
    const service = new BooksService({} as never, libraries as never, affiliates as never, {} as never, {} as never, {} as never, {} as never)
    jest.spyOn(service, 'getByIsbn').mockRejectedValue(new Error('metadata outage'))
    expect(await service.getHoldings('9788936434120', 37, 127)).toBe(data)
    expect(service.getByIsbn).not.toHaveBeenCalled()
    expect(affiliates.getAffiliateOptions).not.toHaveBeenCalled()
  })
  it.each([
    ['bad', '37', '127', 5], ['9788936434120', 'NaN', '127', 5],
    ['9788936434120', '91', '127', 5], ['9788936434120', '37', '181', 5],
    ['9788936434120', '37', '127', 0], ['9788936434120', '37', '127', 21],
  ])('rejects malformed input before upstream calls %#', (isbn, lat, lng, radius) => {
    const service = { getHoldings: jest.fn() }
    const controller = new BooksController(service as never)
    expect(() => controller.getHoldings(isbn as string, lat as string, lng as string, radius as number)).toThrow()
    expect(service.getHoldings).not.toHaveBeenCalled()
  })
  it.each([undefined, '', '0', '-1', '1.5', 'abc', '1 OR 1=1', '99999999999', '2147483648', ['1', '2'], { a: '1' }])(
    'ignores an unusable preferred library %j and keeps the lookup working', (value) => {
      expect(parsePreferredLibraryId(value)).toBeUndefined()
      const service = { getHoldings: jest.fn() }
      new BooksController(service as never).getHoldings('9788936434120', '37', '127', 5, undefined, value as never)
      expect(service.getHoldings).toHaveBeenCalledWith('9788936434120', 37, 127, 5, { cacheOnly: expect.any(Boolean) })
    })
  it('passes a valid preferred library through', () => {
    const service = { getHoldings: jest.fn() }
    new BooksController(service as never).getHoldings('9788936434120', '37', '127', 5, 'Mozilla/5.0 Chrome/140', '111314', '1')
    expect(service.getHoldings).toHaveBeenCalledWith('9788936434120', 37, 127, 5, { cacheOnly: false, preferredLibraryId: 111314 })
  })
})
