import type { Metadata } from 'next'
import Link from 'next/link'
import { buildPageMetadata } from '@/lib/seo/metadata'

// 값이 없는 빌드 인자는 빈 문자열로 들어오므로 ??를 쓰지 않는다.
const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || 'chonghg22@gmail.com'
// 배포일로 맞출 것.
const UPDATED_AT = '2026년 12월 28일'

export const metadata: Metadata = buildPageMetadata({
  path: '/privacy',
  title: '개인정보처리방침',
  description: '우리동네책이 처리하는 개인정보 항목과 보관·파기 기준을 안내합니다.',
})

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-3xl px-4 py-10">
      <header className="mb-8">
        <p className="text-sm text-gray-500">시행일: {UPDATED_AT}</p>
        <h1 className="mt-2 text-3xl font-bold text-gray-900">개인정보처리방침</h1>
        <p className="mt-3 text-gray-600">
          우리동네책은 서비스 제공에 필요한 최소한의 개인정보를 처리합니다.
          이 방침은 웹사이트와 Android·iOS 앱 &lsquo;우리동네책&rsquo;에 함께 적용됩니다.
        </p>
      </header>

      <div className="space-y-8 text-sm leading-7 text-gray-700">
        <section>
          <h2 className="text-lg font-semibold text-gray-900">1. 처리하는 개인정보 항목</h2>
          <p className="mt-2">
            로그인 시 카카오 로그인을 통해 카카오 회원 식별자와 닉네임 정보가 처리되며, 로그인 유지와 로그아웃 처리를 위한 세션 쿠키가 사용됩니다.
            iOS 앱에서 Apple로 로그인하면 Apple 사용자 식별자와 사용자가 제공한 이름, 계정을 삭제할 때 Apple 연결을 끊기 위한 토큰(암호화)을 저장합니다. Apple 이메일 주소는 요청하지 않습니다.
            이전 로그인 방식으로 가입한 계정에는 이메일 주소가 저장되어 있을 수 있습니다.
            위시리스트, 내 도서관 카드, 피드백 작성 내용, 선택 입력한 답변 받을 이메일도 서비스 기능 제공을 위해 저장됩니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">2. 위치 정보, 카메라, 로컬 저장소</h2>
          <p className="mt-2">
            현재 위치 기반 도서관 검색은 사용자가 위치 권한을 허용한 경우에만 동작합니다.
            이때 위도·경도는 주변 도서관·보유 정보 조회와 지도 표시를 위해 우리동네책 서버와 네이버 클라우드(지도)로 전송되며, 회원 정보로 저장하지 않습니다.
          </p>
          <p className="mt-2">
            iOS 앱의 &lsquo;가까운 도서관&rsquo;은 앱을 쓰는 동안에만 위치를 확인합니다. 위도·경도를 소수점 셋째 자리(약 100m)까지 줄여 우리동네책 서버로 보내며, 회원 정보로 저장하지 않습니다. 결과는 Apple 지도에 표시합니다.
            위치를 담은 요청 주소는 아래 3번의 접속 로그에 남을 수 있습니다.
          </p>
          <p className="mt-2">
            카메라는 바코드 인식에만 사용합니다. 영상은 기기 밖으로 보내거나 저장하지 않으며, 인식한 ISBN만 도서 조회와 이용 통계에 사용합니다. iOS 앱에서는 이용 통계에 사용하지 않습니다.
          </p>
          <p className="mt-2">
            선택한 지역·도서관·좌표, 지도 앱 선호값, 방문·도서 조회 횟수, 통계용 익명 식별자 등은 기기의 브라우저 저장소에 저장될 수 있습니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">3. 자동 수집 정보</h2>
          <p className="mt-2">
            서비스 안정성, 보안, 오류 대응을 위해 접속 로그, 요청 URL, IP 주소, 사용자 에이전트, API 사용량 정보가 처리될 수 있습니다.
            로그인, 알림 설정, 오류신고&amp;건의사항 제출 시에는 사용자 에이전트가 함께 저장되며, 오류신고&amp;건의사항에는 작성 페이지 URL도 저장됩니다.
          </p>
          <p className="mt-2">
            이용 통계로 익명 식별자, 방문 화면과 유입 경로, 앱 이용 여부, 검색어, 조회한 도서, 선택한 도서관 등을 우리동네책 서버에 저장합니다. 로그인한 상태에서는 계정과 연결될 수 있습니다.
            방문 통계에는 직접 운영하는 분석 도구(Umami)도 사용합니다.
            iOS 앱에서는 이 이용 통계와 방문 통계를 수집하지 않습니다. 다만 인기 검색어를 보여 주기 위해 누가 검색했는지 없이 검색어와 결과 수는 저장합니다.
          </p>
          <p className="mt-2">
            알림을 켠 경우에는 알림을 보내기 위한 푸시 구독 정보를 저장합니다. iOS 앱에서는 Apple이 발급한 기기 토큰을 로그인 정보와 연결해 저장하며, 앱의 알림 설정에서 끄거나 로그아웃하거나 그 기기에서 다른 계정으로 로그인하면 삭제합니다. 기기 설정에서 알림을 껐다면 다음에 앱을 열 때 삭제합니다. 로그아웃이 서버에 전달되지 않았다면 하루 안에 앱을 다시 열거나 그 기기에서 다시 로그인할 때 삭제하고, 그러지 않으면 로그인이 만료된 뒤 삭제합니다. 로그인이 만료되거나 Apple이 쓸 수 없는 토큰이라고 알리면 다음 알림 작업 때 삭제합니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">4. 개인정보 이용 목적</h2>
          <p className="mt-2">
            개인정보는 로그인 상태 유지, 위시리스트와 내 도서관 관리, 알림 발송, 문의 답변, 오류 확인,
            서비스 악용 방지, 품질 개선 목적에 한해 이용됩니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">5. 보관 기간</h2>
          <p className="mt-2">
            회원 정보와 위시리스트, 내 도서관 등 개인화 데이터는 계정을 삭제할 때까지 보관합니다.
          </p>
          <p className="mt-2">
            계정을 삭제하면 회원 정보와 로그인 연결 정보, 위시리스트, 내 도서관, 알림 설정과 발송 기록, 푸시 알림 구독과 iOS 기기 토큰, 계정과 연결된 이용 기록과 오류신고&amp;건의사항이 삭제됩니다.
            삭제할 때 쓴 기기의 브라우저 저장소에 있는 내 도서관·내 동네와 통계용 익명 식별자도 지웁니다.
            그 밖의 기기 설정과 다른 기기에 저장된 내 도서관·내 동네는 남으며, 브라우저에서 사이트 데이터를 지우면 사라집니다.
          </p>
          <p className="mt-2">
            계정을 삭제하면 카카오나 Apple에 연결 끊기를 요청합니다. 바로 처리되지 않으면 다시 요청하기 위해 카카오 회원 식별자 또는 Apple 사용자 식별자와 암호화한 토큰을 따로 보관하며, 처리되거나 7일이 지난 뒤 삭제합니다.
            Apple 계정을 삭제하거나 Apple 설정에서 우리동네책의 Apple 로그인 사용을 중단했다고 Apple이 알려 오면 우리동네책 계정도 삭제합니다. 사용을 중단한 뒤 다시 Apple로 로그인한 계정은 삭제하지 않습니다.
          </p>
          <p className="mt-2">
            계정과 연결되지 않은 이용 기록과 오류신고&amp;건의사항(로그인하지 않고 보냈거나, 의견을 계정과 연결하기 전에 보낸 것), 검색어 통계는 남습니다.
            서버 접속 기록과 백업, 이미 보낸 알림 메일의 발송 기록도 남을 수 있습니다.
          </p>
          <p className="mt-2">
            새 책 정보 요청 횟수를 제한하기 위한 기록(계정 번호를 되돌릴 수 없게 바꾼 값과 요청 시각)은 계정을 삭제해도 남으며, 지금은 자동 삭제 기간이 없습니다.
          </p>
          <p className="mt-2">
            계정과 연결되지 않은 오류신고&amp;건의사항과 문의 내용은 처리 이력 관리를 위해 필요한 기간 동안 보관할 수 있습니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">6. 제3자 서비스</h2>
          <p className="mt-2">서비스 제공을 위해 아래 외부 서비스를 사용합니다.</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li><strong>카카오</strong>: 로그인, 계정 삭제 때 연결 끊기</li>
            <li><strong>Apple</strong>: iOS 앱의 로그인과 연결 끊기, 알림 전달(기기 토큰, 책 제목과 도서관 이름이 든 알림 내용), 가까운 도서관의 지도 표시</li>
            <li><strong>네이버 클라우드</strong>: 지도 표시</li>
            <li><strong>Cloudflare</strong>: 접속 요청의 전달과 보호</li>
            <li><strong>Resend</strong>: 알림 이메일 발송(이메일 주소와 메일 내용)</li>
            <li><strong>Discord</strong>: 알림 이메일에 스팸 신고가 접수되면 운영 알림에 해당 이메일 주소가 전달됩니다</li>
            <li><strong>웹 푸시 서비스(Google 등 브라우저 제공사)</strong>: 알림 전달</li>
          </ul>
          <p className="mt-2">
            도서 정보와 도서관 정보는 도서관 정보나루, 알라딘 등 외부 데이터 제공처를 통해 조회될 수 있으며, 도서 표지 이미지는 해당 제공처의 서버에서 불러옵니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">7. 개인정보의 제3자 제공</h2>
          <p className="mt-2">
            우리동네책은 법령에 따른 경우 또는 사용자의 별도 동의가 있는 경우를 제외하고 개인정보를 제3자에게 판매하거나 임의 제공하지 않습니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">8. 이용자의 권리</h2>
          <p className="mt-2">
            사용자는 개인정보 열람, 정정, 삭제, 처리 정지를 요청할 수 있습니다.
            계정 삭제는 <Link href="/account-deletion" className="text-primary hover:underline">계정 삭제 안내</Link>에서 할 수 있습니다.
            피드백 등 그 밖의 데이터 삭제가 필요한 경우 아래 연락처로 요청해 주세요.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">9. 만 14세 미만 아동</h2>
          <p className="mt-2">
            만 14세 미만은 우리동네책을 이용할 수 없습니다.
            만 14세 미만의 개인정보와 위치정보는 알고 수집하지 않으며, 수집된 사실을 알게 되면 삭제합니다.
            보호자는 아래 연락처로 삭제를 요청할 수 있습니다.
          </p>
        </section>

        <section>
          <h2 className="text-lg font-semibold text-gray-900">10. 문의처</h2>
          <p className="mt-2">
            개인정보 관련 문의는 아래 이메일로 연락해 주세요.
          </p>
          <p className="mt-2">
            이메일: <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary hover:underline">{CONTACT_EMAIL}</a>
          </p>
        </section>
      </div>
    </article>
  )
}
