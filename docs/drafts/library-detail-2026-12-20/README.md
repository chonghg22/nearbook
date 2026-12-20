# 도서관 상세 다음 행동 초안 (2026-12-20)

근거: growth-candidates-2026-12-20 보고서 후보 2(도서관 상세 진입 64%가 빈 목록, 이탈 86%, 책 이동 2/268).

## 스크린샷 (390px 모바일, 로컬 next dev + 로컬 API 대역)

| 경우 | 전 | 후 |
|---|---|---|
| 목록 빈 경우(이천시립도서관, 인기도서 503·신착 없음) 첫 화면 | before-empty-first-screen.png | after-empty-first-screen.png |
| 목록 빈 경우 전체 | before-empty-full.png | after-empty-full.png |
| 목록 있는 경우(광주무등, 권차 중복) 첫 화면 | before-list-first-screen.png | after-list-first-screen.png |
| 목록 있는 경우 전체 | before-list-full.png | after-list-full.png |

- 도서관 기본 정보(이름·주소·전화·운영시간·휴관일)는 운영 공개 GET `/libraries/:id`(DB 조회) 값이다.
- 책 목록은 보고서 관찰을 재현한 가짜 데이터다(`fixture-api.mjs`). 표지가 없어 회색 자리표시로 보인다.
- 지도는 지도 키 없이 실행해 "지도를 불러오지 못했습니다"로 보인다(운영과 다름, 이번 변경과 무관).
- 정보나루·운영 API의 책 목록 엔드포인트는 호출하지 않았다.

## 재현

```sh
node docs/drafts/library-detail-2026-12-20/fixture-api.mjs   # 127.0.0.1:4102
# apps/web에서 INTERNAL_API_URL=http://127.0.0.1:4102 NEXT_PUBLIC_API_BASE_URL=/api APP_ENV=test 로 next dev -p 3101
node docs/drafts/library-detail-2026-12-20/capture.mjs after   # 또는 before (origin/main 코드)
```

## 제안만(이번 범위 밖)

- 검색 유입이 많은 도서관(진입 상위 30곳)부터 인기도서 캐시를 남는 예산으로 채우는 스케줄 조정. 채워지면 이 화면은 자동으로 "인기도서" 목록과 메타로 바뀐다.
