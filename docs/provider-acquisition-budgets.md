# 정보나루 취득 예산과 공유 캐시

항목27·46의 정보나루 취득 정책이다. 조사 표본의 ISBN 순회와 도서관 부가 조회가 전체 한도를 소진한 뒤, DB 장부로 전체와 용도별 예약을 제한한다.

## 읽기와 취득

- 기본 설정에서 공개 `GET /books/:isbn`과 책 SSR·metadata·미들웨어는 DB 메타데이터만 읽는다. 만료 데이터도 읽을 수 있으며 이 경로는 새 정보나루 메타데이터를 취득하지 않는다. 새로운 ISBN을 계속 바꿔도 외부 메타데이터 예산은0이다. 운영자가 SSR 상한을 명시적으로 올리면 LOW 우선순위로 별도 ssr 예산과 전체 예산 안에서만 취득한다.
- 아직 가져오지 않은 책은 API 409 `BOOK_NOT_ACQUIRED`를 반환한다. 웹 GET과 HEAD는 같은 책 URL에서 200과 `X-Robots-Tag: noindex`를 반환한다. GET 본문에는 ‘도서 정보 준비 중’ 문구, robots noindex 메타 태그, 로그인 사용자의 가져오기 버튼이 있다. 기존 메타데이터가 있는 책과 API 404는 각각 정상 상세와 기존 not-found UI에서 처리한다.
- `/book-request?isbn=...`는 noindex인 조작 화면이다. 화면을 열기만 해서는 취득하지 않는다. 버튼을 누르면 기존 로그인 세션으로 `POST /books/:isbn/acquire`를 호출한다. 계정별3회/분·10회/연속24시간 요청 제한을 DB에서 직렬화한다. 신뢰 헤더·User-Agent·사설IP만으로 허용하지 않는다. 인증은 기존 AuthGuard의 서명/세션 검증을 따른다.
- 명시 취득은 메타데이터만 우선 가져온다. 이후 공개 페이지의 부가 분석은 공유 갱신 예산으로 별도 제한한다. 정상 빈 공급자 응답은900초 저장하며 API404로 구별한다. 장애·quota는503으로 안내하고 부재로 저장하지 않는다.
- KST 05:15에 미취득 채우기 작업이 실행된다. 공개 사이트맵에 실린 책, 저장된 인기 대출 목록, 최근 7일의 상세 화면 조회 순으로 후보를 고른다. ISBN 체크섬을 검증하고, 메타데이터가 있는 ISBN과 최근 실패(2일)·정상 빈 응답(7일) 이력이 있는 ISBN을 건너뛴다. 최근 조회는 기존 분석 이벤트를 사용한다. 공개 ISBN 검색은 cache-only다.

## 공유 캐시 정책

`nearbook.provider_response_cache`는 여러 API 프로세스와 재시작 사이에 공유된다. key는 endpoint와 정렬된 실질 파라미터의 SHA-256이며 우선순위·timeout·로그인·공급자키는 데이터 key에 넣지 않는다. 인증키는 payload나 key에 저장하지 않는다.

| 공급자 endpoint | 정상 캐시 TTL | 사용처 |
|---|---|---|
| `/usageAnalysisList` | 24시간 | 책 부가 분석 |
| `/usageTrend` | 가져온 날부터 KST 7일 | 도서관 상세의 요일별·시간대별 추이 각각 |
| `/loanItemSrchByLib` | 가져온 날부터 KST 7일 | 도서관 상세의 도서관별 인기 순위. 스위치를 켰을 때만 |
| `/loanItemSrch` | 6시간 | 전국·분야별 인기 큐레이션. 전국 순위이므로 도서관별 순위로 쓰지 않는다 |
| `/srchBooks` | 15분 | 명시 취득 동시 합치기·정상 빈 결과. 정상 메타데이터는 별도 book_cache의 기존365일 정책 유지 |

오류 응답·application error·잘못된 docs 형식은 성공 캐시로 저장하지 않는다. 정상 빈 배열은 성공 데이터이며 장애의 빈 배열과 구분한다. 만료된 성공 응답은 갱신 실패·quota·다른 프로세스 갱신 중에도 fallback한다. 성공 데이터가 없으면 일시 실패이며, 도서관 API는 이를503으로 응답해 프런트가 ‘자료 없음’과 구별한다. 분석의 실패 fallback에도 `availability: unavailable`을 포함한다.

