import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { db, bookCache, apiUsage } from '@nearbook/db'
import type { SearchType } from '@nearbook/shared-types'

/** Carries only a safe description: never the key, the query, the URL or the response text. */
class AladdinResponseError extends Error {}

/**
 * Aladdin ended its OpenAPI on 2026-10-30 (https://blog.aladin.co.kr/cscenter/17483675).
 * It can answer with an XML or HTML body even though JSON was requested, and
 * a JSON body can be an error object. Neither may pass as "no books found".
 */
function parseAladdinBody(status: number, body: string): { item?: unknown } {
  const text = body.trim()
  let json: any
  let format = 'other'
  try {
    json = JSON.parse(text)
    format = 'json'
  } catch {
    if (/^<\?xml|^<error[\s>]/i.test(text)) format = 'xml'
    else if (/^<(!doctype html|html)/i.test(text)) format = 'html'
  }
  const code = format === 'json' ? json?.errorCode
    : format === 'xml' ? /<errorCode>\s*(?:<!\[CDATA\[)?\s*(\d{1,6})\b/i.exec(text)?.[1]
    : undefined
  if (status >= 200 && status < 300 && json && typeof json === 'object' && code === undefined) return json
  const safeCode = /^\d{1,6}$/.test(String(code)) ? String(code) : 'none'
  throw new AladdinResponseError(`status=${status}, format=${format}, errorCode=${safeCode}`)
}

@Injectable()
export class AladdinFallbackService {
  private readonly logger = new Logger(AladdinFallbackService.name)
  private readonly key: string
  private dailyCount = 0
  private dailyResetAt = Date.now() + 86400_000

  constructor(private readonly config: ConfigService) {
    this.key = this.config.get<string>('ALADIN_TTB_KEY') ?? ''
  }

  async searchAndCache(query: string, searchType: SearchType = 'title'): Promise<any[]> {
    if (searchType === 'isbn') return [] // ISBN uses exact metadata lookup, not a title fallback.
    if (!this.key) {
      this.logger.warn('ALADIN_TTB_KEY not set — skipping fallback')
      return []
    }

    // 일 한도 가드 (5,000건의 80%)
    if (Date.now() > this.dailyResetAt) {
      this.dailyCount = 0
      this.dailyResetAt = Date.now() + 86400_000
    }
    if (this.dailyCount > 4000) {
      this.logger.warn(`Aladdin quota near limit: ${this.dailyCount}/5000 — skipping`)
      return []
    }

    const url = new URL('http://www.aladin.co.kr/ttb/api/ItemSearch.aspx')
    url.searchParams.set('ttbkey', this.key)
    url.searchParams.set('Query', query)
    // The documented Title/Author/Publisher modes are used. Title enrichment
    // is a valid subset of all-search; Naru's keyword search covers all fields.
    url.searchParams.set('QueryType', { all: 'Title', title: 'Title', author: 'Author', publisher: 'Publisher' }[searchType])
    url.searchParams.set('MaxResults', '10')
    url.searchParams.set('SearchTarget', 'Book')
    url.searchParams.set('Output', 'JS')
    url.searchParams.set('Version', '20131101')
    url.searchParams.set('Cover', 'Big')

    const t0 = Date.now()
    let resp: any
    let statusCode = 200
    try {
      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(5000) })
      statusCode = res.status
      this.dailyCount++ // An error answer is still a call.
      resp = parseAladdinBody(res.status, await res.text())
    } catch (e) {
      const reason = e instanceof AladdinResponseError ? e.message
        : `no response, error=${e instanceof Error ? e.name : 'unknown'}`
      this.logger.warn(`Aladdin failed: ${reason}`)
      statusCode = 0
      return []
    } finally {
      await db.insert(apiUsage).values({
        provider: 'aladdin',
        endpoint: 'ItemSearch',
        statusCode,
        durationMs: Date.now() - t0,
        cachedHit: false,
      }).catch(() => {})
    }

    const items = (Array.isArray(resp?.item) ? resp.item : []) as any[]
    const normalized = items
      .map(this.normalize)
      .filter(b => b.isbn && /^97[89]\d{10}$/.test(b.isbn))

    if (normalized.length === 0) return []

    // book_cache upsert (365일 캐시 — 책 메타데이터는 거의 변하지 않음)
    const expiresAt = new Date(Date.now() + 365 * 86400_000)
    await Promise.allSettled(
      normalized.map(b =>
        db.insert(bookCache).values({ ...b, cachedAt: new Date(), expiresAt })
          .onConflictDoUpdate({
            target: bookCache.isbn,
            set: { ...b, cachedAt: new Date(), expiresAt },
          }),
      ),
    )

    return normalized
  }

  private normalize(it: any) {
    return {
      isbn: it.isbn13 || it.isbn,
      title: it.title,
      author: it.author,
      publisher: it.publisher,
      publishedYear: Number((it.pubDate ?? '').slice(0, 4)) || null,
      coverUrl: it.cover,
      summary: it.description,
      category: it.categoryName?.split('>').pop()?.trim() ?? null,
      aladinItemId: String(it.itemId ?? ''),
    }
  }
}
