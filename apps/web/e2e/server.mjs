// Local test double for both SSR and browser API/auth requests. No upstreams.
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
export const isbn = '9791161571195'
const book = { isbn, title: '회귀 검증을 위한 책', author: '검증 저자', publisher: '검증 출판사', coverUrl: null, publishedYear: 2026 }
const library = { id: 111314, name: '검증 도서관', address: '서울시 검증 주소', region: '서울특별시 중구',
  lat: 37.5665, lng: 126.978, phone: null, homepage: 'https://library.example.test/',
  operatingHours: { text: '평일 09:00~18:00', closed: '매주 월요일' } }
const directory = [library, ...[111315, 111316].map((id) => ({ ...library, id, name: `지역 검증 도서관 ${id}` })),
  { ...library, id: 222001, name: '소규모 지역 도서관', region: '부산광역시 중구' }]
const initialState = () => ({ added: {}, writes: 0, saveFailure: false, searchStatus: 200, events: [], acquired: false, acquisitionWrites: 0 })
let state = initialState()
function identity(req) {
  try { return JSON.parse(Buffer.from(req.headers.authorization.split('.')[1], 'base64url')).sub } catch { return 'anonymous' }
}
// Must match AUTH_JWT_SECRET in playwright.config.ts (isolated test value, not an account secret).
function reviewSession(sub = 'reviewer', provider = 'review', nickname = '심사용 계정 (Reviewer)') {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const exp = Math.floor(Date.now() / 1000) + 3600
  const unsigned = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub, sid: 's', prv: provider, nick: nickname, exp, iss: 'nearbook-api', aud: 'nearbook' })}`
  const signature = createHmac('sha256', 'isolated-e2e-auth-secret-0123456789abcdef').update(unsigned).digest('base64url')
  return { accessToken: `${unsigned}.${signature}`, accessTokenExpiresAt: exp, refreshToken: 'r'.repeat(43),
    refreshTokenExpiresAt: exp, user: { id: sub, nickname, provider } }
}
// Same contract as the API: a known libraryId comes first; an unknown one changes nothing.
function holdings(libraryId, asked) {
  const at = new Date().toISOString()
  const preferred = state.legacyHoldings ? undefined : directory.find((row) => row.id !== library.id && String(row.id) === libraryId)
  // holdingsUnstored: like the API with nothing stored, only a request a person made gets an answer.
  const known = !state.holdingsUnknown && (asked || !state.holdingsUnstored)
  const libraries = [...(preferred ? [preferred] : []), library].map((row, i) => ({ ...row,
    status: known ? 'available' : 'unknown', hasBook: known ? true : null, loanAvailable: known ? true : null,
    source: 'jeongbonaru:bookExist', checkedAt: known ? at : null, lastAttemptAt: at, stale: false, distanceKm: 0.5 + i }))
  const total = libraries.length
  const checked = known ? total : 0
  return {
    libraries,
    holdings: { source: 'jeongbonaru:bookExist', nearbyCount: total, attemptedCount: total, checkedCount: checked,
      heldCount: checked, availableCount: checked, borrowedCount: 0, notHeldCount: 0, unknownCount: total - checked, uncheckedCount: 0, limited: false },
  }
}
const server = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:3100')
  res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'OPTIONS') { res.end(); return }
  let body = ''
  for await (const chunk of req) body += chunk
  const { pathname: path, searchParams } = new URL(req.url, 'http://127.0.0.1:4101')
  const send = (data, status = 200) => { res.statusCode = status; res.end(JSON.stringify(data)) }
  if (path === '/__health') return send({ ok: true })
  if (path === '/__reset' && req.method === 'POST') { state = { ...initialState(), ...JSON.parse(body || '{}') }; return send(state) }
  if (path === '/__state') return send(state)
  // Stands in for the Umami tracker: like the real one it reads its own tag and reports the page once.
  if (path === '/umami.js') {
    state.umamiLoads = (state.umamiLoads ?? 0) + 1
    res.setHeader('Content-Type', 'text/javascript')
    return res.end("fetch('http://127.0.0.1:4101/umami-send?site=' + document.currentScript.dataset.websiteId, { mode: 'no-cors' })")
  }
  if (path === '/umami-send') { state.umamiSites = [...(state.umamiSites ?? []), searchParams.get('site')]; return send({}) }
  if (path === '/analytics/event' && req.method === 'POST') { state.events.push(JSON.parse(body)); return send({ ok: true }, 202) }
  if (path === '/auth/refresh' && req.method === 'POST') {
    const { refreshToken } = JSON.parse(body)
    if (!state.openSession || refreshToken !== state.openSession) return send({ error: 'session_expired' }, 401)
    return send({ ...reviewSession('last-reader', 'kakao'), refreshToken })
  }
  if (path === '/auth/logout' && req.method === 'POST') {
    if (state.logoutDown) return send({ error: 'unavailable' }, 503)
    state.endedSessions = [...(state.endedSessions ?? []), JSON.parse(body).refreshToken]
    res.statusCode = 204; res.end(); return
  }
  if (path.startsWith('/auth/apple')) {
    if (!state.appleLogin) return send({ error: 'Not Found' }, 404)
    if (req.method === 'GET') return send({ enabled: true })
    const sent = JSON.parse(body)
    state.appleRequests = [...(state.appleRequests ?? []), sent]
    if (sent.identityToken !== 'e2e-identity-token') return send({ error: 'login_failed' }, 401)
    return send(reviewSession('apple-reader', 'apple', sent.fullName ?? null))
  }
  if (path.startsWith('/me/push-subscriptions')) {
    if (identity(req) === 'anonymous') return send({ error: 'authentication_required' }, 401)
    const mine = (row) => row.owner === identity(req)
    if (path.endsWith('/status')) return send({ data: { enabled: (state.webPush ?? []).some(mine), subscriptions: (state.webPush ?? []).filter(mine) } })
    if (state.webPushDown) return send({ error: 'unavailable' }, 503)
    state.webPush = (state.webPush ?? []).filter((row) => !mine(row) || row.endpoint !== JSON.parse(body).endpoint)
    return send({ data: { enabled: false } })
  }
  if (path === '/me/ios-device/release' && req.method === 'POST') {
    if (identity(req) === 'anonymous') return send({ error: 'authentication_required' }, 401)
    if (state.device?.token === JSON.parse(body).token && state.deviceOwner !== identity(req)) state.device = null
    res.statusCode = 204; res.end(); return
  }
  if (path === '/me/ios-device') {
    if (!state.iosPush) return send({ error: 'Not Found' }, 404)
    if (identity(req) === 'anonymous') return send({ error: 'authentication_required' }, 401)
    if (req.method === 'GET') return send({ registered: Boolean(state.device), coverage: state.coverage ?? 'shared' })
    state.device = req.method === 'PUT' ? JSON.parse(body) : null
    state.deviceOwner = identity(req)
    state.deviceWrites = (state.deviceWrites ?? 0) + 1
    res.statusCode = 204; res.end(); return
  }
  if (path.startsWith('/auth/review')) {
    if (!state.reviewLogin) return send({ error: 'Not Found' }, 404)
    if (req.method === 'GET') return send({ enabled: true })
    const { username, password } = JSON.parse(body)
    if (username !== 'e2e-reviewer' || password !== 'e2e-only-password') return send({ error: 'login_failed' }, 401)
    state.added.reviewer = true
    return send(reviewSession())
  }
  // An incomplete notice makes the page itself throw; the others do not exist.
  if (path === '/notices/500') return send({ data: { id: 500, title: 'fixture-internal-detail' } })
  if (path.startsWith('/notices/')) return send({ error: 'not_found' }, 404)
  if (path === '/search') {
    // Same strictness as the API: an unknown query parameter is a 400, so the mark must stay a header.
    if ([...searchParams.keys()].some((key) => !['q', 'page', 'pageSize', 'searchType', 'sort'].includes(key))) return send({ error: 'bad_request' }, 400)
    const direct = req.headers['x-nearbook-direct-search'] === '1'
    state.searches = [...(state.searches ?? []), { q: searchParams.get('q'), searchType: searchParams.get('searchType') ?? 'all', page: searchParams.get('page'), direct }]
    if (state.searchUnindexed && !direct) return send({ data: { items: [], total: 0, page: 1, pageSize: 10, enrichmentPending: false, enrichmentFailed: true } })
    if (state.searchTotal) return send({ data: { items: [book], total: state.searchTotal, page: Number(searchParams.get('page')), pageSize: 10 } })
  }
  if (path === '/search') return send({ data: { items: [book], total: 1, page: 1, pageSize: 10 } }, state.searchStatus)
  if (path === '/search/suggest') return send({ data: [book] })
  if (path === '/books/9788936434120/acquire' && req.method === 'POST') {
    if (identity(req) === 'anonymous') return send({ error: 'login_required' }, 401)
    state.acquired = true; state.acquisitionWrites++
    return send({ ...book, isbn: '9788936434120' })
  }
  if (path === '/books/9788936434120') return state.acquired
    ? send({ ...book, isbn: '9788936434120' }) : send({ code: 'BOOK_NOT_ACQUIRED' }, 409)
  if (path === `/books/${isbn}`) {
    state.bookReads = (state.bookReads ?? 0) + 1
    const status = state.bookStatus ?? 200
    return status === 200 ? send(book) : send({ code: status === 409 ? 'BOOK_NOT_ACQUIRED' : 'fixture_error' }, status)
  }
  if (path === `/books/${isbn}/holdings`) {
    state.holdingRequests = [...(state.holdingRequests ?? []), searchParams.toString()]
    const asked = req.headers['x-nearbook-holdings-check'] === '1' || /\bNearBookiOS\//.test(req.headers['user-agent'] ?? '')
    state.holdingsAsked = [...(state.holdingsAsked ?? []), asked]
    return send(holdings(searchParams.get('libraryId'), asked))
  }
  if (path === `/books/${isbn}/analysis`) return send({ data: {} })
  if (path === '/libraries/111314') return send({ data: library })
  if (path === '/libraries/111315') return send({ data: directory[1] })
  if (path === '/libraries/222001') return send({ data: directory[3] })
  if (path === '/libraries/222001/popular') return send({ data: { basis: 'library',
    books: [{ isbn, title: book.title, author: book.author, coverUrl: null }], cacheInfo: { fetchedAt: new Date().toISOString(), stale: false } } })
  // An API from before the fix still answers these with the national list; the page must ignore them.
  if (path === '/libraries/111314/popular') return send({ data: [book] })
  if (path === '/libraries/111314/regional-popular') return send({ data: { scope: 'sigungu', regionLabel: '서울특별시 중구',
    libraryCount: 2, fetchedAt: new Date().toISOString(), books: [{ isbn, title: book.title, author: book.author, coverUrl: null }] } })
  if (path === '/libraries') return send({ data: directory })
  if (path === '/libraries/near') return send({ data: [library] })
  if (path === '/libraries/by-region') {
    const address = [searchParams.get('sido'), searchParams.get('sigungu'), '검증로 1'].filter(Boolean).join(' ')
    return send({ data: directory.slice(0, 2).map((row) => ({ ...row, address })) })
  }
  if (path.startsWith('/me/') || path === '/wishlists' || path.startsWith('/wishlists/')) {
    const id = identity(req)
    if (id === 'anonymous') return send({ error: 'authentication_required' }, 401)
    if (path.endsWith('/status')) return send({ data: { added: !!state.added[id] } })
    if (path === '/me/wishlists') return send({ data: state.added[id] ? [{ ...book, title: `독자 ${id}의 비공개 책`, addedAt: new Date().toISOString(), note: null }] : [], meta: { plan: 'free', total: state.added[id] ? 1 : 0 } })
    if (path === '/me/library-cards') return send({ data: [], meta: { plan: 'free', total: 0 } })
    if (req.method === 'POST' || req.method === 'DELETE') {
      state.writes++
      if (state.saveFailure) return send({ error: 'fixture_unavailable' }, 503)
      state.added[id] = req.method === 'POST'
      return send({ ok: true })
    }
  }
  // Stored optional curations/analysis may legitimately be empty.
  if (req.method === 'GET') return send({ data: [] })
  return send({ ok: true })
})
server.listen(4101, '127.0.0.1')
process.on('SIGTERM', () => server.close(() => process.exit()))
