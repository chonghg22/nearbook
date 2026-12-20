import { BookCard } from '@/components/book/book-card'
import { CacheNote } from '@/components/cache-note'
import { describeVolumes, groupBookVolumes } from '@/lib/book-series'

export type RegionalPopular = {
  scope: 'sigungu' | 'sido' | 'national' | 'none'
  regionLabel: string | null
  libraryCount: number
  fetchedAt: string | null
  books: Array<{
    isbn: string
    title: string
    author?: string | null
    publisher?: string | null
    coverUrl?: string | null
  }>
}

const SHOWN = 10

/** API 응답을 화면에서 쓸 수 있는 모양으로 좁힌다. 모양이 다르면 null. */
export function parseRegionalPopular(value: unknown): RegionalPopular | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Partial<RegionalPopular>
  if (!['sigungu', 'sido', 'national', 'none'].includes(String(data.scope))) return null
  if (!Array.isArray(data.books)) return null
  const books = data.books.filter(
    (book): book is RegionalPopular['books'][number] =>
      Boolean(book) && typeof book.isbn === 'string' && Boolean(book.isbn) && typeof book.title === 'string' && Boolean(book.title.trim()),
  )
  return {
    scope: data.scope as RegionalPopular['scope'],
    regionLabel: typeof data.regionLabel === 'string' ? data.regionLabel : null,
    libraryCount: Number(data.libraryCount) || 0,
    fetchedAt: typeof data.fetchedAt === 'string' ? data.fetchedAt : null,
    books,
  }
}

export function regionalHeading(data: RegionalPopular) {
  if (data.scope === 'national' || !data.regionLabel) return '전국 도서관 인기 대출 도서'
  return `${data.regionLabel} 도서관 인기도서`
}

function regionalSubtitle(data: RegionalPopular, libraryName: string) {
  if (data.scope === 'national' || !data.regionLabel) {
    return `${libraryName} 주변 지역의 대출 순위 자료가 아직 없어 전국 공공도서관 순위를 보여드립니다.`
  }
  return `${data.regionLabel}의 다른 도서관 ${data.libraryCount}곳에서 많이 빌려 간 책입니다. ${libraryName} 소장 여부는 책을 눌러 확인하세요.`
}

export function RegionalPopularBooks({ data, libraryName }: { data: RegionalPopular; libraryName: string }) {
  const books = groupBookVolumes(data.books).slice(0, SHOWN)
  if (!books.length) return null
  return (
    <section
      id="regional-popular"
      aria-labelledby="regional-popular-heading"
      className="scroll-mt-20 rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6"
    >
      <h2 id="regional-popular-heading" className="flex items-center gap-2 text-lg font-bold text-foreground">
        <span className="text-xl text-primary">📚</span> {regionalHeading(data)}
      </h2>
      <p className="mb-4 mt-1 text-sm leading-6 text-muted-foreground">{regionalSubtitle(data, libraryName)}</p>
      <ol className="grid grid-cols-1 gap-3">
        {books.map((book, index) => (
          <li key={book.isbn} className="relative">
            <span className="absolute -left-2 top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-canvas-muted text-[10px] font-bold text-muted-foreground shadow-sm">
              {index + 1}
            </span>
            <BookCard
              isbn={book.isbn}
              title={book.title}
              author={book.author ?? ''}
              coverUrl={book.coverUrl ?? undefined}
              note={describeVolumes(book)}
            />
          </li>
        ))}
      </ol>
      {data.fetchedAt && <CacheNote label="순위 자료 기준" info={{ fetchedAt: data.fetchedAt }} />}
    </section>
  )
}
