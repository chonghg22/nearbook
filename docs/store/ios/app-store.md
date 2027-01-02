# App Store Connect 등록 자료 초안

작성일 2027-01-01. 아직 제출하지 않았다. **[오너]** 는 제출 전에 오너가 확인할 값이고, 빈칸은 확인하지 못한 값이다.

## 1. 앱 정보

| 칸 | 값 |
| --- | --- |
| 이름(30자) | 우리동네책 |
| 부제(30자) | 찾는 책이 동네 도서관에 있는지 확인 |
| 번들 ID | com.near-book.app |
| SKU | [오너] |
| 기본 언어 | 한국어 |
| 주 카테고리 / 보조 카테고리 | 도서 / 참고 |
| 가격 | 무료, 앱 내 구입 없음 |
| 저작권 | [오너] |
| 개인정보처리방침 URL | https://www.near-book.com/privacy |
| 지원 URL | https://www.near-book.com/feedback |
| 마케팅 URL | https://www.near-book.com |
| 암호화 | HTTPS만 사용(면제). `Info.plist`에 넣어 두었다 |
| 다른 사람의 콘텐츠 | 있음. 표지·도서 정보 사용 근거는 [오너] |
| 판매 지역 | 대한민국(추천) [오너] |

이름이 이미 쓰이고 있는지는 App Store Connect에서만 확인할 수 있다.

## 2. 버전 정보 (1.0.0)

### 프로모션 텍스트 (170자)

```
읽고 싶은 책이 우리 동네 공공도서관에 있는지 찾아보세요. 책 뒷면 바코드를 비추거나 제목으로 검색하면 됩니다.
```

### 설명 (4,000자)

```
읽고 싶은 책, 우리 동네 도서관에 있을까요?
우리동네책은 공공도서관의 책 소장 여부와 대출 가능 여부를 찾아보는 앱입니다.

■ 바코드로 찾기
· 책 뒷면의 ISBN 바코드를 비추면 그 책의 도서관 정보를 보여 줍니다
· 바코드가 가려졌으면 ISBN 숫자로 찾을 수 있습니다

■ 가까운 도서관
· 내 위치에서 가까운 공공도서관을 지도와 거리순 목록으로 보여 줍니다
· 위치를 허용하지 않아도 지역을 골라 찾을 수 있습니다
· 운영 시간과 휴관일, 길찾기, 도서관 홈페이지

■ 책 찾기
· 제목, 저자, ISBN 검색
· 인기 대출 도서, 대출 급상승 도서, 분야별 도서, 새로 들어온 책

■ 로그인하면
· 읽고 싶은 책 찜하기
· 자주 가는 도서관 등록
· 찜한 책 대출 알림(원할 때만 켭니다. 내 도서관을 먼저 등록해야 합니다)
Apple이나 카카오로 로그인합니다. 검색과 도서관 확인은 로그인 없이 쓸 수 있습니다.

■ iPad에서는
· 도서관 목록과 상세를 나란히 볼 수 있습니다

■ 알아 두세요
· 소장·대출 정보는 실시간이 아니며 실제와 다를 수 있습니다. 방문하기 전에 도서관에 확인해 주세요.
· 찜한 책 대출 알림은 모든 책을 알려 드리지 않습니다. 확인한 책만 알려 드리며 늦거나 오지 않을 수 있습니다.
· 이 앱에서 대출이나 예약을 접수하지 않습니다.
· 책 화면에서 교보문고·알라딘의 검색 결과로 이동할 수 있습니다. 이 링크로 수수료를 받지 않습니다.

■ 정보 출처
· 도서·도서관·대출 정보: 도서관 정보나루(국립중앙도서관)
· 도서 정보 일부: 알라딘

우리동네책은 개인이 운영하는 서비스이며 정부 기관이나 도서관을 대표하지 않습니다.
```

"개인이 운영하는 서비스"가 사실인지 [오너]가 확인한다.

### 키워드 (100바이트, 93바이트 사용)

