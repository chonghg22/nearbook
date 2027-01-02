import { authenticatedApiFetch } from './api-client'

/** 이 브라우저의 웹 푸시를 켠 계정. 서버에 물어 맞는 것을 확인한 뒤에도 적는다. */
const OWNER_KEY = 'nearbook-web-push'
/** 로그아웃했지만 아직 끊지 못한 구독이 있다. 다음에 페이지를 열 때 다시 끊는다. */
const ENDING = 'ending'
/** 로그아웃은 이보다 오래 기다리지 않는다. */
const LOGOUT_WAIT_MS = 2_000

function readOwner() {
  try { return window.localStorage.getItem(OWNER_KEY) } catch { return null }
}
export function rememberWebPushOwner(value: string | null) {
  try {
    if (value) window.localStorage.setItem(OWNER_KEY, value)
    else window.localStorage.removeItem(OWNER_KEY)
  } catch { /* 저장하지 못하면 다음에 서버에 다시 묻는다. */ }
}

/** 서비스 워커가 없으면 끝나지 않는 `ready` 대신 지금 있는 것만 본다. iOS 앱과 푸시가 없는 브라우저에서는 null이다. */
export async function currentWebPush(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker?.getRegistration()
  return (await registration?.pushManager?.getSubscription()) ?? null
}

const serverEndpoints = async (): Promise<string[] | null> => {
  const response = await authenticatedApiFetch('/me/push-subscriptions/status')
  const rows = response.ok ? (await response.json())?.data?.subscriptions : null
  return Array.isArray(rows) ? rows.map((row: { endpoint: string }) => row.endpoint) : null
}

/** 이 브라우저가 지금 계정으로 푸시를 받는지. 다른 기기에서 켠 것은 세지 않는다. */
export async function webPushIsOn(): Promise<boolean> {
  const subscription = await currentWebPush()
  return Boolean(subscription && (await serverEndpoints())?.includes(subscription.endpoint))
}

/** 끊은 구독의 주소로는 더 보낼 수 없고, 서버에 남은 기록은 다음에 보낼 때(410) 지워진다. */
async function unsubscribe(subscription: PushSubscription) {
  if (await subscription.unsubscribe()) rememberWebPushOwner(null)
}

/**
 * 로그아웃할 때 이 브라우저의 구독만 지운다. 서버 세션을 끝내기 전에 부른다.
 * 브라우저와 서버 가운데 하나만 지워져도 알림은 멈춘다. 실패하거나 늦어도 로그아웃은 이어진다.
 */
export async function endWebPushForLogout(): Promise<void> {
  const end = async () => {
    const subscription = await currentWebPush()
    if (!subscription) return
    rememberWebPushOwner(ENDING)
    await Promise.allSettled([
      unsubscribe(subscription),
      authenticatedApiFetch('/me/push-subscriptions/delete', { method: 'POST', body: JSON.stringify({ endpoint: subscription.endpoint }) }),
    ])
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([end().catch(() => {}), new Promise<void>((resolve) => { timer = setTimeout(resolve, LOGOUT_WAIT_MS) })])
  clearTimeout(timer)
}

/**
 * 페이지를 열 때 이 브라우저에 남은 다른 계정의 구독을 끊는다. 로그인하지 않은 것처럼 보이는 것만으로는 끊지 않는다.
 * 인터넷이 잠깐 끊겨도 그렇게 보이기 때문이다.
 */
export async function syncWebPush(signedInUser: string | null): Promise<void> {
  try {
    const owner = readOwner()
    if (owner !== ENDING && (!signedInUser || owner === signedInUser)) return
    const subscription = await currentWebPush()
    if (!subscription) return rememberWebPushOwner(null)
    if (owner === ENDING) return await unsubscribe(subscription)
    const mine = await serverEndpoints()
    if (!mine) return
    if (mine.includes(subscription.endpoint)) rememberWebPushOwner(signedInUser)
    else await unsubscribe(subscription)
  } catch { /* 다음에 페이지를 열 때 다시 한다. */ }
}
