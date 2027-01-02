import { redirectToLogin } from '@/lib/auth/login-redirect'
import { getServerSession } from '@/lib/auth/server'
import { NotificationSettingsForm } from './_components/notification-settings-form'
import { SERVER_API_BASE_URL } from '@/lib/server-api'

const API_URL = SERVER_API_BASE_URL

export const metadata = { title: '알림 설정 | 우리동네책' }

export default async function NotificationsPage() {
  const session = await getServerSession()

  if (!session) {
    return redirectToLogin()
  }

  const res = await fetch(`${API_URL}/me/notification-preferences`, {
    headers: { Authorization: `Bearer ${session.access_token}` },
    cache: 'no-store',
  })

  const json = res.ok
    ? await res.json()
    : {
      data: {
        emailOnAvailable: true,
        email: session.user.email ?? null,
        emailStatus: 'active',
        digestFrequency: 'daily',
        softBounceCount: 0,
        lastBounceReason: null,
      },
    }

  return (
    <NotificationSettingsForm
      emailOnAvailable={Boolean(json.data?.emailOnAvailable)}
      email={json.data?.email ?? session.user.email ?? null}
      emailStatus={json.data?.emailStatus ?? 'active'}
      digestFrequency={json.data?.digestFrequency ?? 'daily'}
      softBounceCount={Number(json.data?.softBounceCount ?? 0)}
      lastBounceReason={json.data?.lastBounceReason ?? null}
      // 이전 API는 이 값을 주지 않는다. 확실히 없을 때만 말한다.
      hasLibrary={json.data?.hasLibrary !== false}
    />
  )
}
