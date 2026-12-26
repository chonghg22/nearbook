import { cache } from 'react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import Link from 'next/link'
import Image from 'next/image'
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
import { splitRegion } from '@/lib/seo/region'
import { fetchLibraryDetail, fetchOptionalDetail } from '@/lib/detail-data'
import { CacheNote } from '@/components/cache-note'
import { LibraryBookSearch } from '@/components/library/library-book-search'
import {
  RegionalPopularBooks,
  parseRegionalPopular,
  regionalHeading,
} from '@/components/library/regional-popular-books'
import { describeVolumes, groupBookVolumes } from '@/lib/book-series'
import { buildLibraryMeta } from '@/lib/seo/library-metadata'

export const revalidate = 0 // Keep detail errors out of the persistent page cache.

type NearbyLibrary = { id: number; name: string }

/**
 * 같은 시군구의 다른 도서관. 도서관 상세끼리 이어주는 내부 링크를 만든다.
 * 실패해도 페이지 렌더링에 영향을 주지 않는다.
 */
async function fetchNearbyLibraries(
  region: ReturnType<typeof splitRegion>,
  currentId: number,
): Promise<NearbyLibrary[]> {
  if (!region?.sigungu) return []

  try {
    const query = new URLSearchParams({ sido: region.sido, sigungu: region.sigungu })
    const rows = await serverApiJson(`/libraries/by-region?${query}`, parseLibraryList, { timeoutMs: 5000 })
    return (rows ?? []).filter((row) => row.id !== currentId).slice(0, 12)
  } catch {
    return []
  }
}

/**
 * 인기·신착 목록. 메타데이터와 본문이 같은 렌더에서 한 번만 요청하도록 React cache로 묶는다.
 * null은 불러오지 못함, []는 자료 없음.
 */
