import Link from 'next/link'
import { Camera } from 'lucide-react'
import { SearchBar } from '@/components/search/search-bar'
import { LocationBar } from '@/components/location-bar'

type MonthlyKeyword = {
  word: string
  weight: number
}

interface HeroSectionProps {
  monthlyKeywords: MonthlyKeyword[]
}

export function HeroSection({ monthlyKeywords }: HeroSectionProps) {
  return (
    <section className="mx-auto max-w-5xl px-4 pb-12 pt-12 md:px-6 md:pb-16 md:pt-20">
      {/* 한 제목 = 한 색 한 굵기. 이전의 알약+깜빡이 점(아이브로)은 검색창 아래 평문으로 옮겼다. */}
      <h1 className="min-w-0 max-w-3xl text-4xl font-bold text-foreground text-balance [overflow-wrap:break-word] md:text-5xl">
        읽고 싶은 책,
        <br className="md:hidden" /> 우리 동네 도서관에 있나요?
      </h1>

      <p className="mt-5 max-w-2xl text-lg text-gray-700 md:text-xl md:leading-8">
        책 제목만 검색하면 근처 도서관의 보유 여부와 대출 가능성을 확인할 수 있어요.
      </p>

      <div className="mt-8 max-w-2xl space-y-4">
        <SearchBar formLabel="홈 도서 검색" analyticsSource="home" />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <Link
            href="/scan"
            className="inline-flex items-center gap-2 rounded-lg border border-border bg-white px-4 py-2 font-semibold text-foreground transition-colors duration-150 hover:border-gray-500"
          >
            <Camera className="h-4 w-4" aria-hidden="true" /> ISBN 바코드 스캔
          </Link>
          <span className="text-muted-foreground">로그인·GPS 없이도 검색할 수 있어요.</span>
        </div>
        <p className="text-sm text-muted-foreground">전국 1,400+ 공공도서관 통합 검색</p>
        <LocationBar showDescription />
      </div>

      <div className="mt-12 max-w-3xl">
        <h2 className="mb-3 text-sm font-semibold text-foreground">이달의 키워드</h2>
        <div className="flex flex-wrap gap-2">
          {monthlyKeywords.map(({ word }) => (
            <Link key={word} href={`/search?q=${encodeURIComponent(word)}`} className="chip">
              {word}
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
