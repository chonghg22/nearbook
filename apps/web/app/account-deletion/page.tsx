import type { Metadata } from 'next'
import Link from 'next/link'
import { DELETED_ITEMS } from '@/lib/account-deletion'
import { buildPageMetadata } from '@/lib/seo/metadata'

// 값이 없는 빌드 인자는 빈 문자열로 들어오므로 ??를 쓰지 않는다.
const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'chonghg22@gmail.com'
// Google Play에 등록한 개발자 이름과 같아야 한다.
const OPERATOR_NAME = process.env.NEXT_PUBLIC_OPERATOR_NAME || 'Jack Laps'

export const metadata: Metadata = buildPageMetadata({
  path: '/account-deletion',
  title: '계정 삭제 안내',
  description: '우리동네책 계정과 데이터를 삭제하는 방법, 삭제되는 정보와 남는 정보를 안내합니다.',
})

const KEPT_ITEMS = [
  {
    title: '계정과 연결되지 않은 이용 기록',
    body: '계정 정보 없이 브라우저마다 만든 임의 번호로만 저장되어 누구의 기록인지 구분하지 않습니다. 로그인 전이나 로그아웃한 뒤, 로그인 확인이 잠시 끊긴 사이의 기록이 여기에 해당합니다. 계정을 삭제하면 그 브라우저의 임의 번호도 버립니다.',
  },
  {
    title: '계정과 연결되지 않은 오류신고·건의',
    body: '로그인하지 않고 보냈거나, 의견을 계정과 연결하기 전에 보낸 것입니다. 예전에는 로그인하고 보낸 의견도 계정과 연결하지 않았습니다. 어느 계정에서 보냈는지 알 수 없어 남으며, 위 문의 메일로 보낸 내용을 알려 주면 삭제를 요청할 수 있습니다.',
  },
  {
    title: '검색어 통계',
    body: '누가 검색했는지 없이 검색어와 결과 수만 저장합니다. 인기 검색어를 보여 주는 데 씁니다.',
  },
  {
    title: '새 책 정보 요청 횟수 기록',
    body: '로그인하고 새 책 정보를 요청했다면, 계정 번호를 되돌릴 수 없게 바꾼 값(해시)과 요청 시각이 남습니다. 너무 잦은 요청을 막는 데 쓰며 지금은 자동으로 지워지지 않습니다. 닉네임이나 요청한 책은 들어 있지 않고, 계정을 삭제하면 원래 계정 번호도 지워집니다.',
  },
  {
    title: '서버 접속 기록과 백업',
    body: '보안과 장애 복구를 위한 것으로, 삭제 전 내용이 한동안 남을 수 있습니다.',
  },
  {
    title: '이미 보낸 알림 메일',
    body: '받은 메일함과 메일 발송 업체의 발송 기록에 남을 수 있습니다.',
  },
  {
    title: '스팸 신고 알림',
    body: '알림 메일을 스팸으로 신고한 적이 있다면, 그때 운영자에게 보낸 알림(Discord)에 이메일 주소가 남을 수 있습니다. 발송 문제를 확인하는 데 씁니다.',
  },
  {
    title: '기기에 저장된 설정',
    body: '길찾기에 쓸 지도 앱, 방문 횟수, 홈 화면 추가 안내를 닫은 기록은 서버가 아니라 기기에 있어 남습니다. 내 도서관과 내 동네는 계정을 삭제한 기기에서만 지워집니다. 다른 기기에 저장했거나 메일로 삭제를 요청했다면 그 기기에 남습니다. 브라우저에서 사이트 데이터를 지우면 모두 사라집니다.',
  },
]

