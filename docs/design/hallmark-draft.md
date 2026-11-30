# 우리동네책 UI 개편 초안 — 디자인 기준 (hallmark 초안)

상태: **초안, 오너 확인 전 미적용.** 브랜치 `design/hallmark-draft` 에서만 작업한다. 머지·배포하지 않는다.

## 0. 출처와 사용 범위

- 기준 도구: [Nutlope/hallmark](https://github.com/Nutlope/hallmark) v2.0.0 (commit `04977e1`, 2026-11-11). 작업공간 밖 임시 디렉터리에 받아 지시문(`SKILL.md`, `references/redesign.md`, `flow.md § App screens`, `themes/ink.md`)만 참고했다. 전역 설치·플러그인 등록은 하지 않았다.
- 실행한 스크립트: `theme.mjs deal` (로컬 계산만, 로그·salt 파일은 작업공간 밖 임시 디렉터리에 씀) 1회.
- 실행하지 않은 스크립트와 이유:
  - `install.mjs`, `install-hook.mjs`: 홈 디렉터리(`~/.claude/settings.json` 등)에 전역 설치·훅 등록 → 시스템 변경.
  - `imagegen.mjs`: `TOGETHER_API_KEY` 를 읽어 api.together.xyz 로 전송 → 비밀값 접근 + 외부 전송.
  - `theme.mjs photos --save`: Wikimedia 에서 사진 다운로드 → 외부 호출(이 초안은 사진을 쓰지 않음).
  - `capture.mjs`, `sloplint --render`: 전역 puppeteer/Chrome 탐색(`npm root -g`). 대신 저장소에 이미 있는 Playwright 로 직접 캡처했다.
- hallmark 판정: **redesign · restyle 깊이** (`references/redesign.md`). 레이아웃·콘텐츠·배선(링크, 폼, 핸들러, 분석 이벤트, API 호출)은 그대로 두고, 시스템(색·타이포·면·컨트롤·상태 표시)과 일부 컴포지션(카드 → 괘선 목록)만 바꾼다. 서비스 화면이 대부분 "작업하는 화면"이라 `App screens` 규칙(밀도, 절제된 색, 상태 4종)을 따른다.
- 테마: deal 결과 3개(Ink / Formwork / Vellum) 중 **Ink** 선택. 이유: "흰 종이, 색 없는 검정, 괘선과 상태 알약, '있음'을 뜻하는 단 하나의 색" — 도서관 소장·대출 가능 여부를 보여 주는 서비스와 정확히 맞는다. 키워드에도 library, borrow, catalogue 가 있다.
- 브랜드는 유지: Ink 의 청록 대신 **기존 브랜드 딥그린 `#2F704F`** 를 "단 하나의 색"으로 쓰고, 한글이 필요하므로 Epilogue 대신 **기존 Pretendard** 를 유지한다.

## 1. 원칙 (한 줄씩)

1. 초록은 상태다: "대출 가능 / 지금 이용할 수 있음", 주요 행동 버튼, 포커스 링에만 쓴다. 초록 배경 면·초록 본문 글자는 쓰지 않는다.
2. 종이는 평평하다: 쉬고 있는 카드에 그림자를 주지 않는다. 그림자는 메뉴·다이얼로그처럼 떠 있는 것에만.
3. 목록은 괘선이다: 카드 그리드 대신, 진한 1px 잉크 괘선으로 시작하고 옅은 괘선으로 행을 나눈다.
4. 장식은 뺀다: 제목의 이모지, 깜빡이는 점, 대문자·자간 늘린 라벨, hover 때 카드 들썩임을 없앤다.
5. 한 제목 = 한 색 한 굵기: 제목 안 일부만 초록으로 칠하지 않는다.
6. 글은 그대로: 기능 문구·고지·면책·출처 문구는 고치지 않는다. 제목의 이모지만 뺀다.

## 2. 디자인 토큰

정의 위치: `apps/web/app/globals.css` (`:root` CSS 변수, shadcn 호환 HSL) + `apps/web/tailwind.config.ts` (Tailwind 색 이름). 기존 토큰 이름은 그대로 두고 값만 바꿔, 다른 화면도 같은 시스템을 상속한다.

### 2.1 색

| 역할 | 토큰 (Tailwind) | 이전 | 초안 | 쓰임 |
| --- | --- | --- | --- | --- |
| 종이 | `canvas` | `#FAF9F6` 크림 | `#FCFCFA` 거의 흰색 | 페이지 바탕 |
| 종이 2 | `canvas-subtle` | `#F4F2EE` | `#F5F5F2` | 우물(well), 띠 |
| 종이 3 | `canvas-muted` | `#EDEBE6` | `#EDEDEA` | 표지 없음 자리, 비활성 |
| 잉크 | `foreground` | `#1C1917` 따뜻한 검정 | `#161616` 무채색 | 제목, 이름 |
| 잉크 2 | `gray-700` | Tailwind 쿨그레이 | `#3A3A3A` 무채색 | 본문 |
| 흐림 | `muted-foreground` | `#78716C` | `#5E5E5E` | 보조 글 (흰 바탕 대비 6.3:1) |
| 옅음 | `subtle-foreground` | `#A8A29E` | `#7A7A7A` | 메타 (4.4:1 → 큰 글/보조만) |
| 괘선 | `border` | `#E5E2DC` | `#E2E2DE` | 행 구분 |
| 강한 괘선 | `ink-rule` (신규) | — | `#161616` | 목록·섹션 첫 줄 |
| 상태색 | `primary` | `#2F704F` | `#2F704F` (유지) | 대출 가능, 주 버튼, 포커스 |
| 상태색 옅음 | `primary-50` / `primary-900` | — | `#EAF4EE` / `#193B2D` | "대출 가능" 알약 바탕/글자 |

- `gray-*` 전체를 무채색 계단으로 덮어써 코드 곳곳의 `text-gray-500` 등이 쿨블루 톤을 띠지 않게 한다.
- 상태 알약 (`StatusBadge`):
  - 대출 가능 = 옅은 초록 바탕 + 진초록 글자 (유일한 색)
  - 대출 불가 = 잉크 1px 외곽선 + 잉크 글자 (주황 없음)
  - 미소장 / 소장 없음 = 괘선색 외곽선 + 흐린 글자
  - 확인 불가 = 점선 외곽선 + 흐린 글자 (미소장과 구분)
  - 색 점(dot)은 없앤다. 상태는 항상 글자로 읽힌다(색만으로 구분하지 않음).
- 경고(이전 조회 결과 등)는 기존 호박색 글자 유지 — 기능 상태 문구이므로.

### 2.2 타이포

- 글꼴: Pretendard 한 벌 (`@fontsource/pretendard` 로컬 번들). CDN `@import` 는 그대로 둔다(초안에서 로딩 경로는 바꾸지 않음).
- 단계 (비율 약 1.2, 앱 화면 규칙):

| 단계 | 크기/행간 | 굵기 | 쓰임 |
| --- | --- | --- | --- |
| display | 36→48px / 1.08, 자간 -0.035em | 700 | 홈 첫 제목만 |
| h1 | 28→32px / 1.15, -0.025em | 700 | 화면 제목 (책 제목, 도서관 찾기) |
| h2 | 20px / 1.3, -0.015em | 700 | 섹션 제목 |
| h3 | 16px / 1.4 | 600 | 행 이름 (책·도서관 이름) |
| body | 16px / 1.6 | 400 | 본문 |
| small | 14px / 1.55 | 400 | 보조 설명 |
| meta | 12–13px / 1.5 | 400 | 출처·시각·ISBN |

- 제목(h1–h3)은 `word-break: keep-all` 로 어절 단위로만 줄바꿈한다(모바일에서 "있나/요?" 같은 끊김 방지).
- 라벨·표 머리·태그: 본문체, 한 단계 작게, 자간 그대로, 대문자 변환 없음.
- 숫자(대출 횟수, 거리): `tabular-nums`.

### 2.3 간격

- 4px 기본 단위. 자주 쓰는 값: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64.
- 섹션 사이 48px(모바일 40px), 섹션 제목과 내용 사이 16px, 목록 행 안쪽 상하 14–16px.
- 컨테이너: 읽는 화면 `max-w-5xl`(1024px), 목록·지도 화면 `max-w-6xl`(1152px). 1920px 에서도 폭은 고정하고 여백만 커진다.
- 좌우 여백: 모바일 16px, 태블릿 이상 24px.

### 2.4 면·모서리·그림자

- 모서리: 컨트롤·입력·우물 10px(`rounded-lg`, 이전 14px), 책 표지 6px(`rounded-sm`), 태그 알약 999px. 같은 중첩 단계는 같은 반경.
- 그림자: `shadow-card` = 없음(평평). `shadow-card-md` 는 떠 있는 요소에만.
- 우물(well): `canvas-subtle` 바탕 + 1px `border`. 우물 안에 카드 넣지 않음(card-in-card 금지).

### 2.5 컴포넌트 규칙

| 컴포넌트 | 규칙 |
| --- | --- |
| 섹션 머리 | h2 + 오른쪽 "전체 보기" 링크. 아래 1px 잉크 괘선. 이모지 없음. |
| 괘선 목록 | `border-t border-ink-rule` 로 시작, 행마다 `border-b border-border`. 행 = 이름(600) · 한 줄 설명 · 끝에 상태 알약/거리. |
| 책 표지 | 2:3, 6px 모서리, 1px 괘선. 표지 없으면 종이3 바탕에 제목을 세로 여백 두고 조판(타이포 표지). |
| 주 버튼 | 초록 바탕 + 흰 글자, 10px, 600. 한 화면에 주 버튼 스타일 하나. |
| 보조 버튼 | 흰 바탕 + 1px 괘선 + 잉크 글자. |
| 선택 알약(반경 5/10/20km, 보기 방식) | 선택 = 잉크 채움, 비선택 = 괘선 외곽선. (초록은 "있음" 전용이라 선택 상태에 쓰지 않음) |
| 키워드 칩 | 괘선 외곽선 알약, hover 시 잉크 외곽선. |
| 상태 알약 | 2.1 참고. |
| 포커스 | 2px 초록 외곽선, 2px 간격, 즉시 표시(전환 없음). |
| 움직임 | 색·밑줄 전환만(`transition-colors`, 150ms). 크기·위치 애니메이션, hover 들썩임, 펄스 없음. `prefers-reduced-motion` 에서 스켈레톤 펄스 정지. |

## 3. 주요 화면 레이아웃 원칙

### 홈 `/`
- 첫 화면(1280×800)에 제목 한 줄, 설명 한 문장, 검색창이 모두 보인다.
- "전국 1,400+ 공공도서관 통합 검색" 알약+깜빡이 점(아이브로) → 검색창 아래의 평문 한 줄로 이동. 문구는 그대로.
- 이달의 키워드: 대문자·자간 라벨 + 📚 → 평문 소제목. 칩은 괘선 알약.
- 주변 도서관: 지도 + 오른쪽 목록을 카드 더미 → 괘선 목록, 거리는 오른쪽 정렬 숫자.
- 책 목록 3개: 이모지 제목 → 괘선 섹션 머리. 표지 그리드 유지(PC 5열, 모바일 가로 스크롤). 표지 없음 자리는 타이포 표지.

### 지도 / 도서관 목록 `/libraries`
- 머리말·필터 바·지도/목록 분할 구조 유지.
- 보기 전환(목록/지도/분할) → 하나로 묶인 세그먼트 컨트롤, 선택 = 잉크.
- "도서관 둘러보기" 카드 그리드 → 괘선 목록(2–3열 유지, 카드 테두리·그림자 제거).
- 서비스 지역: 카드 → 우물 하나에 정의 목록.

### 책 상세 `/book/[isbn]`
- 제목·저자·출판 정보 왼쪽, "도서 정보" 우물 오른쪽 구조 유지.
- 보유 현황이 이 화면의 서명(signature): 요약 숫자 한 줄 + 도서관 행. 도서관 카드는 평평한 괘선 칸, 상태 알약 2.1 규칙.
- 반경 선택 알약은 선택 = 잉크.
- 이용 분석: 📊·🛒 등 이모지 제거, 그림자 카드 → 괘선 블록. 대출 추이 막대는 초록 유지(데이터 = 이용).

### 검색 결과 `/search`
- 검색창·필터·결과·페이지네이션 순서 유지.
- 결과 카드 묶음 → 괘선 목록 행(표지 · 제목 · 저자/출판사 · ISBN).
- 빈 결과의 😔, 📷 이모지 제거(문구는 유지).

## 4. 바꾸지 않은 것

- 데이터·API·라우트·쿼리스트링·분석 이벤트·폼 이름·`id`·`data-testid`·접근성 역할(`role="status"` 등).
- 고지·면책·출처·한도 안내 문구.
- 홈·책 상세·검색·도서관 목록 외 화면의 레이아웃(토큰 변경으로 색·그림자만 함께 바뀜).

## 5. 열려 있는 결정 (오너 확인 필요)

1. "대출 불가"를 주황 → 잉크 외곽선으로 바꾸는 것(초록 = 유일한 색 원칙). 주황 경고색을 유지하고 싶다면 이 항목만 되돌린다.
2. 크림 바탕 → 거의 흰 종이. 따뜻한 "책 페이지" 느낌을 유지하고 싶다면 `canvas` 값만 되돌린다.
3. 토큰을 전역에 적용하면 4개 외 화면(마이페이지, 카테고리 등)도 색·그림자가 같이 바뀐다. 적용 시 해당 화면 회귀 캡처를 별도로 한다.

## 6. 캡처 방법 (재현용)

- 저장소의 Playwright 와 고정 mock API(127.0.0.1:4101, GET 전용, 쓰기 요청은 405) 로 프로덕션 빌드를 로컬에서 띄워 캡처했다. 정보나루·운영 API·운영 DB 호출 없음. 브라우저는 127.0.0.1 외 모든 요청(지도 SDK, 광고, 분석, CDN)을 차단했다.
- 그래서 지도 영역은 "지도를 불러오지 못했습니다" 상태로 보이고, 표지는 mock 데이터에 표지 URL 이 없어 "표지 없음" 디자인으로 보인다. 전/후 모두 같은 조건이다.
- 폭: PC 1440×900, 모바일 390×844(@2x). 전체 페이지 캡처.
- 파일: `docs/design/hallmark-draft/screenshots/{home,libraries,book,search}-{pc,mobile}-{before,after}.png`

재현 명령(작업공간 루트 기준, mock API 와 `next start` 를 127.0.0.1:3100 에 띄운 뒤):

```sh
node docs/design/hallmark-draft/capture/mock-api.mjs   # 고정 데이터, GET 전용
PW_FROM=$PWD/apps/web/package.json node docs/design/hallmark-draft/capture/shoot.mjs docs/design/hallmark-draft/screenshots after
```

## 7. 오너 확인용 — 화면별 전/후

| 화면 | 한 줄 요약 | PC 전 / 후 | 모바일 전 / 후 |
| --- | --- | --- | --- |
| 홈 | 제목을 한 색으로, 깜빡이 알약·이모지·대문자 라벨을 빼고, 주변 도서관을 괘선 목록·책 목록을 괘선 머리+타이포 표지로 바꿈 | [전](hallmark-draft/screenshots/home-pc-before.png) / [후](hallmark-draft/screenshots/home-pc-after.png) | [전](hallmark-draft/screenshots/home-mobile-before.png) / [후](hallmark-draft/screenshots/home-mobile-after.png) |
| 지도/도서관 목록 | 보기 전환을 하나의 세그먼트 컨트롤(선택=잉크)로, 도서관 카드 그리드와 서비스 지역 카드를 괘선 목록으로 바꿈 | [전](hallmark-draft/screenshots/libraries-pc-before.png) / [후](hallmark-draft/screenshots/libraries-pc-after.png) | [전](hallmark-draft/screenshots/libraries-mobile-before.png) / [후](hallmark-draft/screenshots/libraries-mobile-after.png) |
| 책 상세 | 이모지 제목을 괘선 섹션 머리로, 상태 알약을 "초록=대출 가능, 나머지=외곽선"으로, 분석 카드의 그림자를 괘선 블록으로 바꿈 | [전](hallmark-draft/screenshots/book-pc-before.png) / [후](hallmark-draft/screenshots/book-pc-after.png) | [전](hallmark-draft/screenshots/book-mobile-before.png) / [후](hallmark-draft/screenshots/book-mobile-after.png) |
| 검색 결과 | 결과 카드 묶음을 잉크 괘선으로 시작하는 목록 행으로, 빈 결과의 이모지를 빼고 필터·페이지 선택을 잉크로 바꿈 | [전](hallmark-draft/screenshots/search-pc-before.png) / [후](hallmark-draft/screenshots/search-pc-after.png) | [전](hallmark-draft/screenshots/search-mobile-before.png) / [후](hallmark-draft/screenshots/search-mobile-after.png) |

공통: 크림 바탕 → 거의 흰 종이, 따뜻한 검정·쿨그레이 → 무채색 잉크·회색, 쉬는 카드 그림자 제거, 검색창 알약 → 10px 사각, 제목 어절 단위 줄바꿈.

검증: `tsc --noEmit` 통과, `next lint` 경고 0, `vitest` 44 파일 444 테스트 통과, 프로덕션 빌드 컴파일 성공(Windows 로컬에서는 standalone 복사 단계의 symlink 권한 오류만 발생 — 변경 전 main 에서도 같음, CI/Docker(Linux)와 무관).
