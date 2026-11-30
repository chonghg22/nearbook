import Link from 'next/link'
import Image from 'next/image'

interface Book {
  isbn: string
  title: string
  author?: string
  coverUrl?: string
}

interface Props {
  title: string
  items: Book[]
  viewAllHref?: string
}

export function BookListSection({ title, items, viewAllHref }: Props) {
  if (!items?.length) return null

  return (
    <section className="mx-auto max-w-6xl px-4 py-6 md:px-6">
      <div className="section-head">
        <h2 className="text-xl font-bold text-foreground">{title}</h2>
        {viewAllHref && (
          <Link
            href={viewAllHref}
            className="text-sm font-semibold text-foreground underline decoration-border underline-offset-4 transition-colors duration-150 hover:decoration-primary"
          >
            전체 보기
          </Link>
        )}
      </div>

      <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-4 scrollbar-hide md:mx-0 md:grid md:grid-cols-5 md:gap-x-6 md:gap-y-8 md:overflow-visible md:px-0">
        {items.map((book) => (
          <Link
            key={book.isbn}
            href={`/book/${book.isbn}`}
            className="group w-32 min-w-0 flex-shrink-0 md:w-auto"
          >
            <div className="relative aspect-[2/3] overflow-hidden rounded-sm border border-border bg-canvas-muted">
              {book.coverUrl ? (
                <Image
                  src={book.coverUrl}
                  alt={book.title}
                  fill
                  sizes="(max-width: 768px) 128px, 200px"
                  className="object-cover"
                />
              ) : (
                // 표지가 없을 때: 종이 위에 제목을 조판한 타이포 표지
                <div className="flex h-full w-full flex-col justify-between p-3">
                  <span className="line-clamp-5 text-sm font-bold leading-snug text-foreground [overflow-wrap:anywhere]">
                    {book.title}
                  </span>
                  <span className="line-clamp-2 border-t border-ink-rule pt-2 text-2xs text-muted-foreground">
                    {book.author}
                  </span>
                </div>
              )}
            </div>
            <div className="mt-3">
              <h3 className="line-clamp-2 text-sm font-semibold leading-snug text-foreground underline-offset-4 group-hover:underline group-hover:decoration-primary">
                {book.title}
              </h3>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {book.author}
              </p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}