export default function AccountDeletionPage() {
  const mailto = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('[우리동네책] 계정 삭제 요청')}`

  return (
    <article className="mx-auto max-w-3xl px-4 py-10">
      <header className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900">계정 삭제 안내</h1>
        <p className="mt-3 text-gray-600">
          우리동네책 앱과 웹사이트의 계정과 데이터를 삭제하는 방법입니다.
        </p>
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm text-gray-600">
          <dt className="font-medium text-gray-900">앱 이름</dt>
          <dd>우리동네책</dd>
          <dt className="font-medium text-gray-900">개발자</dt>
          <dd>{OPERATOR_NAME}</dd>
        </dl>
      </header>

      <div className="space-y-8 text-sm leading-7 text-gray-700">
        <section>
          <h2 className="text-lg font-semibold text-gray-900">1. 직접 삭제하기</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5">
            <li>앱이나 웹사이트에서 로그인합니다. iOS 앱에서 Apple로 가입했다면 iOS 앱에서 로그인해 주세요.</li>
            <li>오른쪽 위 내 계정 단추를 눌러 &lsquo;계정 삭제&rsquo;를 고릅니다. iOS 앱에서는 &lsquo;내 정보&rsquo; 탭에 있습니다.</li>
            <li>삭제되는 내용을 확인하고 &lsquo;계정 삭제&rsquo;를 누르면 바로 삭제됩니다.</li>
          </ol>
          <Link
            href="/me/delete-account"
            prefetch={false}
            className="mt-4 inline-flex rounded-full bg-primary px-5 py-2.5 text-sm font-semibold text-white hover:bg-primary-700"
          >
            계정 삭제하러 가기
          </Link>
          <p className="mt-3">앱을 지우거나 로그아웃하는 것만으로는 계정이 삭제되지 않습니다.</p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">2. 로그인할 수 없을 때</h2>
          <p className="mt-2">
            <a href={mailto} className="break-all text-primary-700 hover:underline">{CONTACT_EMAIL}</a>로 계정 삭제를 요청해 주세요.
            앱을 다시 설치하지 않아도 됩니다. 계정을 찾을 수 있도록 로그인 방법과 닉네임, 저장한 책이나 도서관을 적어 주세요.
            비밀번호는 보내지 마세요.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">3. 삭제되는 것</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {DELETED_ITEMS.map((item) => <li key={item}>{item}</li>)}
          </ul>
          <p className="mt-2">
            삭제한 정보는 되돌릴 수 없습니다. 같은 계정으로 다시 로그인하면 빈 새 계정이 만들어집니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">4. 남는 것과 그 이유</h2>
          <dl className="mt-2 space-y-3">
            {KEPT_ITEMS.map((item) => (
              <div key={item.title}>
                <dt className="font-medium text-gray-900">{item.title}</dt>
                <dd>{item.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="kakao">
          <h2 className="text-lg font-semibold text-gray-900">5. 카카오·Apple 연결 끊기</h2>
          <p className="mt-2">
            계정을 삭제하면 카카오나 Apple에 연결 끊기를 요청합니다. 바로 처리되지 않으면 약 7일 동안 다시 요청합니다. 이때 요청에 필요한
            카카오 회원 식별자 또는 Apple 사용자 식별자와 암호화한 Apple 토큰을 따로 보관하며, 처리되거나 7일이 지난 뒤 삭제합니다. 그 뒤에도 연결된 서비스 목록에 우리동네책이 남아 있으면 아래에서 직접 끊어 주세요.
          </p>
          <p className="mt-2 font-medium text-gray-900">
            카카오톡 설정 → 카카오계정 → 연결된 서비스 관리 → 외부 서비스 → 우리동네책 → 연결 끊기
          </p>
          <p className="mt-2 font-medium text-gray-900">
            iPhone·iPad 설정 → 내 이름 → 로그인 및 보안 → Apple로 로그인 → 우리동네책 → 삭제
          </p>
          <p className="mt-2">
            메뉴 이름은 버전에 따라 다를 수 있습니다. 카카오에서 연결만 끊으면 우리동네책 계정은 삭제되지 않습니다. Apple에서 연결을 끊으면 Apple이 알려 온 뒤 우리동네책 계정도 삭제됩니다. 그 전에 다시 Apple로 로그인하면 계정은 남습니다.
          </p>
        </section>

        <p>
          개인정보를 다루는 기준은{' '}
          <Link href="/privacy" className="font-semibold text-primary-700 hover:underline">개인정보처리방침</Link>에서 확인하세요.
        </p>
      </div>
    </article>
  )
}