API 응답의 `cacheInfo.fetchedAt`은 실제 성공 저장 UTC시각, `cacheInfo.stale`은 TTL 초과 여부다. 도서관 목록 항목·책 분석·추이 응답에 포함하며 UI는 한국 시각과 이전 데이터 안내를 표시한다. 정상 빈 도서관 목록의 취득 시각은 DB에 남지만 현재 배열 응답에는 별도 meta를 추가하지 않는다.

DB lease는40초이며 HTTP timeout 상한30초보다 길다. 도서관별 인기 순위만 timeout 45초, lease 55초다. 같은 키는 한 프로세스만 취득한다. 기존 client의 in-flight map도 유지한다. 다른 프로세스는 stale이 있으면 즉시 반환하고, cold miss는 진행 중인 lease를 최대1초 동안 확인한 뒤 503을 반환한다. 일반 TTL 캐시의 실패와 도서관 상세 예약 거절에는 최대30초 재시도 억제를 DB에 기록한다. lease token으로 늦게 끝난 이전 소유자의 저장을 막는다. 취득 도중 프로세스가 죽어도 기존 예약은 환불하지 않는다.

도서관 상세는 도서관마다 요일별 추이 1개, 시간대별 추이 1개의 공유 키를 쓴다. 도서관별 인기 순위는 스위치를 켰을 때만 도서관마다 1개를 더 쓴다(아래 [도서관별 인기 순위](#도서관별-인기-순위)). `/loanItemSrch`는 정보나루 문서에 `libCode`가 없는 전국 순위 API이므로 도서관 순위로 쓰지 않는다. 신착도서 섹션은 저장된 DB 큐레이션을 읽는다. 상세 키의 공급자 예약과 다음 KST 자정까지의 재호출 억제를 같은 SQL 문에서 기록한다. 공급자 오류나 timeout으로 끝난 키도 해당 KST 일자에 예약을 반복하지 않는다. 한 번도 자료를 받지 못한 상세 키에 공급자가 본문 오류(장부의 422)로 답하면 KST 7일 뒤에 다시 부른다. 공급자 문구를 남기지 않아 자료가 없다는 뜻인지, 인증이나 공급자 한도 문제인지 구별할 수 없으므로 최근 10분 안에 같은 주소의 다른 조회가 성공했을 때만 7일로 늦추고, 아니면 다음 날 다시 부른다. timeout, 5xx, 저장된 자료가 있는 키는 다음 날 다시 부른다. 이용 패턴은 최근 30일 합계라 하루 사이에 크게 달라지지 않으므로 가져온 날부터 7일 동안 쓴다. 그 안에 저장된 기존 추이 행도 그대로 쓰고, 화면에는 실제로 가져온 시각을 표시한다.

상세 캐시 미스는 전체 API 프로세스에서 연속 60초에 최대 3건을 예약한다. 이 제한은 `/usageTrend`, `/loanItemSrchByLib`, `/loanItemSrch`의 일반 갱신 예약도 함께 센다. 상세 전용 설정이 없거나 0이면 KST 하루에 일반 갱신 상한의 절반(내림)까지 상세를 예약하며, 큐레이션의 `/loanItemSrch` 예약도 이 상한에 포함한다. 양수 설정에서는 상세 캐시 미스의 일일 예약을 `library_detail` scope에서 센다. 제한된 상세 요청에 저장된 성공 데이터가 있으면 기존 `stale` 표시를 사용한다. 필요한 데이터가 없으면 API는 기존 503을 반환한다. 요일·시간 데이터 중 필요한 응답을 얻지 못하면 추이 카드는 기존 동작대로 숨겨진다.

성공 캐시는 TTL 만료 후에도 자동 삭제하지 않아 장애 시 기존 데이터를 보존한다. 운영자는 데이터 증가량을 관측해 별도 보관 정책을 결정해야 한다. `payload IS NULL`이고 lease가 없고 retry_after가 하루 이상 지난 실패 placeholder와 30일 지난 요청 제한 이력은 유지보수 시 삭제할 수 있다. 이번 변경에는 자동 삭제·운영 SQL 실행이 없다.

## 일일 예산

기본 전체 한도는 HIGH 500, LOW 475다. 계정 값을 설정하면 HIGH는 설정값을 사용하고, 정보나루가 등록 IP에 공지한 30,000을 최대값으로 적용한다. LOW는 실효 HIGH의 95%를 올림한다. `QuotaService.acquire`의 동일 advisory transaction lock과 같은 INSERT에서 전체와 scope 조건을 함께 검사한다. 실패·timeout·미완료도 예약 1건으로 남고 캐시 hit는 INSERT가 없다. 여러 프로세스·서로 다른 ISBN·서로 다른 endpoint도 동일 일일 예산을 공유한다. 경계는 KST 자정이며 공급자의 실제 초기화 시각과 다른 앱의 동일 키 사용량은 별도로 확인해야 한다. [정보나루 상한 공지](https://www.data4library.kr/noticeV?cn=194)

| 설정 | 시작값 | 범위 |
|---|---:|---|
| `JEONGBONARU_DAILY_LIMIT` | 500 | 양의 정수. 30,000까지 적용하고 초과 설정은 30,000으로 보정한다 |
| `JEONGBONARU_REFRESH_DAILY_LIMIT` | 300 | 일반 갱신, 미취득 채우기, 신착 큐레이션 전용 몫을 합한 하루 예약 상한 |
| `JEONGBONARU_BACKFILL_DAILY_LIMIT` | 50 | refresh 안의 미취득 채우기 몫. 미설정 시 refresh의 1/6(내림), 최대 50이며 0이면 배치를 중지한다 |
| `JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT` | 0 | refresh 안의 03:40 KST 신착 큐레이션 전용 몫. 0이면 기존 일반 갱신 경로를 사용한다 |
| `JEONGBONARU_EXPLICIT_DAILY_LIMIT` | 50 | 로그인 사용자의 명시 메타데이터 취득 하루 예약 상한 |
| `JEONGBONARU_SSR_DAILY_LIMIT` | 0 | 공개 읽기·SSR·metadata·ISBN 검색의 새 메타데이터 취득 상한. 0 유지를 권고 |
| `JEONGBONARU_HOLDINGS_DAILY_LIMIT` | 0 | 책 상세·찜 보유 확인(`bookExist`, 사용자 요청) 전용 몫. refresh와 따로 센다. 0이면 기존처럼 일반 갱신 몫을 쓴다. refresh+explicit+ssr+holdings가 실효 LOW 한도를 넘으면 holdings를 남는 여유까지만 배정한다. KST 시각 h시가 끝날 때까지 최대 ceil(값×(h+1)/24)만 쓸 수 있고 남은 몫은 다음 시간으로 이월된다 |
| `JEONGBONARU_SEARCH_DAILY_LIMIT` | 0 | 방문자가 웹에서 직접 낸 키워드 검색 보충 전용 몫. refresh와 따로 센다. 0이면 직접 낸 검색이 일반 갱신 몫을 쓴다. 링크나 주소로 연 검색은 값과 관계없이 정보나루를 부르지 않는다. 다른 몫을 모두 배정한 뒤 LOW 한도의 남는 여유까지만 적용한다. 자세한 내용은 [검색 전용 몫](#검색-전용-몫) |
| `JEONGBONARU_LIBRARY_POPULAR_ENABLED` | false | 도서관별 인기 순위. 정확히 `true`일 때만 켜진다. 꺼져 있으면 정보나루 호출과 DB 조회가 없고 화면에 순위가 나오지 않는다 |
| `JEONGBONARU_LIBRARY_DETAIL_DAILY_LIMIT` | 0 | 도서관 상세의 요일 및 시간대 추이와 도서관별 인기 순위 전용 몫. 양수이면 refresh+explicit+ssr+holdings를 배정한 뒤 LOW 한도의 남는 여유까지만 적용한다. 여유가 0이면 상세는 캐시에 저장된 응답을 사용할 수 있다. 미설정 또는 0이면 일반 갱신에서 차감하고 그 상한의 절반을 쓴다 |
| `BOOK_BACKFILL_SITEMAP_URL` | 운영 사이트맵 | 배치가 읽을 사이트맵. 실패하면 저장된 인기와 최근 조회 후보를 사용한다 |

scope 상한은 0~30,000 정수이며, 미취득 채우기와 신착의 전용 몫 합계는 refresh 총량 이하다. 계정 상한을 기본값 500보다 올리거나 상세 전용 설정을 켤 때 refresh+explicit+ssr 합계가 LOW를 초과하면 설정을 거부한다. `/naru/status`와 `/operations/status`에서 `defaultLimit`은 미설정 기본값, `accountLimit`은 코드가 허용하는 최대값, `configuredLimit`은 설정값, `limit`은 실효 HIGH다. `limitClamped`는 설정값이 코드 상한으로 보정됐는지 보여준다.

`budgets.refresh`는 `budgets.regularRefresh`, `budgets.backfill`, `budgets.newArrivals`의 합계다. `budgets.explicit`과 `budgets.ssr`도 각각 확인할 수 있다. `budgets.holdings`는 `called`, 적용 `limit`, 설정값 `configured`, 현재 시각까지 풀린 `releasedNow`를 보여준다. `budgets.libraryDetail`은 `called`, `limit`, `configured`, 차감할 `scope`를 보여준다. `budgets.search`는 `called`, `limit`, `configured`를 보여준다. 상세가 일반 몫을 쓰는 동안은 `budgets.libraryDetail.called`가 `budgets.regularRefresh.called`에 포함된다. 기존 예약은 최초 scope에 남고 모든 예약은 계정 한도에 포함된다. 하루 단위 비교가 필요하면 KST 일자 경계에 설정을 전환한다.

일반 갱신에는 도서관·분석 갱신, 정기 큐레이션, 검색 보충, 보유 조회가 포함된다. 단 `JEONGBONARU_HOLDINGS_DAILY_LIMIT`가 0보다 크면 책 상세·찜 화면의 사용자 보유 조회는 `holdings` 몫을 쓰고, 찜 알림 cron·대기 조회 배치의 보유 조회와 보유 색인 `/libSrchByBook`은 계속 일반 갱신을 쓴다. `JEONGBONARU_SEARCH_DAILY_LIMIT`가 0보다 크면 방문자가 직접 낸 키워드 검색 보충은 `search` 몫을 쓴다. 기본 몫은 일반 250, 미취득 50이며 서로 차용하지 않는다. 저장된 큐레이션·메타데이터와 성공 shared cache는 계속 읽을 수 있다. scope 예산이 남아 있어도 전체 LOW/HIGH 한도가 우선한다.

## 새벽 예약 작업 몫

KST 00:00~04:59에는 방문자가 일으킨 일반 갱신 예약을 일반 몫의 70%까지만 받는다(300이면 210). 나머지 30%(내림, 300이면 90)는 예약 작업에 남긴다. 05:00부터는 남은 몫을 방문자도 쓴다. 비율은 `quota-policy.ts`의 `visitorRefreshLimit` 한 곳에서 정하고 따로 설정하지 않는다. 몫의 합, 다른 scope, LOW 한도는 그대로이고 DB 변경은 없다. 일반 몫이 3 이하이면 남기는 수가 0이라 전과 같다.

- **방문자 호출**: 책 분석 `/usageAnalysisList`, 보유 색인 `/libSrchByBook`, 그리고 전용 몫이 0일 때 일반 몫을 쓰는 보유 조회, 검색 보충, 도서관 상세.
- **예약 작업**: 큐레이션, 찜 알림, 대기 조회. 표시가 없는 호출은 예약 작업처럼 일반 몫 전체를 쓸 수 있으므로, 화면이 일으키는 새 호출을 만들 때는 `visitor: true`를 붙인다.
- 견주는 값은 그날의 일반 몫 사용량 전체다. 210을 넘으면 누가 썼는지와 관계없이 방문자 호출이 05시까지 멈춘다.

| KST | 작업 | 쓰는 몫 | 하루 최대 호출 | 이 작업까지의 누계 |
|---|---|---|---:|---:|
| 00:05 | 대기 조회 | 일반 | 0 (지금 대기열에 넣는 코드가 없다) | 0 |
| 03:10 | 대출 순위 | 일반 | 1 | 1 |
| 03:20 | 대출 급상승 | 일반 | 1 | 2 |
| 03:30 (매달 1일) | 이달의 키워드 | 일반 | 1 | 3 |
| 03:35 | 분야별 대출 순위 | 일반 | 21 | 24 |
| 03:40 | 신착 | 신착 전용 | 100 | 24 |
| 04:00 | 찜 확인 | 일반 | 남은 66 | 90 |
| 05:15 | 미취득 채우기 | 미취득 전용 | 50 | 90 |

앞선 작업은 모두 합쳐 24번을 넘지 않으므로 방문자가 밤새 210을 다 써도 04시에 66번이 남는다. 단 `JEONGBONARU_NEW_ARRIVALS_DAILY_LIMIT`가 0이면 03:40 신착이 일반 몫을 쓰고, 빈 응답이 이어지면 찜 확인보다 먼저 다 쓸 수 있다. 이 설정을 0으로 둔 환경에서는 전부터 그랬다. 일반 몫이 150이면 남는 45에서 24를 빼고 21번이 찜 확인에 남는다.

`/naru/status`의 `budgets.regularRefresh.visitorLimitNow`가 지금 시각에 방문자에게 열린 한도다.

## 검색 전용 몫

일반 갱신 몫이 먼저 떨어지면 새 키워드 검색이 정보나루에 묻지 못한다. `JEONGBONARU_SEARCH_DAILY_LIMIT`를 0보다 크게 두면 방문자가 직접 낸 키워드 검색 보충(`/srchBooks`)을 `search` 몫으로 따로 센다. 기본값은 0이고, 이때는 직접 낸 검색이 일반 갱신 몫을 쓴다.

**쓰는 요청**

- 웹이 `X-Nearbook-Direct-Search: 1` 헤더를 붙였고, User-Agent가 `Mozilla/`로 시작하며 알려진 크롤러가 아닌 키워드 검색만 쓴다.
- 그 밖의 검색은 정보나루를 부르지 않고 색인 결과만 보여 준다. 일반 갱신 몫으로도 넘어가지 않는다. 이 규칙은 검색 몫이 0일 때도 같다.
- 헤더는 누구나 붙일 수 있다. 링크를 따라다니는 자동 방문을 거르는 용도이며, 일부러 흉내 내는 요청까지 막지는 못한다. 그때도 몫의 상한은 지켜진다.

| 직접 낸 검색 | 링크로 보는 검색 |
|---|---|
| 첫 화면·머리글·검색 화면의 검색창 | 책 상세의 저자 링크, 다른 판본 찾기 링크 |
| 도서관 상세의 ‘이 도서관에서 책 찾기’, 이용 가이드의 검색창 | 이달의 키워드 링크 |
| 검색 화면의 인기 검색어 버튼, ‘제목만으로 다시 검색’, 검색 유형 바꾸기 | 공유받은 주소, 주소창 입력, 외부 검색 엔진 |
| 검색 화면의 ‘다시 시도’ | |

다음 쪽, 정렬, 새로고침, 뒤로 가기는 처음 검색을 따른다. 웹은 직접 낸 검색을 그 탭의 `sessionStorage`에만 최근 50개까지 기억한다. 주소에는 남기지 않으므로 공유하거나 색인된 주소로 들어온 검색은 링크로 본다. API는 모르는 쿼리 값을 400으로 거절하지만 모르는 헤더는 무시하므로, 웹과 API를 따로 배포해도 오류가 나지 않는다.

공개 ISBN 검색은 직접 냈을 때만 기존 `ssr` 몫을 쓸 수 있고, 링크로 열면 저장된 정보만 읽는다. 미취득 채우기는 `backfill` 몫을 그대로 쓴다.

**몫이 떨어지면** 그날은 일반 갱신 몫으로 넘어가지 않는다. 넘어가면 검색이 몰린 날 다른 화면의 갱신까지 막고, 사용량만 보고 몫이 충분한지 판단할 수 없기 때문이다. 이미 색인된 결과는 그대로 보이고, 결과가 0건이면 다시 시도 안내가 나온다. 링크로 연 검색이 색인에 0건일 때도 정보나루에 확인하지 않았으므로 같은 안내가 나오고, ‘다시 시도’를 누르면 직접 낸 검색이 된다.

**같은 검색의 반복** 검색어와 검색 종류가 같으면 페이지, 정렬, 자동 재확인과 관계없이 한 번만 부른다. 성공은 1시간, 실패는 30초 동안 다시 부르지 않는다. 이 기록은 API를 재시작하면 사라지지만, 성공 응답은 DB 공유 캐시에 15분 남는다.

**켜는 방법**

1. LOW 한도에 여유가 있는지 계산한다. `refresh + explicit + ssr + holdings + library_detail + search`가 LOW 한도(`JEONGBONARU_DAILY_LIMIT`의 95%, 올림) 이하여야 한다. 모자라면 `JEONGBONARU_DAILY_LIMIT`를 함께 올린다.
2. `JEONGBONARU_SEARCH_DAILY_LIMIT`를 설정하고 API를 재시작한다.
3. `/naru/status`의 `budgets.search`에서 `limit`과 `configured`가 같은지 본다. `limit`이 더 작으면 여유가 모자라 잘린 것이고, 시작 로그에 `Search budget exceeds remaining LOW headroom`이 남는다. 다른 몫은 줄지 않는다. 0까지 잘리면 일반 갱신 몫을 쓴다. 음수나 정수가 아닌 값은 다른 몫과 같이 설정 오류로 처리해 정보나루 호출을 모두 막는다.

**끄는 방법** 값을 0으로 바꾸거나 지우고 API를 재시작한다. 이미 쓴 기록은 `search`에 남고 계정 한도에 계속 포함된다. DB 변경은 없다.

**켠 뒤 볼 숫자**

| 볼 것 | 어디서 | 판단 |
|---|---|---|
| 검색 몫 사용량 | `/naru/status`의 `budgets.search.called` | 자주 `limit`에 닿으면 몫이나 반복 검색을 살핀다 |
| 한도로 막힌 검색 | API 로그의 `정보나루 키워드 검색 실패` 가운데 `QuotaBlockedError`. 이 줄에는 검색어가 있으니 밖으로 옮기지 않는다 | 켜기 전보다 줄어야 한다 |
| 빈 화면으로 끝난 검색 | `search_request_completed` 이벤트의 `outcome = enrichment_failed` | 켜기 전과 비교한다. 색인에 0건인 링크 검색도 여기에 들어간다 |
| 정보나루의 429 | `api_usage`의 `status_code = 429`(`acquisition_scope`별) | 생기면 끈다 |
| 다른 몫 | `budgets.regularRefresh`, `holdings`, `libraryDetail` | `limit`이 켜기 전과 같아야 한다 |

## 도서관별 인기 순위

`JEONGBONARU_LIBRARY_POPULAR_ENABLED=true`이면 도서관 상세가 `/loanItemSrchByLib?libCode=&startDt=&pageNo=1&pageSize=50`의 저장된 응답을 읽는다. `startDt`는 부르는 날(KST)의 석 달 전이고, 기간은 `library-popular.service.ts`의 `RANKING_MONTHS` 한 곳에서 정한다. `endDt`를 비우면 정보나루가 조회 전날로 채운다. 정보나루는 이 조회에 대출 건수를 주지 않는다.

- 저장 키에는 날짜 대신 개월 수(`months`)를 넣는다. 시작일이 날마다 바뀌어도 7일 동안 같은 응답을 쓰고, 개월 수를 바꾸면 다른 키가 되어 기간이 다른 목록이 섞이지 않는다.
- 화면의 기간은 응답의 `request.startDt`와 `request.endDt`로 적는다. 정보나루가 보낸 날짜를 바꿔 적용하기도 하므로(2014-01-01을 보내면 2016-01-01로 답했다) 우리가 보낸 값은 쓰지 않는다. 값이 없으면 기간을 적지 않는다.
- 화면은 정보나루를 기다리지 않는다. 저장된 응답이 없으면 순위 없이 바로 답하고 뒤에서 받아 다음 방문부터 보여 준다. 7일이 지난 응답은 새로 받는 동안 계속 보여 준다.
- 석 달 조회는 27초가 걸린 적이 있어 timeout을 45초로 둔다. 60초 3건 제한 때문에 동시에 열린 호출은 최대 3개이고, 기다리는 동안 DB 연결을 잡지 않는다.
- 자료를 한 번도 받지 못한 도서관이 timeout, 5xx, 429로 계속 실패하면 다시 부르는 간격을 1일, 1일, 2일, 4일, 7일로 늘린다. 이미 자료가 있는 도서관은 다음 날 다시 부른다. 본문 오류(422)는 위의 7일 규칙을 따른다.
- 정보나루가 200으로 답했지만 도서관 이름이나 목록이 없거나 도서관 번호가 다르면(형식 오류) 저장하지 않고 처음부터 7일 뒤에 다시 부른다. 이미 자료가 있는 도서관도 같고, 그동안 전에 받은 순위를 보여 준다. 응답이 JSON이 아니거나 `response`가 없으면 점검 화면일 수 있으므로 5xx와 같게 다룬다.
- 형식 오류는 `api_usage.status_code`에 500 대신 `490`으로 적는다. 정보나루가 보낸 HTTP 상태가 아니라 우리가 정한 값이다. 로그에는 `status=490 fields=libNm`처럼 쓸 수 없는 칸의 이름만 남기고 값은 남기지 않는다. 번호가 다른 경우는 `request.libCode(mismatch)`로 적는다. 서버 실패율은 429와 500 이상만 센다.
- 이 주소가 timeout, 5xx, 429로 연속 3번 실패하면 API 프로세스가 30분 동안 부르지 않는다. 쉬는 동안의 조회는 예약 전에 끝나므로 한도를 쓰지 않는다. 30분 뒤 첫 조회가 또 실패하면 다시 쉰다.

순위는 아래를 모두 통과할 때만 화면에 나온다. 통과하지 못하면 스위치를 끈 것과 같은 화면이다.

1. 응답에 도서관 이름(`libNm`)과 목록(`docs`)이 있고, 응답의 `request.libCode`가 요청한 번호와 같다. 도서관 이름은 바뀔 수 있으므로 우리 이름과 달라도 숨기지 않는다. 다만 `libNm`이 우리 DB의 다른 도서관 이름과 글자 그대로 같으면 숨긴다.
2. 쓸 수 있는 책이 5권 이상이다.
3. 상위 20권이 저장된 전국 순위와 80% 이상 겹치지 않는다.
4. 저장된 다른 도서관 목록과 80% 이상 겹치지 않고, 견줄 다른 도서관이 2곳 이상 있다. 겹치면 두 곳 모두 숨긴다.

1·3·4에 걸리면 이유마다 하루 한 번 경고 로그와 Discord 경고를 남기고, 처음 걸린 도서관 번호를 적는다. API를 다시 시작하면 그날 한 번 더 나갈 수 있다. `GET /libraries/popular-status`는 켠 뒤 저장된 목록 수와 판정별 도서관 수를 집계로만 보여 준다. `misnamed`는 우리가 아는 다른 도서관의 이름으로 온 목록이다. `national`이나 `duplicate`가 많으면 정보나루가 `libCode`를 적용하지 않는다는 뜻이므로 스위치를 끈다.

지역 인기도서는 같은 시군구의 다른 도서관 중 3곳 이상이면서 절반 이상이 위 확인을 통과했을 때만, 그 도서관에 자기 순위가 없는 화면에 나온다. 저장된 목록만 합치며 정보나루를 부르지 않는다.

예전 `/loanItemSrch` 응답은 캐시 키가 달라 이 기능에서 읽히지 않는다. API 응답의 `basis: "library"`가 없으면 웹은 목록을 버리므로 웹과 API의 배포 순서와 관계없이 전국 목록이 도서관 순위로 나오지 않는다.

## 크롤러

`GET /books/:isbn/holdings`와 `/with-libraries`는 User-Agent가 알려진 크롤러·자동화 도구(Googlebot, bingbot, Yeti, Daumoa, HeadlessChrome, curl 등, `common/http/crawler.ts`)이면 캐시만 읽는다. 캐시에 없으면 공급자를 호출하지 않고 해당 도서관을 `unknown`(reason `quota`)으로 돌려준다. 미소장으로 바꾸지 않는다. User-Agent가 없으면 사람으로 본다(Next `/api` rewrite가 헤더를 잃어도 전원 캐시 전용이 되지 않게). api의 `/robots.txt`는 `/books/*/holdings`, `/books/*/with-libraries`, `/me/`, `/naru/`를 Disallow한다. Cloudflare 관리형 content-signal 블록은 이 파일 앞에 붙는다. www의 robots.txt는 이미 `/api/`를 막는다.

## 공개 프록시와 우회 경로

`/naru/*` 테스트 프록시의 공급자 호출 handler는 guard에서404로 비활성화한다. `/naru/status`만 전체/범주 장부를 읽고 공급자를 호출하지 않는다. 운영용 비밀 기본값·공개 키·신뢰 헤더 우회는 추가하지 않았다. 저장소 앱은 `/naru/*` 호출에 의존하지 않으며 서비스와 client를 직접 사용한다. 이 경로를 쓰던 저장소 밖의 도구는 작동하지 않으므로 운영 전 의존성 확인이 필요하다.

책 `/with-libraries`는 메타데이터 읽기가 성공한 후에만 보유/제휴를 조회한다. 공개 `/analysis`도 저장된 메타데이터가 없는 ISBN의 취득을 시작하지 않는다. 키워드 정보나루 검색 보충·보유 API·큐레이션은 용도별 몫과 실효 계정 상한 안에서 호출된다. 알라딘은 OpenAPI가 2026-10-30에 끝나 더 이상 호출하지 않는다.

## 항목 27 최초 반영 기록

아래는 2026-11-26 최초 반영 당시의 절차다. 항목 46에는 마이그레이션이나 권한 변경이 필요 없다.

1. PR 체크·리뷰 완료 뒤 오너가 merge·운영 반영을 별도로 승인한다. 이 PR 자체로 배포하지 않았다.
2. 기존 DB 백업·backend 역할 권한을 확인한 뒤 **API 코드 배포 전에** `packages/db/src/migrations/0012_provider_acquisition.sql`을 적용한다. 기존 마이그레이션처럼 수동 SQL 파일이며 앱 startup에서 실행하지 않는다. 새 nullable scope 열과 두 테이블·인덱스·RLS를 추가한다. 직접 브라우저/anon 권한은 주지 않고 backend 역할만 사용한다.
3. 환경 설정(기본100/50)을 확인하고 API 다음 web을 반영한다. 구 API는 추가 열/테이블이 있어도 동작한다. 새 web이 구 API를 먼저 만나면 명시 조작이404일 수 있으므로 이 순서를 지킨다. 서버/워크플로 파일은 이 PR에서 수정하지 않는다.
4. `/naru/status` 범주 사용량과 캐시된 정상 책200, 미취득 책503·조작 링크, 로그인 POST, 프록시404를 제한 점검한다. 실제 공급자 사용을 일으키는 POST는 별도 운영 검증 예산 안에서만 수행한다.
5. 문제 발생 시 이전 web/API 이미지로 되돌린다. 추가 스키마는 호환되므로 즉시 삭제하지 않는다. 단, 이전 API로 되돌리면 옛 자동 취득과 공개 프록시가 다시 열릴 수 있다. 이 비용 위험을 알고 rollback 여부를 결정해야 한다. 장부·캐시를 초기화하거나500을 증액해 회복시키지 않는다.

이 변경만으로 Cloudflare301, 요청자 IP/UA 규명, Search Console 수정 검증·색인 정상화를 완료했다고 보지 않는다. 항목17·18·19의 미완료 상태는 유지한다.

## 격리 검증

- `NEARBOOK_QUOTA_TEST_DATABASE_URL`은 **localhost의 `nearbook_quota_test`**만 허용한다. 전용 빈 PostgreSQL DB에 대해 `pnpm --filter @nearbook/api exec jest --runInBand`를 실행하면 실제 SQL 예약 경쟁·일 경계·프로세스 간 lease/재시작·stale/오류 구분을 검증한다. 이 테스트는 해당 DB의 fixture 테이블을 초기화하므로 다른 DB URL을 허용하지 않는다. 라이브 공급자는 fake 함수로 대체한다.
- 위 환경 변수가 없으면 PostgreSQL 통합 suite는 명시적으로 skip한다. 기존 CI workflow는 변경하지 않았으므로 SQL 동시성 검증은 로컬 격리 DB 실행 결과와 CI의 일반 단위 테스트 결과를 구분해서 읽어야 한다.
- Web 단위 테스트는 `pnpm --filter @nearbook/web test`, 프로덕션 번들 브라우저 검증은 `pnpm --filter @nearbook/web test:e2e`다. E2E는 loopback fixture API와 브라우저를 사용한다. 미취득 GET/HEAD 200·noindex, 명시 조작 후 정상 책 200, 기존 not-found·일시 장애 및 검색·보유·로그인 회귀를 확인한다.
- 일반 `pnpm build`는 기존 정적 홈 목록 생성 때문에 기본 API URL을 읽는다. 운영을 호출하지 않는 빌드 검증은 로컬 fixture를 시작하고 `INTERNAL_API_URL=http://127.0.0.1:4101`, `NEXT_PUBLIC_API_BASE_URL=/api`, `APP_ENV=test`를 설정해서 수행한다. 새 ISBN을 운영에 보내거나 한도를 강제로 바꾸는 검증은 사용하지 않는다.