```
공공도서관,도서검색,대출가능,바코드,신착도서,인기도서,작은도서관
```

Apple은 낱말마다 두 글자보다 길고, 앱 이름과 겹치지 않게 하라고 한다.

### 스크린샷

- 아이폰은 큰 화면(1320×2868, 1290×2796 또는 1260×2736) 한 벌, 아이패드는 13인치(2064×2752 또는 2048×2732) 한 벌이면 작은 기기에는 줄여서 쓰인다.
- 지금 화면 사진은 아이폰 17(6.3인치)이고 시험 자료가 보여 그대로 쓰지 않는다. 필요한 크기는 바뀔 수 있으니 올릴 때 App Store Connect의 [화면 규격](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications)을 다시 확인한다. 2027년 4월부터 iOS 27.1 SDK로 만든 앱은 iPhone Duo 사진도 필요하다. 웹 앱 모드와 Apple 로그인이 배포된 뒤 큰 기기로 다시 찍는다.
- 책 표지와 네이버 지도를 스토어 그림에 써도 되는지는 확인하지 못했다. 바코드, 가까운 도서관(Apple 지도), 검색 화면을 먼저 쓴다.

## 3. 심사 메모 (App Review Information)

로그인 필요: 예. 아이디와 비밀번호는 App Store Connect에만 적는다. 연락처(이름, 전화, 메일)는 [오너]가 넣는다.

```
우리동네책 (Nearbook) helps people in Korea find out whether a nearby public library has the book they want.

No account is needed for search, barcode scan, book and library details, or nearby libraries. Saved books, My libraries, alerts and account deletion need sign-in.

Native features
- Scan tab: reads the ISBN barcode on the back of a book with the camera. If camera access is declined, type the ISBN instead (for example 9791161571188).
- Libraries tab: nearby public libraries on a map and in a distance-ordered list, asking for location only after you tap "가까운 도서관 찾기". Once allowed, the tab finds nearby libraries when you open it. The service covers Korea only, so outside Korea please choose "지역별 도서관" (by region) or simulate a location in Seoul (37.5665, 126.9780).
- iPad: sidebar and two-column layout.
- Optional push alerts for saved books that can be borrowed. Not every saved book is checked every day, and the app says so. Permission is requested only when the user turns the alert on in 내 정보 > 알림 설정.

Sign in
1. Open 내 정보 (last tab) > 로그인 · 내 책장.
2. Sign in with Apple or Kakao. To use the demo account, tap "심사용 로그인 (Reviewer sign-in)" at the bottom and enter the username and password above.

Delete account: 내 정보 > 계정 삭제.

The app has no ads, no in-app purchases and no tracking. Book and library data come from the National Library of Korea's Data4Library service.
```

알림 범위는 `docs/ios-app-api.md` 4절의 `coverage`에 따라 회원마다 다르다. 그래서 설명에서 모든 찜한 책을 알려 준다고 쓰지 않는다. 알림은 하루 한 번 서버가 확인한 뒤에만 가므로 심사 중에 직접 받아 보기 어렵다. 필요하면 알림 화면 사진이나 영상을 첨부한다.

## 4. 개인정보 답안 (App Privacy)

