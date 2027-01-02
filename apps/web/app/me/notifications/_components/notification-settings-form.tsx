'use client'

import { useEffect, useState } from 'react'
import { authenticatedApiFetch as apiFetch } from '@/lib/api-client'
import { createClient } from '@/lib/auth/client'
import { urlBase64ToUint8Array } from '@/lib/push'
import { useIosApp } from '@/lib/use-ios-app'
import { rememberWebPushOwner, webPushIsOn } from '@/lib/web-push'
import { IosPushSettings } from './ios-push-settings'

interface Props {
  emailOnAvailable: boolean
  email: string | null
  emailStatus: 'active' | 'bounced' | 'complained' | 'soft_failing'
  digestFrequency: 'daily' | 'weekly'
  softBounceCount: number
  lastBounceReason: string | null
  /** false면 새벽 작업이 이 회원을 건너뛴다. */
  hasLibrary: boolean
}

const statusMessages = {
  bounced: '이메일 주소가 잘못됐거나 수신이 차단되어 알림을 자동으로 껐습니다.',
  complained: '스팸 신고가 감지되어 알림을 자동으로 껐습니다.',
  soft_failing: '최근 메일이 여러 번 지연 또는 반송되어 알림을 잠시 껐습니다.',
} as const

export function NotificationSettingsForm({
  emailOnAvailable: initialEnabled,
  email,
  emailStatus: initialStatus,
  digestFrequency: initialFrequency,
  softBounceCount: initialSoftBounceCount,
  lastBounceReason,
  hasLibrary,
}: Props) {
  const iosApp = useIosApp()
  const [iosPushShown, setIosPushShown] = useState(false)
  const [enabled, setEnabled] = useState(initialEnabled)
  const [status, setStatus] = useState(initialStatus)
  const [frequency, setFrequency] = useState(initialFrequency)
  const [softBounceCount, setSoftBounceCount] = useState(initialSoftBounceCount)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [pushSupported, setPushSupported] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushSaving, setPushSaving] = useState(false)

  useEffect(() => {
    const supported =
      typeof window !== 'undefined' &&
      process.env.NODE_ENV === 'production' &&
      window.isSecureContext &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window

    setPushSupported(supported)
    if (!supported) return

    // 다른 기기에서 켠 것은 세지 않는다. 로그아웃한 뒤 이 브라우저에서 다시 켤 수 있어야 한다.
    webPushIsOn().then(setPushEnabled).catch(() => {})
  }, [])

  async function updatePref(patch: {
    emailOnAvailable?: boolean
    digestFrequency?: 'daily' | 'weekly'
  }) {
    setSaving(true)
    setMessage(null)

    try {
      const res = await apiFetch('/me/notification-preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })

      if (res.ok) {
        const json = await res.json()
        const nextEnabled = Boolean(json.data?.emailOnAvailable ?? enabled)
        const nextFrequency = (json.data?.digestFrequency ?? frequency) as 'daily' | 'weekly'
        setEnabled(nextEnabled)
        setFrequency(nextFrequency)
        setStatus((json.data?.emailStatus ?? status) as typeof status)
        setSoftBounceCount(Number(json.data?.softBounceCount ?? softBounceCount))
        setMessage('알림 설정을 저장했습니다.')
      } else {
        setMessage('설정을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.')
      }
    } catch {
      setMessage('요청을 완료하지 못했습니다. 상태를 확인한 뒤 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  async function reactivate() {
    setSaving(true)
    setMessage(null)

    try {
      const res = await apiFetch('/me/notification-preferences/reactivate', {
        method: 'POST',
      })

      if (res.ok) {
        setEnabled(true)
        setStatus('active')
        setSoftBounceCount(0)
        setMessage('이메일 알림을 다시 켰습니다.')
      } else {
        setMessage('재활성화하지 못했습니다. 잠시 후 다시 시도해 주세요.')
      }
    } catch {
      setMessage('요청을 완료하지 못했습니다. 상태를 확인한 뒤 다시 시도해 주세요.')
    } finally {
      setSaving(false)
    }
  }

  async function togglePush() {
    if (!pushSupported || pushSaving) return

    setPushSaving(true)
    setMessage(null)

    try {
      if (pushEnabled) {
        const registration = await navigator.serviceWorker.ready
        const subscription = await registration.pushManager.getSubscription()

        if (subscription) {
          const response = await apiFetch('/me/push-subscriptions/delete', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: subscription.endpoint }),
          })
          if (!response.ok) throw new Error('request-failed')
          await subscription.unsubscribe().catch(() => {})
        }

        rememberWebPushOwner(null)
        setPushEnabled(false)
        setMessage('푸시 알림을 껐습니다.')
        return
      }

      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setMessage('브라우저에서 알림 권한을 허용해야 푸시를 받을 수 있어요.')
        return
      }

      const vapidKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
      if (!vapidKey) {
        setMessage('VAPID 공개 키가 설정되지 않아 푸시를 켤 수 없습니다.')
        return
      }

      const registration = await navigator.serviceWorker.ready
      let subscription = await registration.pushManager.getSubscription()

      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        })
      }

      const res = await apiFetch('/me/push-subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      })

      if (!res.ok) {
        setMessage('푸시 알림을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.')
        return
      }

      rememberWebPushOwner((await createClient().auth.getUser()).data.user?.id ?? null)
      setPushEnabled(true)
      setMessage('푸시 알림을 켰습니다.')
    } catch {
      setMessage('요청을 완료하지 못했습니다. 상태를 확인한 뒤 다시 시도해 주세요.')
    } finally {
      setPushSaving(false)
    }
  }

  return (
    <section className="rounded-2xl border bg-white p-6 shadow-sm">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-xl font-semibold text-gray-900">알림 설정</h1>
          <p className="mt-2 text-sm leading-6 text-gray-600">
            {email
              ? '위시한 책이 내 기본 도서관에서 대출 가능해지면 매일 새벽 한 번, 묶음 메일로 알려드립니다.'
              : '위시한 책이 내 기본 도서관에서 대출 가능해지면 새벽에 알려드립니다. 하루에 정해진 권수만 차례로 확인해 늦거나 오지 않을 수 있습니다.'}
          </p>
          <p className="mt-2 text-xs text-gray-500">
            {email ? `수신 주소: ${email}` : `이메일 주소가 없어 메일은 보내지 않습니다.${!iosApp ? ' 아래에서 푸시 알림을 켜 주세요.' : iosPushShown ? ' 아래에서 앱 알림을 켜 주세요.' : ''}`}
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => updatePref({ emailOnAvailable: !enabled })}
          className={`inline-flex min-w-28 items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition ${
            enabled
              ? 'bg-emerald-700 text-white hover:bg-emerald-800'
              : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
          } disabled:cursor-not-allowed disabled:opacity-60`}
        >
          {saving ? '저장 중...' : enabled ? '알림 켜짐' : '알림 꺼짐'}
        </button>
      </div>

      {status !== 'active' && (
        <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-semibold">이메일 상태: {status}</p>
          <p className="mt-1">{statusMessages[status as keyof typeof statusMessages]}</p>
          {lastBounceReason && (
            <p className="mt-1 text-xs text-amber-800">사유: {lastBounceReason}</p>
          )}
          {softBounceCount > 0 && (
            <p className="mt-1 text-xs text-amber-800">누적 soft bounce: {softBounceCount}회</p>
          )}
          <button
            type="button"
            disabled={saving}
            onClick={reactivate}
            className="mt-3 inline-flex rounded-full bg-amber-900 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
          >
            다시 활성화
          </button>
        </div>
      )}

      <div className="mt-6 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">
        <p>대상: 위시리스트에 담긴 책</p>
        <p>기준 도서관: 기본 도서관. 없으면 등록한 다른 도서관이나 같은 지역의 도서관을 대신 확인합니다.</p>
        <p>중복 방지: 같은 책·도서관 조합은 매일 받으면 7일, 매주 받으면 14일 안에는 다시 보내지 않습니다.</p>
      </div>

      {iosApp ? <IosPushSettings onShown={setIosPushShown} /> : (
      <div className="mt-6 rounded-xl border p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-gray-900">푸시 알림 받기</p>
            <p className="mt-1 text-sm text-gray-600">
              새벽 확인 뒤 이 브라우저로 알려드립니다. 홈 화면 설치 후 쓰면 앱처럼 동작합니다.
            </p>
            {!enabled && <p className="mt-2 text-xs text-amber-700">맨 위의 알림을 켜야 푸시 알림이 옵니다.</p>}
            {!hasLibrary && <p className="mt-2 text-xs text-amber-700">내 도서관을 먼저 등록해 주세요.</p>}
            {!pushSupported && (
              <p className="mt-2 text-xs text-amber-700">
                현재 환경에서는 사용할 수 없어요. HTTPS 배포 환경의 iOS 16.4+/Android Chrome에서
                지원됩니다.
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={!pushSupported || pushSaving}
            onClick={togglePush}
            className={`inline-flex min-w-28 items-center justify-center rounded-full px-4 py-2 text-sm font-semibold transition ${
              pushEnabled
                ? 'bg-slate-900 text-white hover:bg-slate-800'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            } disabled:cursor-not-allowed disabled:opacity-60`}
          >
            {pushSaving ? '처리 중...' : pushEnabled ? '푸시 켜짐' : '푸시 꺼짐'}
          </button>
        </div>
      </div>
      )}

      {enabled && (
        <div className="mt-6 rounded-xl border p-4">
          <p className="text-sm font-semibold text-gray-900">받는 주기</p>
          <div className="mt-3 space-y-3 text-sm">
            <label className="flex items-start gap-3">
              <input
                type="radio"
                name="digestFrequency"
                checked={frequency === 'daily'}
                onChange={() => updatePref({ digestFrequency: 'daily' })}
              />
              <span>
                <strong>매일 아침</strong>
                <br />
                <span className="text-xs text-gray-500">
                  새벽 4시에 그날 도착한 책을 바로 알려드려요.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3">
              <input
                type="radio"
                name="digestFrequency"
                checked={frequency === 'weekly'}
                onChange={() => updatePref({ digestFrequency: 'weekly' })}
              />
              <span>
                <strong>주 1회 월요일 아침</strong>
                <br />
                <span className="text-xs text-gray-500">
                  지난 한 주 동안 들어온 책을 모아서 보내드려요.
                </span>
              </span>
            </label>
          </div>
        </div>
      )}

      {message && <p className="mt-4 text-sm text-gray-700">{message}</p>}
    </section>
  )
}
