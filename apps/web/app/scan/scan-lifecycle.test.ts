// @vitest-environment jsdom
import { createElement as h, StrictMode } from 'react'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ScanPage from './page'

const mocks = vi.hoisted(() => ({ router: { push: vi.fn() }, track: vi.fn(), decode: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => mocks.router }))
vi.mock('@/lib/analytics', () => ({ trackEvent: mocks.track }))
// Like the real library, decodeFromConstraints opens the camera itself.
vi.mock('@zxing/browser', () => ({
  BrowserMultiFormatReader: class {
    decodeFromStream = mocks.decode
    async decodeFromConstraints(constraints: MediaStreamConstraints, ...rest: unknown[]) {
      return mocks.decode(await navigator.mediaDevices.getUserMedia(constraints), ...rest)
    }
  },
}))

const isbn = '9791161571195'
const detect = vi.fn()
const formats = vi.fn()
const getUserMedia = vi.fn()
const stopZxing = vi.fn()
const never = () => new Promise<never>(() => {})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
function camera() {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }]
  return { stream: { getTracks: () => tracks } as unknown as MediaStream, tracks }
}
function expectStopped({ tracks }: ReturnType<typeof camera>) {
  for (const track of tracks) expect(track.stop).toHaveBeenCalled()
}
function expectNoSuccess() {
  expect(mocks.router.push).not.toHaveBeenCalled()
  expect(mocks.track).not.toHaveBeenCalled()
}
async function expectFallback(message: string) {
  expect(await screen.findByRole('heading', { name: '스캔 불가' })).toBeTruthy()
  expect(screen.getByText(message)).toBeTruthy()
  expect(screen.getByRole('link', { name: '검색으로 입력하기' }).getAttribute('href')).toBe('/search')
}

beforeEach(() => {
  vi.resetAllMocks()
  detect.mockImplementation(never)
  mocks.decode.mockResolvedValue({ stop: stopZxing })
  vi.stubGlobal('BarcodeDetector', class {
    static getSupportedFormats = formats
    detect = detect
  })
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'mediaDevices')
})