const fetchLibraryLists = cache(async (id: string) => {
  const [popularData, newArrivalData] = await Promise.all([
    fetchOptionalDetail<any[]>(`/libraries/${id}/popular?limit=20`),
    fetchOptionalDetail<any[]>(`/libraries/${id}/new-arrivals?limit=20`),
  ])
  return {
    popularData,
    newArrivalData,
    popular: Array.isArray(popularData) ? popularData : [],
    newArrivals: Array.isArray(newArrivalData) ? newArrivalData : [],
  }
})

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>
}): Promise<Metadata> {
  const { id } = await params
  const lists = await fetchLibraryLists(id)
  return buildDetailMetadata(() => fetchLibraryDetail(id), (lib) => {
    const meta = buildLibraryMeta({
      name: lib.name,
      address: lib.address,
      operatingHours: lib.operatingHours,
      hasPopular: lists.popular.length > 0,
      hasNewArrivals: lists.newArrivals.length > 0,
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
  const [{ popularData, popular: rawPopular, newArrivals }, trendData] = await Promise.all([
    fetchLibraryLists(id),
    fetchOptionalDetail<any>(`/libraries/${id}/trends`),
  ])
  // 같은 책의 권차(예: 엉덩이 탐정 1~4권)는 가장 순위가 높은 권 하나로 묶는다.
  const popular = groupBookVolumes(rawPopular)
  const trends = trendData
  const region = splitRegion(library.region)
  // 목록이 비었을 때만 같은 지역 인기도서를 가져온다. API는 저장된 캐시만 읽는다(정보나루 호출 없음).
  const [nearbyLibraries, regional] = await Promise.all([
    fetchNearbyLibraries(region, Number(library.id)),
    popular.length === 0
      ? fetchOptionalDetail<unknown>(`/libraries/${id}/regional-popular?limit=30`).then(parseRegionalPopular)
      : Promise.resolve(null),
  ])
  const showRegional = Boolean(regional && regional.books.length > 0)
  const nextAction = popular.length > 0
    ? { href: '#library-popular', label: '인기도서 보기' }
    : showRegional && regional
      ? { href: '#regional-popular', label: regional.scope === 'national' ? '전국 인기도서 보기' : '지역 인기도서 보기' }
      : null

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
                      {[region.sido, region.sigungu].filter(Boolean).join(' ')}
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
              {(library.homepage || nextAction) && (
                <div className="grid grid-cols-2 gap-2">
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
                      className={`flex h-11 items-center justify-center whitespace-nowrap rounded-full border border-border bg-white px-3 text-[13px] font-semibold text-foreground transition-colors hover:border-primary-300 hover:text-primary-700 ${nextAction ? '' : 'col-span-2'}`}
                    >
                      도서관 홈페이지 ↗
                    </LibrarySiteLink>
                  )}
                </div>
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
            {/* 인기 대출 도서 */}
            {popular.length > 0 ? (
              <section id="library-popular" className="scroll-mt-20 rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <span className="text-primary text-xl">🏆</span> 인기도서 TOP {Math.min(popular.length, 20)}
                  </h2>
                </div>
                <div className="grid grid-cols-1 gap-3">
                  {popular.map((book: any, i: number) => (
                    <div key={book.isbn ?? i} className="relative">
                      <div className="absolute -left-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-canvas-muted border border-border flex items-center justify-center text-[10px] font-bold text-muted-foreground z-10 shadow-sm">
                        {i + 1}
                      </div>
                      <BookCard
                        isbn={book.isbn}
                        title={book.title}
                        author={book.author}
                        coverUrl={book.coverUrl}
                        note={describeVolumes(book)}
                      />
                    </div>
                  ))}
                </div>
                <CacheNote info={popular[0]?.cacheInfo} />
              </section>
            ) : (
              <section aria-labelledby="library-empty-heading" className="rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
                <h2 id="library-empty-heading" className="text-lg font-bold text-foreground">
                  {library.name}에서 읽을 책 찾기
                </h2>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  {Array.isArray(popularData)
                    ? '이 도서관의 인기 대출 순위 자료가 아직 없습니다.'
                    : '이 도서관의 인기 대출 순위는 지금 준비 중입니다.'}{' '}
                  위 검색창에서 읽고 싶은 책을 찾으면 이 도서관 기준으로 소장 여부를 확인할 수 있습니다.
                </p>
                <ul className="mt-4 flex flex-wrap gap-2 text-sm">
                  {showRegional && regional && (
                    <li>
                      <a href="#regional-popular" className="inline-flex rounded-full border border-border bg-canvas-subtle px-4 py-2 font-medium text-foreground transition hover:border-primary-300 hover:text-primary-700">
                        {regionalHeading(regional)} 보기
                      </a>
                    </li>
                  )}
                  <li>
                    <Link href="/popular" className="inline-flex rounded-full border border-border bg-canvas-subtle px-4 py-2 font-medium text-foreground transition hover:border-primary-300 hover:text-primary-700">
                      전체 인기도서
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

            {showRegional && regional && <RegionalPopularBooks data={regional} libraryName={library.name} />}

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
                          <Image
                            src={book.coverUrl}
                            alt={book.title}
                            fill
                            className="object-cover group-hover:scale-105 transition-transform duration-500"
                          />
                        ) : (
                          <div className="w-full h-full bg-canvas-muted flex items-center justify-center text-subtle-foreground text-xs">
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
            {nearbyLibraries.length > 0 && region?.sigungu && (
              <section className="rounded-[1.5rem] border border-border bg-white p-5 shadow-card md:p-6">
                <h2 className="mb-2 text-lg font-bold text-foreground flex items-center gap-2">
                  <span className="text-primary text-xl">📍</span> {region.sido} {region.sigungu}의 다른 도서관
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
              <section className="flex min-h-[430px] flex-1 flex-col overflow-hidden rounded-[1.5rem] border border-border bg-white shadow-card">
                <div className="px-4 py-3 bg-white border-b border-border">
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
