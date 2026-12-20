# 검색 "정확히 일치하는 책 없음" 안내 — 화면 초안 (2026-12-20)

근거: `growth-candidates-2026-12-20/report.md` 후보 3. 검색어별 클릭 22%(84/374), 3페이지 이상 넘긴 경우 클릭 4/47, 결과 0건 노출 2/861.

## 촬영 방법

- 모바일 390×844, DPR 2, Playwright Chromium. 파일명이 `*-full.png`이면 전체 페이지, 아니면 첫 화면이다.
- 웹: 이 브랜치의 `next dev`. API: 로컬 fixture 서버. 실제 `OramaIndexService`가 fixture 도서 20여 권을 색인한다. DB, 정보나루, 알라딘은 호출하지 않았다. 브라우저에서 localhost 밖으로 나가는 요청과 analytics 전송도 막았다.
- **전(before)**: `origin/main`의 `orama-index.service.ts`와 `search-ranking.ts`로 랭킹했다. 응답에는 새 필드(`exactMatchTotal`, `exactMatch`)가 없다. 새 필드가 없는 응답은 웹이 기존 화면을 그대로 보여준다(단위 테스트로 확인).
- **후(after)**: 이 브랜치의 랭킹과 새 필드를 쓴다.
- 책 제목, 저자, ISBN은 fixture다. 실제 운영 색인 내용이 아니다.

## 파일

| 사례 | 검색어 | 전 | 후 |
|---|---|---|---|
| 일치 없음 | 베네딕트 비밀클럽 | `benedict-before-no-exact.png` | `benedict-after-no-exact.png` |
| 일치 있음 | 베네딕트 비밀클럽 | `benedict-before-exact.png` | `benedict-after-exact.png` |
| 일치 없음 (제목+저자) | 음악의 쓰임 조혜림 | `music-before-no-exact.png` | `music-after-no-exact.png` |
| 일치 있음 (제목+저자) | 음악의 쓰임 조혜림 | `music-before-exact.png` | `music-after-exact.png` |
| 랭킹 변화 | 조혜림 음악 | `author-keyword-before-exact.png` | `author-keyword-after-exact.png` |

"랭킹 변화" 사례에서 기존에는 "조혜림" 한 단어만 맞는 책이 1위였다. 이제는 두 단어가 모두 들어간 책 두 권이 먼저 나오고, 그 아래에 "비슷한 책"이 이어진다.