// Android Chrome reads barcodes natively; iPhone Safari takes the ZXing path.
describe.each(['native', 'zxing'] as const)('%s scanner', (scanner) => {
  const native = scanner === 'native'
  /** Resolves once the scanner is looking for barcodes. */
  const scanning = () => waitFor(() => expect(native ? detect : mocks.decode).toHaveBeenCalled())
  const find = () => {
    if (native) detect.mockResolvedValue([{ rawValue: isbn }])
    else mocks.decode.mockImplementation(async (_stream, _video, callback) => {
      setTimeout(() => callback({ getText: () => isbn }))
      return { stop: stopZxing }
    })
  }
  beforeEach(() => { formats.mockResolvedValue(native ? ['ean_13'] : []) })

  it('leaving during detector discovery never opens the camera', async () => {
    const pending = deferred<string[]>()
    formats.mockReturnValue(pending.promise)
    render(h(ScanPage)).unmount()
    await act(async () => {
      pending.resolve(native ? ['ean_13'] : [])
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(getUserMedia).not.toHaveBeenCalled()
  })

  it('leaving with the permission prompt open stops the camera granted later', async () => {
    const pending = deferred<MediaStream>()
    const resource = camera()
    getUserMedia.mockReturnValue(pending.promise)
    const view = render(h(ScanPage))
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
    view.unmount()
    await act(async () => pending.resolve(resource.stream))
    expectStopped(resource)
    expect(detect).not.toHaveBeenCalled()
    expect(mocks.decode).not.toHaveBeenCalled()
    expectNoSuccess()
  })

  it('leaving while the video is still starting stops the camera immediately', async () => {
    const resource = camera()
    getUserMedia.mockResolvedValue(resource.stream)
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementation(never)
    mocks.decode.mockImplementation(never)
    const view = render(h(ScanPage))
    await waitFor(() => expect(native ? HTMLMediaElement.prototype.play : mocks.decode).toHaveBeenCalled())
    view.unmount()
    expectStopped(resource)
    expectNoSuccess()
  })

  it('leaving while scanning stops the camera and ignores a late result', async () => {
    const resource = camera()
    getUserMedia.mockResolvedValue(resource.stream)
    const late = deferred<Array<{ rawValue: string }>>()
    detect.mockReturnValue(late.promise)
    const view = render(h(ScanPage))
    await scanning()
    await act(async () => {})
    view.unmount()
    expectStopped(resource)
    await act(async () => {
      if (native) late.resolve([{ rawValue: isbn }])
      else mocks.decode.mock.calls[0]![2]({ getText: () => isbn })
    })
    if (!native) expect(stopZxing).toHaveBeenCalledTimes(1)
    expectNoSuccess()
  })

  it('a denied permission keeps the search fallback', async () => {
    getUserMedia.mockRejectedValue(new Error('카메라 권한 거부'))
    render(h(ScanPage))
    await expectFallback('카메라 권한 거부')
    expectNoSuccess()
  })

  it('a camera that cannot start or be read is stopped before the fallback is shown', async () => {
    const resource = camera()
    getUserMedia.mockResolvedValue(resource.stream)
    detect.mockRejectedValue(new Error('인식 실패'))
    mocks.decode.mockRejectedValue(new Error('인식 실패'))
    render(h(ScanPage))
    await expectFallback('인식 실패')
    expectStopped(resource)
    expectNoSuccess()
  })

  it('a found ISBN opens the book once with the camera stopped, and scanning again works', async () => {
    find()
    for (const round of [1, 2]) {
      const resource = camera()
      getUserMedia.mockResolvedValue(resource.stream)
      const view = render(h(ScanPage))
      await waitFor(() => expect(mocks.router.push).toHaveBeenCalledTimes(round))
      expectStopped(resource)
      view.unmount()
    }
    expect(mocks.router.push).toHaveBeenLastCalledWith(`/book/${isbn}?source=scan`)
    expect(mocks.track.mock.calls).toEqual(Array(2).fill(['barcode_scan_success', {
      isbn, source: 'scan', ...(!native && { fallback: 'zxing' }),
    }]))
    expect(getUserMedia).toHaveBeenCalledTimes(2)
  })

  it('leaving and quickly re-entering leaves only the new camera on', async () => {
    const pending = deferred<MediaStream>()
    const [old, current] = [camera(), camera()]
    getUserMedia.mockReturnValueOnce(pending.promise).mockResolvedValue(current.stream)
    const first = render(h(ScanPage))
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(1))
    first.unmount()
    const second = render(h(ScanPage))
    await scanning()
    await act(async () => pending.resolve(old.stream))
    expectStopped(old)
    for (const track of current.tracks) expect(track.stop).not.toHaveBeenCalled()
    second.unmount()
    expectStopped(current)
  })

  it('a StrictMode double effect opens one camera and succeeds once', async () => {
    find()
    const resource = camera()
    getUserMedia.mockResolvedValue(resource.stream)
    const view = render(h(StrictMode, null, h(ScanPage)))
    await waitFor(() => expect(mocks.router.push).toHaveBeenCalled())
    view.unmount()
    expect(getUserMedia).toHaveBeenCalledTimes(1)
    expect(mocks.router.push).toHaveBeenCalledTimes(1)
    expect(mocks.track).toHaveBeenCalledTimes(1)
    expectStopped(resource)
  })
})

it('a ZXing result that arrives before its stop control still ends the scan once', async () => {
  formats.mockResolvedValue([])
  const resource = camera()
  getUserMedia.mockResolvedValue(resource.stream)
  mocks.decode.mockImplementation(async (_stream, _video, callback) => {
    callback({ getText: () => isbn })
    callback({ getText: () => isbn })
    return { stop: stopZxing }
  })
  render(h(ScanPage))
  await waitFor(() => expect(stopZxing).toHaveBeenCalledTimes(1))
  expect(mocks.router.push).toHaveBeenCalledTimes(1)
  expectStopped(resource)
})
