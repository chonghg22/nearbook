import type { Metadata } from 'next'
import Link from 'next/link'
import { SavedPlaceText } from '@/components/layout/saved-place-text'
import { JsonLd } from '@/components/seo/json-ld'
import { buildFaqJsonLd } from '@/lib/seo/json-ld'
import { buildPageMetadata } from '@/lib/seo/metadata'

const PAGE_PATH = '/qna'
// 제목·설명은 origin/main의 f6a6d31에서 정한 문구를 따른다. 네비게이션 라벨과도 일치한다.
const PAGE_TITLE = '자주 묻는 질문'

export const metadata: Metadata = buildPageMetadata({
  path: PAGE_PATH,
  title: PAGE_TITLE,
  description: '우리동네책의 예약 가능 여부, 데이터 정확도, 위치 권한, 서점 링크 안내',
})

/**
 * FAQPage 구조화 데이터는 이 배열 하나만 보고 만든다.
 * 화면에 보이는 질문·답변과 JSON-LD가 어긋나면 리치 결과 위반이 된다.
 */
const QNA_ITEMS = [
  {
    question: '우리동네책에서 도서관 예약까지 할 수 있나요?',
    answer: '아니요. 우리동네책은 공공도서관의 책 보유 여부와 대출 가능성을 확인하는 정보 서비스입니다. 실제 예약, 대출, 상호대차 신청은 각 도서관 홈페이지나 도서관 공식 앱에서 진행해야 합니다.',
  },
  {
    question: '대출 가능 정보는 실시간인가요?',
    answer: '도서관 정보나루와 각 도서관 제공 데이터를 기반으로 보여드리지만, 데이터 갱신 지연이나 도서관 현장 처리 상황에 따라 실제 상태와 다를 수 있습니다. 방문 전에는 해당 도서관에서 최종 확인해 주세요.',
  },
  {
    question: '검색 결과에 원하는 책이 보이지 않아요.',
    answer: '책 제목 전체 대신 일부 단어, 저자명, ISBN으로 다시 검색해 보세요. 외부 데이터 반영 시점에 따라 일부 책은 늦게 표시될 수 있습니다.',
  },
  {
    question: '도서관 위치나 소장 정보가 실제와 달라요.',
    answer: '도서관 시스템 변경, 외부 데이터 갱신 지연, 위치 정보 오류가 원인일 수 있습니다. 오류신고&건의사항 페이지에서 책 제목, 도서관명, 잘못된 내용을 함께 알려주시면 확인하겠습니다.',
  },
  {
    question: '위치 권한은 왜 필요한가요?',
    answer: '현재 위치에서 가까운 도서관을 거리순으로 보여드리기 위해 사용합니다. 위치 권한은 선택 사항이며, 거부해도 지역별 도서관이나 검색 기능은 계속 사용할 수 있습니다.',
  },
  {
    question: '로그인하지 않아도 사용할 수 있나요?',
    answer: '책 검색, 책 상세, 도서관 정보 확인은 로그인 없이 사용할 수 있습니다. 내 도서관이나 내 동네도 로그인 없이 정할 수 있고, 이때는 지금 쓰는 브라우저에만 저장됩니다. 위시리스트, 계정에 도서관을 등록하는 즐겨찾기와 기본 도서관, 찜한 책 알림, 아직 준비되지 않은 책 정보 가져오기는 로그인이 필요합니다.',
  },
  {
    question: '책 화면의 서점 링크는 광고인가요?',
    answer: '아니요. 교보문고와 알라딘에서 그 책을 검색하는 일반 링크입니다. 이 링크로 책을 사도 우리동네책이 받는 수수료는 없습니다.',
  },
  {
    question: '위시리스트 알림은 어떤 기준으로 오나요?',
    answer: '계정에 등록한 기본 도서관과 위시리스트에 담은 책을 기준으로 대출 가능성이 확인될 때 묶음 알림을 보냅니다. 로그인 없이 이 브라우저에만 정한 내 도서관은 알림에 쓰지 않습니다. 발송 시점 이후 실제 재고가 변동될 수 있으므로 도서관에서 최종 확인해 주세요.',
  },
  {
    question: '서비스 개선 의견은 어디로 보내면 되나요?',
    answer: '고객센터의 오류신고&건의사항 페이지에서 보내주세요. 데이터 오류, 사용성 문제, 기능 제안을 모두 받고 있습니다.',
  },
]

export default function QnaPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-8">
      <JsonLd data={buildFaqJsonLd({ path: PAGE_PATH, items: QNA_ITEMS })} />

      <header className="mb-8">
        <h1 className="text-2xl font-bold">{PAGE_TITLE}</h1>
        <p className="mt-2 text-gray-600">
          도서관 데이터, 대출 가능성, 위치 권한, 서점 링크에 대해 자주 묻는 내용을 정리했습니다.
        </p>
      </header>

      <div className="divide-y rounded-lg border bg-white">
        {QNA_ITEMS.map((item) => (
          <section key={item.question} className="px-4 py-5">
            <h2 className="font-semibold text-gray-900">Q. {item.question}</h2>
            <p className="mt-2 text-sm leading-6 text-gray-600">A. <SavedPlaceText>{item.answer}</SavedPlaceText></p>
          </section>
        ))}
      </div>

      <p className="mt-8 text-sm leading-7 text-gray-600">
        국립중앙도서관 검색과 국가전자도서관 원문 이용 방법은{' '}
        <Link href="/guides" className="font-semibold text-primary-700 hover:underline">도서관 이용 가이드</Link>에서 확인하세요.
      </p>
      <p className="mt-8 text-sm text-gray-600">
        찾는 답이 없다면{' '}
        <Link href="/feedback" className="font-semibold text-primary-700 hover:underline">
          오류신고&건의사항
        </Link>
        으로 알려주세요.
      </p>
    </article>
  )
}
