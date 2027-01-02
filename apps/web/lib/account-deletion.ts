import { forgetIosPush } from './ios-push'
import { LOCATION_STORAGE_KEY } from './location-state'
import { forgetSearchLibraries } from './search-library'
import { rememberWebPushOwner } from './web-push'

// One source for what account deletion removes, shared by the confirmation step and the public guide.
// Keep in step with OWNED_TABLES in apps/api/src/modules/account/account.service.ts
// and with forgetDeletedAccountOnThisDevice below.
export const DELETED_ITEMS = [
  '회원 정보(닉네임, 이메일이 있으면 이메일)와 카카오·Apple 로그인 연결 정보',
  '위시리스트와 메모, 내 도서관',
  '알림 설정, 알림 발송 기록, 푸시 알림 구독과 앱 기기 토큰',
  '계정과 연결된 이용 기록(검색, 본 책 등)',
  '계정과 연결된 오류신고·건의 내용',
  '모든 기기의 로그인 상태',
  '삭제할 때 쓴 기기에 저장된 내 도서관·내 동네와 도서관별 검색 기준',
]

/** Analytics ids of this browser (lib/analytics.ts). Dropping them starts a new, unrelated id. */
const LOCAL_ID_KEYS = ['nearbook-anonymous-id']
const SESSION_ID_KEYS = ['nearbook-session-id', 'nearbook-session-started-at', 'nearbook-source', 'nearbook-visit-marked']

/** Best effort: the server records are already gone, so nothing here may block the completion page. */
export async function forgetDeletedAccountOnThisDevice() {
  // My library may have been chosen before signing in, so logging out keeps it; deleting the account does not.
  forgetSearchLibraries()
  forgetIosPush()
  rememberWebPushOwner(null)
  try {
    window.localStorage.removeItem(LOCATION_STORAGE_KEY)
    for (const key of LOCAL_ID_KEYS) window.localStorage.removeItem(key)
    for (const key of SESSION_ID_KEYS) window.sessionStorage.removeItem(key)
  } catch {
    /* Storage may be blocked. */
  }
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const subscription = await registration?.pushManager?.getSubscription()
    await subscription?.unsubscribe()
  } catch {
    /* The server no longer has this subscription, so no push can be sent. */
  }
}
