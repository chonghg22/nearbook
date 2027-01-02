// @vitest-environment jsdom
import { createElement as h, type ReactNode } from 'react'
import { beforeEach, afterEach, it, expect, vi } from 'vitest'
import { render, screen, within, fireEvent, waitFor, cleanup, act } from '@testing-library/react'
import { SWRConfig } from 'swr'
import { LocationProvider, useLocationContext } from '@/lib/use-location-context'
import { LocationBar } from '@/components/location-bar'
import { HeroSection } from './_components/hero-section'
import { LibrariesNearMe } from './_components/libraries-near-me'
import { LOCATION_STORAGE_KEY } from '@/lib/location-state'

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('@/lib/analytics', () => ({ trackEvent: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => h('img', { src, alt }),
}))
vi.mock('use-debounce', () => ({ useDebounce: (value: string) => [value] }))
vi.mock('@/components/maps/naver-interactive-map', () => ({
  NaverInteractiveMap: ({
    libraries,
    onBoundsChange,
  }: {
    libraries: Array<{ name: string }>
    onBoundsChange: (bounds: unknown) => void
  }) =>
    h(
      'div',
      { 'aria-label': '검증용 지도' },
      h(
        'button',
        { onClick: () => onBoundsChange({ swLat: 35, swLng: 129, neLat: 36, neLng: 130 }) },
        '지도 이동'
      ),
      libraries.map((lib) => lib.name).join(', ')
    ),
}))
const fetchMock = vi.fn<typeof fetch>()
const gpsMock = vi.fn<Geolocation['getCurrentPosition']>()
const library = {
  id: 111314,
  name: '서울도서관',
  address: '서울특별시 중구',
  region: '서울특별시 중구',
  lat: 37.56,
  lng: 126.97,
  distanceKm: 0,
}
let current: ReturnType<typeof useLocationContext>
function Probe() {
  current = useLocationContext()
  return h('div', { 'data-testid': 'location' }, JSON.stringify(current.location))
}
function mount(content: ReactNode = h(LocationBar, { showDescription: true })) {
  return render(
    h(
      SWRConfig,
      { value: { provider: () => new Map(), dedupingInterval: 0, revalidateOnFocus: false } },
      h(LocationProvider, null, content, h(Probe))
    )
  )
}
const pickButton = () =>
  screen.getByRole('button', { name: /^(내 동네·도서관 고르기|지역·도서관 변경)$/ })
async function chooseDistrict(dialog: HTMLElement, sido: string, sigungu: string) {
  fireEvent.click(within(dialog).getByRole('button', { name: sido }))
  fireEvent.click(within(dialog).getByRole('button', { name: sigungu }))
  fireEvent.click(
    await within(dialog).findByRole('button', { name: `${sigungu} 전체를 내 동네로 설정` })
  )
}
async function openLocation() {
  fireEvent.click(pickButton())
  return screen.findByRole('dialog', { name: '어느 지역 도서관을 볼까요?' })
}
beforeEach(() => {
  localStorage.clear()
  router.push.mockReset()
  gpsMock.mockReset()
  fetchMock.mockReset()
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: { getCurrentPosition: gpsMock },
  })
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async (url) => {
    if (String(url).includes('/by-region')) {
      const params = new URL(String(url), 'https://example.test').searchParams
      const address = `${params.get('sido')} ${params.get('sigungu')} 1`
      return Response.json({
        data: [{ ...library, address }],
        center: { lat: library.lat, lng: library.lng, zoom: 13 },
        limited: false,
      })
    }
    return Response.json({ data: String(url).includes('/search/') ? [] : [library] })
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'geolocation')
})

