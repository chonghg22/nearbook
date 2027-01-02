import { cache } from 'react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import Link from 'next/link'
import { BookCover } from '@/components/book/book-cover'
import { LocationMap } from '@/components/library/location-map'
import { LibraryFavoriteButton } from '@/components/library/library-favorite-button'
import { LibraryHours } from '@/components/library/library-hours'
import { LibrarySiteLink } from '@/components/library/library-site-link'
import { BookCard } from '@/components/book/book-card'
import { serverApiJson } from '@/lib/server-api'
import { parseLibraryList } from '@/lib/map-libraries.mjs'
import { JsonLd } from '@/components/seo/json-ld'
import { buildLibraryJsonLd } from '@/lib/seo/json-ld'
import { buildDetailMetadata, buildPageMetadata } from '@/lib/seo/metadata'
import { splitRegion, type SplitRegion } from '@/lib/seo/region'
import { fetchLibraryDetail, fetchOptionalDetail } from '@/lib/detail-data'
import { CacheNote } from '@/components/cache-note'
import { LibraryBookSearch } from '@/components/library/library-book-search'
import { RegionalPopularBooks } from '@/components/library/regional-popular-books'
import { describeVolumes, groupBookVolumes } from '@/lib/book-series'
import { describePeriod, parseLibraryPopular, parseRegionalPopular, placeNumbers } from '@/lib/library-popular'
import { buildLibraryMeta } from '@/lib/seo/library-metadata'

export const revalidate = 0 // Keep detail errors out of the persistent page cache.

type NearbyLibrary = { id: number; name: string }

/** 시도 전체는 같은 지역이라고 하기에 너무 넓다. 시군구가 없는 세종만 시 전체로 묶는다. */
const hasNeighbours = (region: SplitRegion) => !!region.sigungu || region.sido === '세종특별자치시'

/**
 * 같은 시군구의 다른 도서관. 도서관 상세끼리 이어주는 내부 링크를 만든다.
 * 실패해도 페이지 렌더링에 영향을 주지 않는다.
 */
async function fetchNearbyLibraries(
  region: ReturnType<typeof splitRegion>,
  currentId: number,
): Promise<NearbyLibrary[]> {
  if (!region || !hasNeighbours(region)) return []

  try {
    const query = new URLSearchParams({ sido: region.sido, ...(region.sigungu ? { sigungu: region.sigungu } : {}) })
    const rows = await serverApiJson(`/libraries/by-region?${query}`, parseLibraryList, { timeoutMs: 5000 })
    return (rows ?? []).filter((row) => row.id !== currentId).slice(0, 12)
  } catch {
    return []
  }
}

/**
 * 인기·신착 목록. 메타데이터와 본문이 같은 렌더에서 한 번만 요청하도록 React cache로 묶는다.
 * 인기 순위는 API가 이 도서관의 순위라고 확인해 준 것만 쓴다. 꺼져 있거나 확인되지 않으면 빈 목록이다.
 */
const fetchPopular = cache(async (id: string) =>
  parseLibraryPopular(await fetchOptionalDetail<unknown>(`/libraries/${id}/popular?limit=20`)))

const fetchNewArrivals = cache(async (id: string) => {
  const data = await fetchOptionalDetail<any[]>(`/libraries/${id}/new-arrivals?limit=20`)
  return Array.isArray(data) ? data : []
})

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const [popular, newArrivals] = await Promise.all([fetchPopular(id), fetchNewArrivals(id)])
  return buildDetailMetadata(() => fetchLibraryDetail(id), (lib) => {
    const meta = buildLibraryMeta({
      name: lib.name,
      address: lib.address,
      phone: lib.phone,
      operatingHours: lib.operatingHours,
      hasPopular: popular.books.length > 0,
      hasNewArrivals: newArrivals.length > 0,
    })
    return buildPageMetadata({ path: `/library/${id}`, ...meta })
  })
}

