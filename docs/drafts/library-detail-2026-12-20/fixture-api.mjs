// 스크린샷 전용 로컬 API 대역. 운영 API·정보나루를 전혀 호출하지 않는다.
// 도서관 기본 정보는 운영 공개 GET(/libraries/:id, DB 조회)에서 본 값을 그대로 옮겼고,
// 책 목록은 2026-12-20 조사 보고서의 관찰(빈 목록 / 권차 중복)을 재현한 가짜 데이터다.
import http from 'node:http'

const icheon = {
  id: 141029, name: '이천시립도서관', address: '경기도 이천시 설봉로81번길 50', region: '경기도 이천시',
  lat: 37.2868263, lng: 127.4368133, phone: '031-644-4351', homepage: 'http://www.icheonlib.go.kr/',
  operatingHours: { text: '08:00 ~ 23:00', closed: '매주 월요일 / 법정공휴일' }, type: null,
}
const mudeung = {
  id: 124003, name: '광주광역시립무등도서관', address: '광주광역시 북구 면앙로 130', region: '광주광역시 북구',
  lat: 35.1765283, lng: 126.9253482, phone: '062-613-7753', homepage: 'https://citylib.gwangju.go.kr/main',
  operatingHours: {
    text: '종합자료실 09:00~22:00(주말 17:00), 어린이실 09:00~18:00(주말 17:00), 열람실 07:00~22:00',
    closed: '매월 둘째주, 넷째주 월요일 / 관공서 공휴일, 도서관 사정으로 관장이 지정한 날',
  }, type: null,
}
const cacheInfo = { fetchedAt: '2026-12-20T00:40:00.000Z', stale: false }
const b = (n, title, author) => ({ isbn: `97911${String(n).padStart(8, '0')}`, title, author, publisher: null, coverUrl: null, loanCount: 100 - n, cacheInfo })

const mudeungPopular = [
  b(1, '엉덩이 탐정. 4, 엉덩이 탐정과 수수께끼의 이웃집 사람', '트롤'),
  b(2, '흔한남매. 12', '흔한남매 원작'),
  b(3, '엉덩이 탐정. 1, 뿡뿡 보물찾기', '트롤'),
  b(4, '흔한남매. 13', '흔한남매 원작'),
  b(5, '엉덩이 탐정. 3, 엉덩이 탐정과 진짜 범인', '트롤'),
  b(6, '소년이 온다 :한강 장편소설', '한강'),
  b(7, '흔한남매. 11', '흔한남매 원작'),
  b(8, '엉덩이 탐정. 2, 사라진 보석', '트롤'),
  b(9, '흔한남매. 10', '흔한남매 원작'),
  b(10, '아몬드 :손원평 장편소설', '손원평'),
  b(11, '나미야 잡화점의 기적 :히가시노 게이고 장편소설', '히가시노 게이고'),
  b(12, '불편한 편의점 :김호연 장편소설', '김호연'),
]
const regionalIcheon = {
  scope: 'sigungu', regionLabel: '경기도 이천시', libraryCount: 4, fetchedAt: '2026-12-19T23:50:00.000Z',
  books: [
    b(21, '흔한남매. 13', '흔한남매 원작'), b(22, '흔한남매. 12', '흔한남매 원작'),
    b(23, '소년이 온다 :한강 장편소설', '한강'), b(24, '불편한 편의점 :김호연 장편소설', '김호연'),
    b(25, '마법천자문. 60', '스튜디오 시리얼'), b(26, '세이노의 가르침', '세이노'),
    b(27, '도둑맞은 집중력', '요한 하리'), b(28, '트렌드 코리아 2027', '김난도 외'),
    b(29, '용선생 만화 한국사. 1', '사회평론'), b(30, '작별하지 않는다 :한강 장편소설', '한강'),
    b(31, '어린 왕자', '생텍쥐페리'), b(32, '홍학의 자리 :정해연 장편소설', '정해연'),
  ].map(({ cacheInfo: _c, ...book }, i) => ({ ...book, libraryCount: 4 - Math.floor(i / 4) })),
}
const nearby = (base, names) => names.map((name, i) => ({ ...base, id: base.id + 100 + i, name }))

function send(res, body, status = 200) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

http.createServer((req, res) => {
  const { pathname: path } = new URL(req.url, 'http://fixture')
  if (path === '/__health') return send(res, { ok: true })
  if (path === '/libraries/141029') return send(res, { data: icheon })
  if (path === '/libraries/124003') return send(res, { data: mudeung })
  // 이천: 진입 1위 사례. 인기도서 503(잠시 불러올 수 없음), 신착 없음.
  if (path === '/libraries/141029/popular') return send(res, { message: 'unavailable' }, 503)
  if (path === '/libraries/141029/regional-popular') return send(res, { data: regionalIcheon })
  // 무등: 인기도서는 있으나 권차 중복.
  if (path === '/libraries/124003/popular') return send(res, { data: mudeungPopular })
  if (path === '/libraries/by-region') {
    const url = new URL(req.url, 'http://fixture')
    return url.searchParams.get('sigungu') === '이천시'
      ? send(res, { data: nearby(icheon, ['이천시립마장도서관', '이천시립청미도서관', '이천시립효양도서관', '이천시립부발도서관']) })
      : send(res, { data: nearby(mudeung, ['광주광역시립일곡도서관', '북구립운암도서관', '북구립양산도서관']) })
  }
  if (req.method === 'GET') return send(res, { data: [] })
  return send(res, { ok: true })
}).listen(4102, '127.0.0.1')
