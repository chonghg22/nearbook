import Image from 'next/image'
import Link from 'next/link'
import { BookOpen } from 'lucide-react'
import { StatusBadge, type Status } from '@/components/ui/status-badge'

interface BookCardProps {
  isbn: string
  title: string
  author: string
  publisher?: string | undefined
  coverUrl?: string | undefined
  availableCount?: number | undefined
  totalCount?: number | undefined
  status?: Status | undefined
  /** 제목 아래 짧은 보조 문구(예: "1·3·4권 함께 인기") */
  note?: string | null | undefined
}

export function BookCard({
  isbn, title, author, publisher,
  coverUrl, availableCount, totalCount, status, note,
}: BookCardProps) {
  const hasCoverUrl = typeof coverUrl === 'string' && coverUrl.trim().length > 0
  const displayCoverUrl = hasCoverUrl ? coverUrl : undefined

  return (
    <Link href={`/book/${isbn}`} className="group block">
      <article className="card-interactive flex gap-3 p-3.5">
        {/* 표지 */}
        <div className="shrink-0 w-[60px] h-[84px] rounded-sm overflow-hidden
                        bg-canvas-muted border border-border/50">
          {displayCoverUrl ? (
            <Image
              src={displayCoverUrl}
              alt={`${title} 표지`}
              width={60} height={84}
              className="object-cover w-full h-full
                         group-hover:scale-[1.03] transition-transform duration-300"
              unoptimized={displayCoverUrl.includes('aladin.co.kr')}
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <BookOpen className="w-5 h-5 text-muted-foreground/40" />
            </div>
          )}
        </div>

        {/* 정보 */}
        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
          <div>
            <p className="text-sm font-semibold text-foreground leading-snug
                          line-clamp-2 text-pretty">
              {title}
            </p>
            <p className="text-xs text-muted-foreground mt-1 truncate">
              {author}
              {publisher && (
                <span className="text-subtle-foreground"> · {publisher}</span>
              )}
            </p>
            {note && (
              <p className="mt-1.5 inline-flex rounded-full bg-primary-50 px-2 py-0.5 text-2xs font-medium text-primary-700">
                {note}
              </p>
            )}
          </div>

          <div className="flex items-center justify-between mt-2">
            {status && <StatusBadge status={status} />}
            {totalCount !== undefined && (
              <span className="text-2xs text-subtle-foreground ml-auto">
                {availableCount}/{totalCount}권
              </span>
            )}
          </div>
        </div>
      </article>
    </Link>
  )
}