export default async function LibraryPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params

  const library = await fetchLibraryDetail(id)
  if (!library) notFound()
  const region = splitRegion(library.region, library)
  const [ownPopular, newArrivals, trends, nearbyLibraries] = await Promise.all([
    fetchPopular(id),
    fetchNewArrivals(id),
    fetchOptionalDetail<any>(`/libraries/${id}/trends`),
    fetchNearbyLibraries(region, Number(library.id)),
  ])
  // 같은 책의 권차(예: 엉덩이 탐정 1~4권)는 가장 순위가 높은 권 하나로 묶는다.
  const popular = groupBookVolumes(ownPopular.books)
  const places = placeNumbers(popular)
  const period = describePeriod(ownPopular.period)
  const regional = popular.length === 0
    ? parseRegionalPopular(await fetchOptionalDetail<unknown>(`/libraries/${id}/regional-popular?limit=30`))
    : null
  const nextAction = popular.length > 0
    ? { href: '#library-popular', label: '인기도서 보기' }
    : regional ? { href: '#regional-popular', label: '지역 인기도서 보기' } : null

  return (
    <main className="min-h-screen bg-canvas">
      <JsonLd
        data={buildLibraryJsonLd({
          library,
          path: `/library/${id}`,
          breadcrumbs: [
            { name: '홈', path: '/' },
            { name: '우리 동네 도서관', path: '/libraries' },
            { name: library.name, path: `/library/${id}` },
          ],
        })}
      />

      <div className="mx-auto max-w-6xl px-4 py-8 md:py-12">
        {/* 헤더 */}
        <section className="mb-8 overflow-hidden rounded-[2rem] border border-border bg-white p-6 shadow-card md:p-8">
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
            <div className="min-w-0">
              <nav aria-label="위치" className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                <Link href="/libraries" className="text-primary-700 hover:underline">
                  우리 동네 도서관
                </Link>
                <span className="text-subtle-foreground">›</span>
                <Link href="/regions" className="text-primary-700 hover:underline">지역별 도서관</Link>
                {region && (
                  <>
                    <span className="text-subtle-foreground">›</span>
                    <span className="text-muted-foreground">
                      {[region.label, region.sigungu].filter(Boolean).join(' ')}
                    </span>
                  </>
                )}
              </nav>
              <h1 className="text-2xl md:text-3xl font-bold text-foreground mb-3">{library.name}</h1>
              <p className="text-muted-foreground text-sm flex items-start gap-1.5 leading-6">
                <span className="w-1.5 h-1.5 rounded-full bg-primary" />
                {library.address}
              </p>
              <div className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-x-8">
                {library.phone && (
                  <div className="flex justify-between gap-4 rounded-xl bg-gray-50 px-3 py-2 text-xs">
                    <span className="text-subtle-foreground">전화번호</span>
                    <span className="text-right font-medium text-foreground">{library.phone}</span>
                  </div>
                )}
                <LibraryHours hours={library.operatingHours} />
              </div>
            </div>
            <div className="w-full shrink-0 space-y-3 md:w-80">
              <LibraryBookSearch
                library={{ id: Number(library.id), name: library.name, lat: library.lat ?? null, lng: library.lng ?? null }}
              />
              {nextAction && (
                <a
                  href={nextAction.href}
                  className="flex h-11 items-center justify-center whitespace-nowrap rounded-full border border-primary-200 bg-primary-50 px-3 text-[13px] font-semibold text-primary-800 transition-colors hover:bg-primary-100"
                >
                  {nextAction.label}
                </a>
              )}
              {library.homepage && (
                <LibrarySiteLink
                  href={library.homepage}
                  libraryId={String(library.id)}
                  className="flex h-11 items-center justify-center whitespace-nowrap rounded-full border border-border bg-white px-3 text-[13px] font-semibold text-foreground transition-colors hover:border-primary-300 hover:text-primary-700"
                >
                  도서관 홈페이지 ↗
                </LibrarySiteLink>
              )}
            </div>
          </div>
          <div className="mt-5">
            <LibraryFavoriteButton
              libraryId={library.id}
              library={{ id: Number(library.id), name: library.name, lat: library.lat ?? null, lng: library.lng ?? null }}
            />
          </div>
        </section>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-12">
            {popular.length > 0 ? (
              <section id="library-popular" aria-labelledby="library-popular-heading" className="scroll-mt-20 rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
                <h2 id="library-popular-heading" className="text-lg font-bold text-foreground flex items-center gap-2">
                  <span className="text-primary text-xl">🏆</span> 인기도서 TOP {popular.length}
                </h2>
                <p className="mb-4 mt-1 text-sm leading-6 text-muted-foreground">
                  정보나루에 모인 {library.name}의 대출 순위입니다.
                  {period && ` ${period} 빌려 간 책을 셌습니다.`}
                  {!places ? ' 모두 같은 순위라 번호는 적지 않았습니다.'
                    : new Set(places).size < places.length && ' 순위가 같은 책은 같은 번호로 적었습니다.'}
                </p>
                <ol className="grid grid-cols-1 gap-3">
                  {popular.map((book, i) => (
                    <li key={book.isbn} className="relative">
                      {places && (
                        <span className="absolute -left-2 top-1/2 z-10 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-canvas-muted text-[10px] font-bold text-muted-foreground shadow-sm">
                          {places[i]}
                        </span>
                      )}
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
                {/* 7일이 지난 순위는 뒤에서 새로 받으므로 "확인하기 어렵다"는 안내 없이 받은 때만 적는다. */}
                {ownPopular.cacheInfo?.fetchedAt && <CacheNote info={{ fetchedAt: ownPopular.cacheInfo.fetchedAt }} />}
              </section>
            ) : (
            // 확인된 이 도서관의 순위가 없으면 전국 순위는 링크로만 안내한다.
            <section aria-labelledby="library-find-heading" className="rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
              <h2 id="library-find-heading" className="text-lg font-bold text-foreground">
                {library.name}에서 읽을 책 찾기
              </h2>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                위 검색창에서 읽고 싶은 책을 찾으면 이 도서관 기준으로 소장 여부를 확인할 수 있습니다.
              </p>
              <ul className="mt-4 flex flex-wrap gap-2 text-sm">
                <li>
                  <Link href="/popular" className="inline-flex rounded-full border border-border bg-canvas-subtle px-4 py-2 font-medium text-foreground transition hover:border-primary-300 hover:text-primary-700">
                    전국 인기도서
                  </Link>
                </li>
                <li>
                  <Link href="/new-books" className="inline-flex rounded-full border border-border bg-canvas-subtle px-4 py-2 font-medium text-foreground transition hover:border-primary-300 hover:text-primary-700">
                    새로 나온 책
                  </Link>
                </li>
              </ul>
            </section>
            )}

            {regional && <RegionalPopularBooks data={regional} libraryName={library.name} />}

            {/* 신착도서: 자료가 있을 때만 보여준다(대부분 도서관은 아직 신착 자료가 없다). */}
            {newArrivals.length > 0 && (
            <section className="rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
              <h2 className="text-lg font-bold text-foreground mb-4 flex items-center gap-2">
                <span className="text-primary text-xl">✨</span> 새로 들어온 책
              </h2>
              {(
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {newArrivals.map((book: any, i: number) => (
                    <Link
                      key={book.isbn ?? i}
                      href={`/book/${book.isbn}`}
                      className="group"
                    >
                      <div className="aspect-[2/3] relative rounded-lg overflow-hidden border border-border shadow-card group-hover:shadow-card-hover transition-all duration-300">
                        {book.coverUrl ? (
                          <BookCover
                            src={book.coverUrl}
                            alt={book.title}
                            fill
                            className="object-cover group-hover:scale-105 transition-transform duration-500"
                          />
                        ) : (
                          <div className="w-full h-full bg-canvas-muted flex items-center justify-center text-muted-foreground text-xs">
                            표지없음
                          </div>
                        )}
                      </div>
                      <p className="mt-2 text-xs font-semibold text-foreground line-clamp-1 group-hover:text-primary transition-colors">
                        {book.title}
                      </p>
                      <p className="text-[10px] text-muted-foreground truncate">{book.author}</p>
                      {book.registeredAt && (
                        <p className="mt-0.5 text-[10px] text-subtle-foreground">{book.registeredAt} 등록</p>
                      )}
                    </Link>
                  ))}
                </div>
              )}
            </section>
            )}

            {/* 같은 지역 도서관 */}
            {nearbyLibraries.length > 0 && region && (
              <section className="rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
                <h2 className="mb-2 text-lg font-bold text-foreground flex items-center gap-2">
                  <span className="text-primary text-xl">📍</span> {[region.label, region.sigungu].filter(Boolean).join(' ')}의 다른 도서관
                </h2>
                <p className="mb-4 text-sm text-muted-foreground">
                  {library.name}에 원하는 책이 없다면 같은 지역의 다른 도서관도 확인해 보세요.
                </p>
                <ul className="flex flex-wrap gap-2">
                  {nearbyLibraries.map((nearby) => (
                    <li key={nearby.id}>
                      <Link
                        href={`/library/${nearby.id}`}
                        className="inline-flex rounded-full border border-border bg-canvas-subtle px-4 py-2 text-sm font-medium text-foreground transition hover:border-primary-300 hover:text-primary-700"
                      >
                        {nearby.name}
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>

          {/* 사이드바 */}
          <aside className="flex h-full flex-col gap-6 lg:self-stretch">
            <LibraryTrendCard trends={trends} />

            {/* 위치 지도 */}
            {library.lat && library.lng && (
              // 길찾기 목록이 카드 아래로 펼쳐지므로 overflow-hidden을 두지 않는다.
              <section className="flex min-h-[430px] flex-1 flex-col rounded-[1.5rem] border border-border bg-white shadow-card">
                <div className="rounded-t-[1.5rem] px-4 py-3 bg-white border-b border-border">
                  <h3 className="text-sm font-bold text-foreground">🗺 도서관 위치</h3>
                </div>
                <div className="min-h-0 flex-1">
                  <LocationMap library={library} />
                </div>
              </section>
            )}
          </aside>
        </div>
      </div>
    </main>
  )
}

function LibraryTrendCard({ trends }: { trends: any }) {
  const dayRows = trends?.dayOfWeek ?? []
  const hourRows = trends?.hours ?? []
  if (!dayRows.length && !hourRows.length) return null

  const busiestDay = [...dayRows].sort((a: any, b: any) => Number(b.loan) - Number(a.loan))[0]
  const busiestHour = [...hourRows].sort((a: any, b: any) => Number(b.loan) - Number(a.loan))[0]

  return (
    <section className="rounded-2xl border border-border bg-white p-5 shadow-card">
      <h3 className="text-sm font-bold text-foreground">대출·반납 이용 패턴</h3>
      <CacheNote label="요일 자료 확인" info={trends?.cacheInfo?.days} />
      <CacheNote label="시간대 자료 확인" info={trends?.cacheInfo?.hours} />
      <p className="mt-2 text-xs leading-5 text-muted-foreground">
        최근 30일 대출·반납량을 상대 비율로 보여드립니다.
      </p>

      <div className="mt-4 space-y-3">
        {busiestDay && (
          <div className="rounded-lg bg-primary-50 px-3 py-2">
            <p className="text-[11px] text-primary-700">대출이 많은 요일</p>
            <p className="mt-0.5 text-sm font-semibold text-primary-900">
              {formatDayOfWeek(busiestDay.dayOfWeek)} · {Math.round(Number(busiestDay.loan))}%
            </p>
          </div>
        )}
        {busiestHour && (
          <div className="rounded-lg bg-amber-50 px-3 py-2">
            <p className="text-[11px] text-amber-700">대출이 많은 시간대</p>
            <p className="mt-0.5 text-sm font-semibold text-amber-900">
              {formatHour(busiestHour.hour)} · {Math.round(Number(busiestHour.loan))}%
            </p>
          </div>
        )}
      </div>

      {dayRows.length > 0 && (
        <div className="mt-5 space-y-2">
          <p className="text-xs font-semibold text-foreground">요일별 대출 비율</p>
          {dayRows.map((row: any) => (
            <div key={row.dayOfWeek} className="grid grid-cols-[44px_1fr_40px] items-center gap-2 text-[11px]">
              <span className="text-muted-foreground">{formatDayOfWeek(row.dayOfWeek)}</span>
              <div className="h-1.5 overflow-hidden rounded-full bg-gray-100">
                <div
                  className="h-full rounded-full bg-primary-500"
                  style={{ width: `${Math.max(4, Number(row.loan))}%` }}
                />
              </div>
              <span className="text-right text-foreground">{Math.round(Number(row.loan))}%</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function formatDayOfWeek(day: string | null) {
  const map: Record<string, string> = {
    Sunday: '일',
    Monday: '월',
    Tuesday: '화',
    Wednesday: '수',
    Thursday: '목',
    Friday: '금',
    Saturday: '토',
  }
  return day ? map[day] ?? day : '-'
}

function formatHour(hour: string | null) {
  if (!hour) return '-'
  if (hour === '00') return '0~9시'
  if (hour === '20') return '20~23시'
  return `${hour}시`
}
