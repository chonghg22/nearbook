import { regionDisplay } from '@nearbook/shared-types'
import { BookCard } from '@/components/book/book-card'
import { CacheNote } from '@/components/cache-note'
import { describeVolumes, groupBookVolumes } from '@/lib/book-series'
import type { RegionalPopular } from '@/lib/library-popular'

const SHOWN = 10

export function RegionalPopularBooks({ data, libraryName }: { data: RegionalPopular; libraryName: string }) {
  const books = groupBookVolumes(data.books).slice(0, SHOWN)
  const place = regionDisplay(data.regionLabel)
  return (
    <section
      id="regional-popular"
      aria-labelledby="regional-popular-heading"
      className="scroll-mt-20 rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6"
    >
      <h2 id="regional-popular-heading" className="flex items-center gap-2 text-lg font-bold text-foreground">
        <span className="text-xl text-primary">📚</span> {place} 도서관 인기도서
      </h2>
      <p className="mb-4 mt-1 text-sm leading-6 text-muted-foreground">
        {place}의 다른 도서관 {data.libraryCount}곳에서 많이 빌려 간 책입니다. {libraryName} 소장 여부는 책을 눌러 확인하세요.
      </p>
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
