import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Cron } from '@nestjs/schedule'
import { db, sql } from '@nearbook/db'
import { isAxiosError } from 'axios'
import { parseStringPromise } from 'xml2js'
import { JeongbonaruClient } from '../jeongbonaru/jeongbonaru.client'
import { JeongbonaruService } from '../jeongbonaru/jeongbonaru.service'
import { CURATION_JOBS, JobStatusService } from '../operations/job-status.service'
import { QuotaAccountingUnavailableError, QuotaBlockedError } from '../quota/quota.errors'
import { QuotaService } from '../quota/quota.service'

const JOB = 'books:metadata-backfill'
const DEFAULT_SITEMAP = 'https://www.near-book.com/sitemap.xml'

function validIsbn(isbn: string) {
  if (/^97[89]\d{10}$/.test(isbn)) {
    return [...isbn].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 === 0 ? 1 : 3), 0) % 10 === 0
  }
  if (/^\d{9}[0-9X]$/.test(isbn)) {
    return [...isbn].reduce((sum, digit, index) => sum + (digit === 'X' ? 10 : Number(digit)) * (10 - index), 0) % 11 === 0
  }
  return false
}

export function prioritizeBackfillIsbns(sitemap: string[], popular: string[], recent: string[]) {
  const ordered = [...sitemap, ...popular, ...recent].map((isbn) => isbn.toUpperCase())
  return [...new Set(ordered.filter(validIsbn))]
}

export async function readSitemapIsbns(source: string, fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const url = new URL(source)
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error('SITEMAP_UNAVAILABLE')
  const xml = await response.text()
  if (xml.length > 10_000_000) throw new Error('SITEMAP_TOO_LARGE')
  const sitemap: { urlset?: { url?: { loc?: string[] }[] } } = await parseStringPromise(xml)
  if (!sitemap.urlset) throw new Error('INVALID_SITEMAP')
  return (sitemap.urlset.url ?? []).flatMap(({ loc }) => {
    const entry = loc?.[0] && URL.canParse(loc[0]) ? new URL(loc[0]) : null
    const isbn = entry?.origin === url.origin && /^\/book\/([^/]+)\/?$/.exec(entry.pathname)
    return isbn ? [isbn[1]] : []
  })
}

@Injectable()
export class BookBackfillCron {
  private readonly logger = new Logger(BookBackfillCron.name)

  constructor(
    private readonly config: ConfigService,
    private readonly jobs: JobStatusService,
    private readonly quota: QuotaService,
    private readonly client: JeongbonaruClient,
    private readonly books: JeongbonaruService
  ) {}

  @Cron(CURATION_JOBS[JOB], { name: JOB, timeZone: 'Asia/Seoul' })
  async run() {
    await this.jobs.run(JOB, () => this.backfill())
  }

  private async backfill() {
    const { budgets, called, lowPriorityLimit } = await this.quota.getStatus()
    const remaining = Math.min(
      budgets.backfill.limit - budgets.backfill.called,
      budgets.refresh.limit - budgets.refresh.called,
      lowPriorityLimit - called
    )
    if (remaining <= 0) return { refreshed: false, reason: 'quota' }

    const [sitemap, popular, recent] = await Promise.all([
      readSitemapIsbns(this.config.get<string>('BOOK_BACKFILL_SITEMAP_URL') || DEFAULT_SITEMAP)
        .catch(() => {
          this.logger.warn('Book backfill could not read the sitemap')
          return []
        }),
      db.execute<{ isbn: string }>(sql`
        SELECT isbn FROM (
          SELECT isbn, 0 AS source, rank FROM nearbook.popular_books
          WHERE region = '전국' AND period = (SELECT max(period) FROM nearbook.popular_books WHERE region = '전국')
          UNION ALL
          SELECT h.isbn, 1 AS source, h.rank FROM nearbook.home_curations h
          JOIN (SELECT section, max(period_key) AS period_key FROM nearbook.home_curations
                WHERE section IN ('loan_item_books', 'hot_trend_books') GROUP BY section) latest
            USING (section, period_key)
          WHERE h.isbn IS NOT NULL
          UNION ALL
          SELECT c.isbn, 2 AS source, c.rank FROM nearbook.category_curations c
          JOIN (SELECT category_code, max(period_key) AS period_key FROM nearbook.category_curations
                GROUP BY category_code) latest USING (category_code, period_key)
        ) books ORDER BY source, rank, isbn LIMIT 5000
      `),
      db.execute<{ isbn: string }>(sql`
        SELECT payload->>'isbn' AS isbn FROM nearbook.events
        WHERE created_at >= (now() AT TIME ZONE 'UTC') - interval '7 days'
          AND type IN ('book_preparing_view', 'book_detail_view')
          AND payload->>'pathname' = '/book/' || (payload->>'isbn')
        GROUP BY payload->>'isbn' ORDER BY max(created_at) DESC, isbn LIMIT 1000
      `),
    ])
    const candidates = prioritizeBackfillIsbns(sitemap, popular.map(({ isbn }) => isbn), recent.map(({ isbn }) => isbn))
    if (!candidates.length) return { refreshed: false, reason: 'empty' }

    const ordered = candidates.map((isbn, position) => ({
      isbn, position, cache_key: this.client.bookMetadataCacheKey(isbn),
    }))
    const missing = await db.execute<{ isbn: string }>(sql`
      SELECT candidate.isbn
      FROM jsonb_to_recordset(${JSON.stringify(ordered)}::jsonb) AS candidate(isbn text, position int, cache_key text)
      LEFT JOIN nearbook.book_cache book ON book.isbn = candidate.isbn
      LEFT JOIN nearbook.provider_response_cache response ON response.cache_key = candidate.cache_key
      WHERE book.isbn IS NULL
        AND (response.cache_key IS NULL OR (
          response.retry_after <= now() - interval '2 days'
          AND (response.payload #> '{response,docs}' IS DISTINCT FROM '[]'::jsonb
               OR response.fetched_at <= now() - interval '7 days')
        ))
      ORDER BY candidate.position LIMIT ${remaining}
    `)

    let count = 0
    let skipped = 0
    let reason: string | undefined = 'empty'
    for (const { isbn } of missing) {
      try {
        if (await this.books.backfillBookMetadata(isbn)) count++
      } catch (error) {
        skipped++
        if (error instanceof QuotaAccountingUnavailableError) {
          reason = 'accounting-unavailable'
          break
        }
        if (error instanceof QuotaBlockedError || (isAxiosError(error) && error.response?.status === 429)) {
          reason = 'quota'
          break
        }
        reason = 'refresh-failed'
      }
    }
    return { refreshed: count > 0, count, skipped, reason }
  }
}
