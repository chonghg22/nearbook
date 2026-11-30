// Local fixed-data API double for design screenshots. No upstream calls, no writes.
import { createServer } from 'node:http'
const books = [
  ['9791161571195', '소년이 온다', '한강 (지은이)', '창비', 2014],
  ['9788936434120', '채식주의자', '한강 (지은이)', '창비', 2007],
  ['9788954651134', '바깥은 여름', '김애란 (지은이)', '문학동네', 2017],
  ['9791161571188', '불편한 편의점', '김호연 (지은이)', '나무옆의자', 2021],
  ['9788936456788', '아몬드', '손원평 (지은이)', '창비', 2017],
  ['9788972756194', '나미야 잡화점의 기적', '히가시노 게이고 (지은이), 양윤옥 (옮긴이)', '현대문학', 2012],
  ['9791168473690', '세이노의 가르침', '세이노 (지은이)', '데이원', 2023],
  ['9788996991342', '미움받을 용기', '기시미 이치로 (지은이)', '인플루엔셜', 2014],
  ['9788932917245', '개미 1', '베르나르 베르베르 (지은이)', '열린책들', 2001],
  ['9788937460449', '작별하지 않는다', '한강 (지은이)', '문학동네', 2021],
].map(([isbn, title, author, publisher, publishedYear]) => ({ isbn, title, author, publisher, coverUrl: null, publishedYear }))
const base = { lat: 37.5665, lng: 126.978, phone: null, homepage: 'https://library.example.test/',
  operatingHours: { text: '평일 09:00~18:00', closed: '매주 월요일' } }
const libs = [
  ['남산도서관', '서울특별시 용산구 소월로 109', '서울특별시 용산구'],
  ['중구립손기정도서관', '서울특별시 중구 손기정로 101', '서울특별시 중구'],
  ['종로도서관', '서울특별시 종로구 사직로9길 15-14', '서울특별시 종로구'],
  ['정독도서관', '서울특별시 종로구 북촌로5길 48', '서울특별시 종로구'],
  ['서대문도서관', '서울특별시 서대문구 모래내로 412', '서울특별시 서대문구'],
  ['용산도서관', '서울특별시 용산구 두텁바위로 160', '서울특별시 용산구'],
  ['마포중앙도서관', '서울특별시 마포구 성산로 128', '서울특별시 마포구'],
  ['어린이도서관', '서울특별시 종로구 사직로9길 7', '서울특별시 종로구'],
].map(([name, address, region], i) => ({ ...base, id: 111314 + i, name, address, region,
  lat: base.lat + (i % 3) * 0.006 - 0.006, lng: base.lng + (i % 4) * 0.007 - 0.01, distanceKm: 0.6 + i * 0.7 }))
const statuses = ['available', 'available', 'borrowed', 'available', 'borrowed', 'unknown', 'not_held', 'not_held']
function holdings() {
  const at = new Date(Date.now() - 4 * 60000).toISOString()
  const rows = libs.map((l, i) => ({ ...l, status: statuses[i], hasBook: statuses[i] === 'not_held' ? false : statuses[i] === 'unknown' ? null : true,
    loanAvailable: statuses[i] === 'unknown' ? null : statuses[i] === 'available', source: 'jeongbonaru:bookExist', checkedAt: at, lastAttemptAt: at, stale: false }))
  return { libraries: rows, holdings: { source: 'jeongbonaru:bookExist', nearbyCount: 8, attemptedCount: 8, checkedCount: 7,
    heldCount: 5, availableCount: 3, borrowedCount: 2, notHeldCount: 2, unknownCount: 1, uncheckedCount: 0, limited: false } }
}
const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
const analysis = {
  keywords: ['광주', '오월', '기억', '소년', '증언', '애도', '역사', '폭력'].map((word, i) => ({ word, weight: 10 - i })),
  loanHistory: months.map((month, i) => ({ month, loanCount: [812, 760, 905, 1104, 990, 1210][i] })),
  loanGroups: [['20대', '여성', 3021, 1], ['30대', '여성', 2410, 2], ['40대', '여성', 1980, 3], ['20대', '남성', 1204, 4], ['10대', '여성', 980, 5]]
    .map(([age, gender, loanCount, ranking]) => ({ age, gender, loanCount, ranking })),
  coLoanBooks: books.slice(1, 5), maniaRecBooks: books.slice(5, 9), readerRecBooks: [],
}
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store')
  const url = new URL(req.url, 'http://127.0.0.1:4101'); const path = url.pathname
  const send = (data, status = 200) => { res.statusCode = status; res.end(JSON.stringify(data)) }
  if (req.method !== 'GET' && path !== '/analytics/event' && path !== '/auth/refresh') return send({ error: 'read_only_fixture' }, 405)
  if (path === '/__health') return send({ ok: true })
  if (path === '/auth/refresh') return send({ error: 'session_expired' }, 401)
  if (path === '/analytics/event') return send({ ok: true }, 202)
  if (path === '/books/popular' || path === '/books/loan-item') return send({ data: books })
  if (path === '/books/hot-trend') return send({ data: [...books].reverse() })
  if (path === '/search/monthly-keywords') return send({ data: ['한강', '김애란', '불편한 편의점', '아몬드', '나미야 잡화점의 기적', '세이노의 가르침', '미움받을 용기', '베르나르 베르베르'].map((word, i) => ({ word, weight: 10 - i })) })
  if (path === '/search') { const q = url.searchParams.get('q') || ''; const items = books.filter((b) => q === '한강' ? b.author.includes('한강') : true)
    return send({ data: { items, total: items.length, page: 1, pageSize: 10 } }) }
  if (path === '/search/suggest') return send({ data: books.slice(0, 5) })
  const bm = /^\/books\/(\d{13})(\/holdings|\/analysis)?$/.exec(path)
  if (bm) { const b = books.find((x) => x.isbn === bm[1]); if (!b) return send({ code: 'BOOK_NOT_ACQUIRED' }, 409)
    if (bm[2] === '/holdings') return send(holdings()); if (bm[2] === '/analysis') return send({ data: analysis }); return send(b) }
  if (path === '/libraries/regions') return send({ regions: [...new Set(libs.map((l) => l.region))] })
  if (path === '/libraries' || path === '/libraries/near' || path === '/libraries/by-region' || path === '/libraries/in-bounds') return send({ data: libs })
  const lm = /^\/libraries\/(\d+)$/.exec(path); if (lm) return send({ data: libs.find((l) => l.id === Number(lm[1])) ?? libs[0] })
  if (path.startsWith('/me/') || path.startsWith('/wishlists')) return send({ error: 'authentication_required' }, 401)
  return send({ data: [] })
})
server.listen(4101, '127.0.0.1', () => console.log('mock api on 4101'))