전제: **앱에서는 이용 통계(자체 이벤트, Umami)를 끈다.** 웹 쪽 변경(PR #84)이 배포된 뒤에 사실이 된다. 추적은 없다. 목적은 모두 "앱 기능"이다. 앱의 `PrivacyInfo.xcprivacy`와 같은 내용이다.

| 항목 | 수집 | 사용자와 연결 | 내용 |
| --- | --- | --- | --- |
| 이름 | 예 | 예 | 카카오 닉네임, Apple이 처음 한 번 주는 이름 |
| 이메일 주소 | 예 | 예 | 오류신고 답변용 메일, 예전 방식으로 가입한 계정의 메일. Apple 메일은 요청하지 않는다 |
| 사용자 ID | 예 | 예 | 카카오·Apple 회원 식별자, 내부 번호 |
| 기기 ID | 예 | 예 | 알림을 켠 기기의 푸시 토큰. 광고 식별자는 쓰지 않는다 |
| 기타 사용자 콘텐츠 | 예 | 예 | 찜한 책과 메모, 내 도서관 |
| 고객 지원 | 예 | 예 | 오류신고·건의사항 |
| 정확한 위치 | 예 | 아니요 | 허용했을 때 주변 도서관을 찾으려고 보낸다. 셋째 자리까지만 보낸다는 말은 웹의 좌표 줄이기가 배포된 뒤에만 쓴다. 회원 정보로 저장하지 않지만 접속 기록에 남을 수 있다 [오너] |
| 검색 기록 | 예 | 아니요 | 검색어를 회원 번호 없이 저장한다(코드로 확인) |

수집하지 않음: 제품 상호작용과 기타 사용 데이터(통계를 끄므로), 구매, 금융, 건강, 연락처, 사진(카메라 영상은 기기 밖으로 나가지 않는다), 충돌 기록, 광고 데이터.

제출 전 확인: 접속 기록(IP, 주소) 보관 기간과 회원 연결 여부. 연결된다면 위치와 검색 기록을 "연결됨"으로 고친다.

## 5. 연령 등급 답안

Apple의 [등급 기준](https://developer.apple.com/help/app-store-connect/reference/app-information/age-ratings-values-and-definitions/)을 읽고 정했다. 책 제목·소개·표지에 나올 수 있는 내용이라 "드물게"로 답한다. 성인 도서를 거르는 기능은 없다.

| 질문 | 답 |
| --- | --- |
| 자녀 보호 기능, 나이 확인 | 아니요 |
| 제한 없는 웹 접근 | 아니요. 주소를 직접 넣을 수 없고, 외부 링크는 정해진 서점·도서관·지도뿐이다(해석) |
| 사용자 제작 콘텐츠 공개, 소셜 미디어, 메시지·채팅 | 아니요 |
| 위치 공유 | 아니요. 다른 사람에게 보이지 않는다 |
| 광고 | 아니요 |
| 비속어나 저속한 유머 | 드물게 |
| 공포 | 드물게 |
| 술·담배·약물 언급 | 드물게 |
| 데이트·교제 | 없음 |
| 의료·치료 정보, 건강 정보 | 없음 [오너] 건강 분야 책 소개를 어떻게 볼지 |
| 선정적이거나 암시적인 내용 | 드물게 |
| 성적 내용이나 노출 | 없음 [오너] 전체 책을 확인한 것은 아니다 |
| 노골적인 성적 내용 | 없음 |
| 만화·판타지 폭력, 현실적 폭력 | 드물게 |
| 오래 이어지는 잔인한 폭력 | 없음 |
| 총기 등 무기 | 드물게 |
| 도박, 모의 도박, 경품 대회, 확률형 상품 | 없음 |

- 예상 결과: 기준표대로면 13+, 대한민국 등급은 App Store Connect에서 확인한다 [오너]. Apple 등급표에서 13+에 해당하는 한국 등급을 찾지 못했고, 아래처럼 16+로 올리면 한국 등급도 달라질 수 있다.
- **16+로 올린다.** 이용약관이 만 14세 미만의 이용을 막는데, Apple은 약관의 나이가 계산된 등급보다 높으면 등급을 올리라고 한다. 13+ 다음이 16+다. Android의 대상 연령(16세 이상)과도 맞는다.
- 어린이용(Made for Kids): 아니요.

## 6. 제출 전에 풀 것

1. App Store Connect에서 앱 만들기, Apple 로그인 키와 APNs 키. 개발자 등록, 번들 ID 등록, Sign in with Apple과 푸시 켜기는 끝났다.
2. PR #84와 웹 앱 모드 배포, 실제 기기에서 Apple 로그인·알림·스캔 확인.
3. 개인정보처리방침에 iOS 앱, Apple 로그인, 알림 토큰을 넣은 판 배포.
4. 위 [오너] 값과 스크린샷.
