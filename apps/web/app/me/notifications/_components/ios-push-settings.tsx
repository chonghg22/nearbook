'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/auth/client'
import { askIosApp, hasIosBridge, IosBridgeError } from '@/lib/ios-bridge'
import { getIosDevice, syncIosPush, turnOffIosPush, turnOnIosPush, type IosDevice } from '@/lib/ios-push'

/** 서버가 실제로 확인하는 만큼만 약속한다. */
const COVERAGE = {
  full: '찜한 책을 새벽에 확인해 빌릴 수 있게 되면 알려 드려요.',
  limited: '찜한 책을 하루에 정해진 권수만 차례로 확인해요. 알림이 늦거나 오지 않을 수 있어요.',
  shared: '지금은 찜한 책 가운데 일부만 확인해 알려 드려요. 알림이 오지 않는 책이 많으니 책 화면에서 직접 확인해 주세요.',
  'no-library': '확인할 도서관이 없어 알림을 보낼 수 없어요. 내 도서관을 먼저 등록해 주세요.',
} as const

/** `onShown`: 서버나 앱이 준비되지 않아 이 칸이 나오지 않으면 위쪽 글도 이 칸을 가리키지 않는다. */
export function IosPushSettings({ onShown }: { onShown: (shown: boolean) => void }) {
  const [device, setDevice] = useState<IosDevice | null>(null)
  const [saving, setSaving] = useState(false)
  const [denied, setDenied] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const busy = useRef(false)
  const latest = useRef(0)

  useEffect(() => {
    if (!hasIosBridge()) return
    const refresh = async () => {
      // 켜고 끄는 중에는 그 결과가 맞다.
      if (busy.current) return
      const turn = ++latest.current
      const user = (await createClient().auth.getUser()).data.user
      // 권한이 바뀌었으면 등록을 먼저 맞추고 그 결과를 읽는다.
      const state = user && (await syncIosPush(user.id))
      const found = await getIosDevice()
      // 늦게 온 이전 답은 버린다.
      if (turn !== latest.current) return
      if (state) setDenied(state.permission === 'denied')
      // 해제 요청이 실패해 서버에 등록이 남아 있어도 권한이 없으면 꺼진 것이다.
      if (found) setDevice({ ...found, registered: found.registered && state?.permission === 'granted' })
    }
    // 기기 설정에서 알림을 바꾸고 돌아오면 다시 묻는다.
    const onVisible = () => { if (document.visibilityState === 'visible') void refresh() }
    void refresh()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      latest.current += 1
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const shown = device !== null
  useEffect(() => onShown(shown), [onShown, shown])

  async function toggle() {
    if (!device || busy.current) return
    busy.current = true
    latest.current += 1
    setSaving(true)
    setMessage(null)
    try {
      if (device.registered) {
        if (!(await turnOffIosPush())) throw new IosBridgeError('failed')
        setDevice({ ...device, registered: false })
        setMessage('앱 알림을 껐습니다.')
        return
      }
      const result = await turnOnIosPush()
      setDenied(result === 'denied')
      if (result === 'denied') return
      if (result === 'failed') throw new IosBridgeError('failed')
      setDevice({ ...device, registered: true })
      setMessage('앱 알림을 켰습니다.')
    } catch (error) {
      setMessage(error instanceof IosBridgeError && error.reason === 'unavailable'
        ? '이 기기에서는 앱 알림을 쓸 수 없습니다.'
        : '앱 알림을 바꾸지 못했습니다. 잠시 후 다시 시도해 주세요.')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  if (!device) return null
  return (
    <div className="mt-6 rounded-xl border p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-gray-900">앱 알림 받기</p>
          <p className="mt-1 text-sm leading-6 text-gray-600">{COVERAGE[device.coverage]} 소리 없이 알림 목록에 쌓입니다.</p>
          {device.coverage === 'no-library' && (
            <Link href="/me/libraries" className="mt-1 inline-flex items-center text-sm font-semibold text-primary-700 underline">
              내 도서관 등록하기
            </Link>
          )}
        </div>
        <button
          type="button"
          aria-pressed={device.registered}
          disabled={saving}
          onClick={toggle}
          className={`inline-flex min-w-28 items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition disabled:opacity-60 ${
            device.registered ? 'bg-slate-900 text-white' : 'bg-gray-100 text-gray-700'
          }`}
        >
          {saving ? '처리 중...' : device.registered ? '앱 알림 끄기' : '앱 알림 켜기'}
        </button>
      </div>
      {denied && (
        <div className="mt-3 text-sm text-amber-800">
          <p>기기 설정에서 알림이 꺼져 있습니다.</p>
          <button type="button" onClick={() => void askIosApp('open-settings').catch(() => {})} className="font-semibold underline">
            설정 열기
          </button>
        </div>
      )}
      {message && <p role="status" className="mt-3 text-sm text-gray-700">{message}</p>}
    </div>
  )
}