it('first visit exposes a home search and desktop/mobile scan link without login or GPS', () => {
  mount(h(HeroSection, { monthlyKeywords: [] }))
  expect(screen.getByRole('search', { name: '홈 도서 검색' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'ISBN 바코드 스캔' }).getAttribute('href')).toBe('/scan')
  expect(screen.getByText(/지금은 서울특별시 기준으로 보여드려요/)).toBeTruthy()
  expect(screen.getByRole('button', { name: '내 동네·도서관 고르기' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: '설정 해제' })).toBeNull()
  expect(gpsMock).not.toHaveBeenCalled()
})
it('home form submits a trimmed encoded query, but not blank input', () => {
  mount(h(HeroSection, { monthlyKeywords: [] }))
  const form = screen.getByRole('search', { name: '홈 도서 검색' })
  fireEvent.submit(form)
  expect(router.push).not.toHaveBeenCalled()
  fireEvent.change(within(form).getByRole('combobox', { name: '책 제목·저자·ISBN 검색' }), { target: { value: ' 한강 & 책 ' } })
  fireEvent.submit(form)
  expect(router.push).toHaveBeenCalledWith(`/search?q=${encodeURIComponent('한강 & 책')}`)
  expect(gpsMock).not.toHaveBeenCalled()
})
it('a visitor changes region manually and it survives reload without requesting GPS', async () => {
  const rendered = mount()
  const dialog = await openLocation()
  await chooseDistrict(dialog, '부산광역시', '해운대구')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(current.location).toMatchObject({
    mode: 'region',
    regionSlug: '부산광역시/해운대구',
    label: '부산광역시 해운대구',
  })
  rendered.unmount()
  mount()
  expect(current.location).toMatchObject({ mode: 'region', regionSlug: '부산광역시/해운대구' })
  expect(gpsMock).not.toHaveBeenCalled()
})
it('GPS denial retains the previous region and exposes a direct manual fallback', async () => {
  gpsMock.mockImplementation((_ok, fail) => fail?.({ code: 1 } as GeolocationPositionError))
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '현재 위치' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '내 위치로 검색' }))
  expect(await within(dialog).findByRole('alert')).toBeTruthy()
  expect(current.location.mode).toBe('region')
  fireEvent.click(within(dialog).getByRole('button', { name: 'GPS 없이 지역 직접 선택' }))
  await chooseDistrict(dialog, '서울특별시', '강남구')
  await waitFor(() => expect(current.location.label).toBe('서울특별시 강남구'))
})
it('unsupported GPS keeps manual selection available without requesting permission', async () => {
  Reflect.deleteProperty(navigator, 'geolocation')
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '현재 위치' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '내 위치로 검색' }))
  expect((await within(dialog).findByRole('alert')).textContent).toContain(
    'GPS를 사용할 수 없습니다'
  )
  fireEvent.click(within(dialog).getByRole('button', { name: 'GPS 없이 지역 직접 선택' }))
  await chooseDistrict(dialog, '서울특별시', '강남구')
  await waitFor(() => expect(current.location.mode).toBe('region'))
  expect(gpsMock).not.toHaveBeenCalled()
})
it('closing the dialog prevents a late GPS callback from changing the reference', async () => {
  let success!: PositionCallback
  gpsMock.mockImplementation((ok) => {
    success = ok
  })
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '현재 위치' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '내 위치로 검색' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '기준 위치 선택 닫기' }))
  await act(async () =>
    success({ coords: { latitude: 35, longitude: 129 } } as GeolocationPosition)
  )
  expect(current.location.mode).toBe('region')
})
it('manual region choice wins over an already pending GPS request', async () => {
  let success!: PositionCallback
  gpsMock.mockImplementation((ok) => {
    success = ok
  })
  mount()
  let result!: Promise<unknown>
  act(() => {
    result = current.requestGps().catch((error) => error)
    current.selectRegion('busan')
  })
  await act(async () =>
    success({ coords: { latitude: 37.5, longitude: 127 } } as GeolocationPosition)
  )
  expect(await result).toMatchObject({ kind: 'cancelled' })
  expect(current.location).toMatchObject({ mode: 'region', regionSlug: 'busan' })
})
it('GPS success is explicit and its restored value is called saved rather than current', async () => {
  gpsMock.mockImplementation((ok) =>
    ok({ coords: { latitude: 37.5, longitude: 127 } } as GeolocationPosition)
  )
  const rendered = mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '현재 위치' }))
  fireEvent.click(within(dialog).getByRole('button', { name: '내 위치로 검색' }))
  await waitFor(() =>
    expect(current.location).toMatchObject({ mode: 'gps', label: '현재 GPS 위치' })
  )
  rendered.unmount()
  mount()
  expect(current.location).toMatchObject({ mode: 'gps', label: '저장된 GPS 위치', isSaved: true })
  expect(gpsMock).toHaveBeenCalledTimes(1)
})
it('sends and stores a GPS position only to three decimals', async () => {
  gpsMock.mockImplementation((ok) =>
    ok({ coords: { latitude: 37.56654321, longitude: 126.97796543 } } as GeolocationPosition)
  )
  mount(h(LibrariesNearMe))
  await act(async () => void (await current.requestGps()))
  await waitFor(() =>
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toContain('/api/libraries/near?lat=37.567&lng=126.978&radius=5')
  )
  expect(current.toSearchParams()).toEqual({ lat: '37.567', lng: '126.978' })
  expect(fetchMock.mock.calls.map(([url]) => String(url)).join()).not.toMatch(/37\.56654|126\.97796/)
  expect(localStorage.getItem('nearbook_location_ctx')).not.toMatch(/37\.56654|126\.97796/)
})
it('shortens an exact GPS position stored earlier, and leaves a chosen library as it was', () => {
  localStorage.setItem('nearbook_location_ctx', JSON.stringify({ mode: 'gps', lat: 37.56654321, lng: 126.97796543, label: '현재 GPS 위치' }))
  const rendered = mount()
  expect(current.location).toMatchObject({ mode: 'gps', lat: 37.567, lng: 126.978, isSaved: true })
  expect(JSON.parse(localStorage.getItem('nearbook_location_ctx')!)).toMatchObject({ mode: 'gps', lat: 37.567, lng: 126.978 })
  rendered.unmount()
  const chosen = JSON.stringify({ mode: 'library', libraryId: 111314, libraryName: '서울도서관', lat: 37.566234, lng: 126.977812, label: '서울도서관' })
  localStorage.setItem('nearbook_location_ctx', chosen)
  mount()
  expect(current.location).toMatchObject({ lat: 37.566234, lng: 126.977812 })
  expect(localStorage.getItem('nearbook_location_ctx')).toBe(chosen)
})
it('searches and selects a library without GPS; closed modal never fetches library search', async () => {
  mount()
  expect(fetchMock).not.toHaveBeenCalled()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '도서관 선택' }))
  fireEvent.change(within(dialog).getByRole('textbox', { name: '기준 도서관 이름 검색' }), {
    target: { value: '서울' },
  })
  fireEvent.click(await within(dialog).findByRole('button', { name: /서울도서관/ }))
  await waitFor(() => expect(current.location.mode).toBe('library'))
  expect(current.toSearchParams()).toEqual({ libraryId: '111314' })
  expect(String(fetchMock.mock.calls[0]?.[0])).toMatch(/^\/api\/libraries\?q=/)
  expect(gpsMock).not.toHaveBeenCalled()
})
it('retries the same failed library search, blocks duplicate clicks and recovers after another failure', async () => {
  let resolveRetry!: (response: Response) => void
  fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveRetry = resolve }))
  fetchMock.mockResolvedValueOnce(Response.json({ data: [library] }))
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '도서관 선택' }))
  const input = within(dialog).getByRole('textbox', { name: '기준 도서관 이름 검색' })
  fireEvent.change(input, { target: { value: ' 서울 ' } })
  expect((await within(dialog).findByRole('alert')).textContent).toContain('검색 결과가 없다는 뜻은 아닙니다')
  expect(within(dialog).queryByText(/해당하는 도서관이 없어요/)).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: '다시 시도' }))
  const pending = within(dialog).getByRole('button', { name: '다시 시도 중...' }) as HTMLButtonElement
  expect(pending.disabled).toBe(true)
  fireEvent.click(pending)
  fireEvent.click(pending)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  await act(async () => resolveRetry(new Response('', { status: 503 })))
  const retry = await within(dialog).findByRole('button', { name: '다시 시도' })
  expect((retry as HTMLButtonElement).disabled).toBe(false)
  expect(within(dialog).getByRole('alert')).toBeTruthy()
  expect(within(dialog).queryByText(/해당하는 도서관이 없어요/)).toBeNull()
  fireEvent.click(retry)
  const result = await within(dialog).findByRole('button', { name: /서울도서관/ })
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect((input as HTMLInputElement).value).toBe(' 서울 ')
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual(
    Array(3).fill(`/api/libraries?q=${encodeURIComponent('서울')}&limit=10`)
  )
  fireEvent.click(result)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(current.location).toMatchObject({ mode: 'library', libraryId: library.id, label: library.name })
  expect(gpsMock).not.toHaveBeenCalled()
})
it('a successful empty library search shows an empty result without an error or retry', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ data: [] }))
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '도서관 선택' }))
  fireEvent.change(within(dialog).getByRole('textbox', { name: '기준 도서관 이름 검색' }), {
    target: { value: '서울' },
  })
  expect(await within(dialog).findByText(/해당하는 도서관이 없어요/)).toBeTruthy()
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect(within(dialog).queryByRole('button', { name: '다시 시도' })).toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
it('a late library retry response cannot overwrite results for a changed query', async () => {
  let resolveOld!: (response: Response) => void
  const newLibrary = { ...library, id: 2, name: '부산도서관', lat: 35.18, lng: 129.07 }
  fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }))
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve }))
  fetchMock.mockResolvedValueOnce(Response.json({ data: [newLibrary] }))
  mount()
  const dialog = await openLocation()
  fireEvent.click(within(dialog).getByRole('button', { name: '도서관 선택' }))
  const input = within(dialog).getByRole('textbox', { name: '기준 도서관 이름 검색' })
  fireEvent.change(input, { target: { value: '서울' } })
  fireEvent.click(await within(dialog).findByRole('button', { name: '다시 시도' }))
  expect(within(dialog).getByRole('button', { name: '다시 시도 중...' })).toBeTruthy()
  fireEvent.change(input, { target: { value: '부산' } })
  expect(await within(dialog).findByRole('button', { name: /부산도서관/ })).toBeTruthy()
  await act(async () => resolveOld(Response.json({ data: [library] })))
  expect(within(dialog).queryByRole('button', { name: /서울도서관/ })).toBeNull()
  expect(within(dialog).queryByRole('alert')).toBeNull()
  expect((input as HTMLInputElement).value).toBe('부산')
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    `/api/libraries?q=${encodeURIComponent('서울')}&limit=10`,
    `/api/libraries?q=${encodeURIComponent('서울')}&limit=10`,
    `/api/libraries?q=${encodeURIComponent('부산')}&limit=10`,
  ])
  fireEvent.click(within(dialog).getByRole('button', { name: /부산도서관/ }))
  expect(current.location).toMatchObject({ mode: 'library', libraryId: 2, label: '부산도서관' })
  expect(gpsMock).not.toHaveBeenCalled()
})
it('invalid storage and blocked writes do not prevent manual selection', async () => {
  localStorage.setItem(LOCATION_STORAGE_KEY, 'invalid')
  mount()
  expect(current.location.mode).toBe('region')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  act(() => current.selectRegion('busan'))
  expect(current.location).toMatchObject({ regionSlug: 'busan' })
})
it('blocked storage reads still render the default reference and change control', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  mount()
  expect(current.isLoaded).toBe(true)
  expect(current.isSet).toBe(false)
  expect((pickButton() as HTMLButtonElement).disabled).toBe(false)
})
it('the location dialog traps keyboard focus instead of tabbing into the page behind it', async () => {
  mount()
  const dialog = await openLocation()
  const buttons = within(dialog).getAllByRole('button')
  const last = buttons[buttons.length - 1]!
  last.focus()
  fireEvent.keyDown(last, { key: 'Tab' })
  expect(document.activeElement).toBe(
    within(dialog).getByRole('button', { name: '기준 위치 선택 닫기' })
  )
})
it('Escape closes the dialog and returns focus to the change button', async () => {
  mount()
  const button = pickButton()
  button.focus()
  const dialog = await openLocation()
  fireEvent.keyDown(dialog, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() => expect(document.activeElement).toBe(button))
})
it('home list uses the manual reference, including zero distance, independent of map panning', async () => {
  mount(h(LibrariesNearMe))
  expect(await screen.findByRole('link', { name: /서울도서관/ })).toBeTruthy()
  expect(screen.getByText('기준점에서 0m')).toBeTruthy()
  const count = fetchMock.mock.calls.length
  fireEvent.click(screen.getByRole('button', { name: '지도 이동' }))
  expect(fetchMock).toHaveBeenCalledTimes(count)
  expect(gpsMock).not.toHaveBeenCalled()
})
it('a delayed previous-region response never appears under the new reference', async () => {
  let resolveOld!: (value: Response) => void
  fetchMock.mockImplementation((url) =>
    String(url).includes('lat=37.5665')
      ? new Promise((resolve) => {
          resolveOld = resolve
        })
      : Promise.resolve(
          Response.json({
            data: [{ ...library, id: 2, name: '부산도서관', lat: 35.18, lng: 129.07 }],
          })
        )
  )
  mount(h(LibrariesNearMe))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
  act(() => current.selectRegion('busan'))
  expect(await screen.findByRole('link', { name: /부산도서관/ })).toBeTruthy()
  await act(async () => resolveOld(Response.json({ data: [library] })))
  expect(screen.queryByRole('link', { name: /서울도서관/ })).toBeNull()
  expect(screen.getByText(/^부산광역시 중심 좌표 반경 5km/)).toBeTruthy()
})
it('empty near list is not replaced by unrelated popular libraries or a permanent spinner', async () => {
  fetchMock.mockImplementation(async () => Response.json({ data: [] }))
  mount(h(LibrariesNearMe))
  expect(await screen.findByText('기준 좌표 반경 5km 안에 등록된 도서관이 없습니다.')).toBeTruthy()
  expect(screen.queryByRole('status')).toBeNull()
})
it('failed near list is an error with manual retry, never a normal empty result', async () => {
  fetchMock.mockImplementation(async () => new Response('', { status: 503 }))
  mount(h(LibrariesNearMe))
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.queryByText('기준 좌표 반경 5km 안에 등록된 도서관이 없습니다.')).toBeNull()
  fetchMock.mockImplementation(async () => Response.json({ data: [library] }))
  fireEvent.click(screen.getByRole('button', { name: '다시 시도' }))
  expect(await screen.findByRole('link', { name: /서울도서관/ })).toBeTruthy()
})
