import { Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { AladdinFallbackService } from './aladdin-fallback.service'

const mockValues = jest.fn<unknown, [unknown]>(() =>
  Object.assign(Promise.resolve({}), { onConflictDoUpdate: () => Promise.resolve({}) }))
jest.mock('@nearbook/db', () => ({
  db: { insert: () => ({ values: (row: unknown) => mockValues(row) }) },
  apiUsage: {},
  bookCache: {},
}))

const KEY = 'fake-test-key'
const QUERY = '비밀검색어'

describe('Aladdin answers that are not a JSON book list', () => {
  let warn: jest.SpyInstance
  let service: AladdinFallbackService

  beforeEach(() => {
    mockValues.mockClear()
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    service = new AladdinFallbackService({ get: () => KEY } as unknown as ConfigService)
  })
  afterEach(() => jest.restoreAllMocks())

  const answer = (body: string, status = 200) =>
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(body, { status }))

  // Synthetic bodies: the official manual does not document the error format.
  it.each([
    ['XML error', `<?xml version="1.0" encoding="utf-8"?><error><errorCode>100</errorCode><errorMessage>${KEY} ${QUERY}</errorMessage></error>`, 200, 'status=200, format=xml, errorCode=100'],
    ['XML error in CDATA', '\uFEFF<?xml version="1.0"?><error><errorCode><![CDATA[901]]></errorCode></error>', 200, 'status=200, format=xml, errorCode=901'],
    ['XML without a code', `<?xml version="1.0"?><object><query>${QUERY}</query></object>`, 200, 'status=200, format=xml, errorCode=none'],
    ['XML with a text code', `<?xml version="1.0"?><error><errorCode>${KEY}</errorCode></error>`, 200, 'status=200, format=xml, errorCode=none'],
    ['HTML block page', `<!DOCTYPE html><html><body>${QUERY}</body></html>`, 403, 'status=403, format=html, errorCode=none'],
    ['JSON error', `{"errorCode":8,"errorMessage":"${QUERY}"}`, 200, 'status=200, format=json, errorCode=8'],
    ['JSON with a failed status', '{"item":[]}', 500, 'status=500, format=json, errorCode=none'],
    ['empty body', '', 200, 'status=200, format=other, errorCode=none'],
  ])('%s logs only the status and error number', async (_name, body, status, expected) => {
    answer(body, status)
    await expect(service.searchAndCache(QUERY)).resolves.toEqual([])
    expect(warn.mock.calls).toEqual([[`Aladdin failed: ${expected}`]])
    // Recorded as a failed call, and nothing reaches the book cache.
    expect(mockValues.mock.calls).toEqual([[expect.objectContaining({ provider: 'aladdin', statusCode: 0 })]])
  })

  it('a network failure does not log the error text', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError(`failed http://example.test/?ttbkey=${KEY}&Query=${QUERY}`))
    await expect(service.searchAndCache(QUERY)).resolves.toEqual([])
    expect(warn.mock.calls).toEqual([['Aladdin failed: no response, error=TypeError']])
  })

  it('a normal JSON answer is still cached, and an empty one is not a failure', async () => {
    const fetch = answer(JSON.stringify({ item: [{ isbn13: '9788936434120', title: '책', itemId: 1 }] }))
    await expect(service.searchAndCache(QUERY)).resolves.toEqual([expect.objectContaining({ isbn: '9788936434120' })])
    fetch.mockResolvedValue(Response.json({ item: [] }))
    await expect(service.searchAndCache(QUERY)).resolves.toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })
})
