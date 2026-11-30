jest.mock('@nearbook/db', () => ({
  sql: jest.requireActual('drizzle-orm').sql,
  db: { execute: jest.fn() },
}))
import { ConfigService } from '@nestjs/config'
import { db } from '@nearbook/db'
import { PgDialect } from 'drizzle-orm/pg-core'
import { JobStatusService } from '../operations/job-status.service'
import { QuotaBlockedError } from '../quota/quota.errors'
import { BookBackfillCron, prioritizeBackfillIsbns, readSitemapIsbns } from './book-backfill.cron'

const sitemapUrl = 'https://fixture.test/sitemap.xml'
const sitemapBook = '9791161571195'
const popularBook = '9788936434120'
const recentBook = '9788954682152'
const sitemapXml = (...locations: string[]) => ({
  ok: true,
  text: async () => `<urlset>${locations.map((url) => `<url><loc>${url}</loc></url>`).join('')}</urlset>`,
}) as Response

afterEach(() => jest.restoreAllMocks())

it('prioritizes sitemap, popularity then recency, deduplicating and dropping invalid ISBNs', () => {
  expect(prioritizeBackfillIsbns(
    [sitemapBook, '9791161571194'], [popularBook, sitemapBook], [recentBook, popularBook, '080442957x'],
  )).toEqual([sitemapBook, popularBook, recentBook, '080442957X'])
})

it('takes only the sitemap origin’s book detail URLs', async () => {
  const fetcher = jest.fn().mockResolvedValue(sitemapXml(
    `https://fixture.test/book/${sitemapBook}`,
    `https://other.test/book/${popularBook}`,
    `https://fixture.test/book/${recentBook}/image`,
    'https://fixture.test/libraries',
    'invalid',
  ))
  expect(await readSitemapIsbns(sitemapUrl, fetcher)).toEqual([sitemapBook])
  expect(fetcher).toHaveBeenCalledWith(new URL(sitemapUrl), expect.objectContaining({ redirect: 'error' }))
})

function fixture(limit = 2) {
  const jobs = new JobStatusService()
  const fetcher = jest.spyOn(global, 'fetch').mockResolvedValue(sitemapXml(`https://fixture.test/book/${sitemapBook}`))
  const execute = jest.mocked(db.execute).mockReset()
  execute
    .mockResolvedValueOnce([{ isbn: popularBook }, { isbn: sitemapBook }] as never)
    .mockResolvedValueOnce([{ isbn: recentBook }] as never)
    .mockResolvedValueOnce([{ isbn: sitemapBook }, { isbn: popularBook }] as never)
  const quota = { getStatus: jest.fn().mockResolvedValue({
    budgets: { refresh: { limit: 300, called: 250 }, backfill: { limit, called: 0 } },
    called: 250, lowPriorityLimit: 475,
  }) }
  const client = { bookMetadataCacheKey: (isbn: string) => `cache-${isbn}` }
  const books = { backfillBookMetadata: jest.fn().mockResolvedValue({}) }
  const job = new BookBackfillCron(
    new ConfigService({ BOOK_BACKFILL_SITEMAP_URL: sitemapUrl }), jobs, quota as never, client as never, books as never,
  )
  return { job, fetcher, execute, books, jobs }
}

it('submits candidates in priority order and stops provider attempts on a quota denial', async () => {
  const { job, jobs, execute, books } = fixture()
  books.backfillBookMetadata.mockRejectedValueOnce(new QuotaBlockedError('QUOTA_BLOCKED_SCOPE'))
  await job.run()
  const selection = new PgDialect().sqlToQuery(execute.mock.calls[2][0] as never)
  expect(JSON.parse(String(selection.params[0])).map(({ isbn }: { isbn: string }) => isbn))
    .toEqual([sitemapBook, popularBook, recentBook])
  expect(selection.params[1]).toBe(2)
  expect(books.backfillBookMetadata.mock.calls).toEqual([[sitemapBook]])
  expect(jobs.getStatus()['books:metadata-backfill']).toMatchObject({ state: 'blocked', reason: 'quota' })
})

it('skips source collection if its quota is exhausted', async () => {
  const { job, fetcher, execute, books } = fixture(0)
  await job.run()
  expect(fetcher).not.toHaveBeenCalled()
  expect(execute).not.toHaveBeenCalled()
  expect(books.backfillBookMetadata).not.toHaveBeenCalled()
})
