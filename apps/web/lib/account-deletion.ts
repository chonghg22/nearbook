// One source for what account deletion removes, shared by the confirmation step and the public guide.
// Keep in step with OWNED_TABLES in apps/api/src/modules/account/account.service.ts.
export const DELETED_ITEMS = [
  '회원 정보(닉네임, 이메일이 있으면 이메일)와 카카오 로그인 연결 정보',
  '위시리스트와 메모, 내 도서관',
  '알림 설정, 알림 발송 기록, 푸시 알림 구독',
  '로그인한 상태에서 남긴 이용 기록(검색, 본 책 등)',
  '로그인한 상태에서 보낸 오류신고·건의 내용',
  '모든 기기의 로그인 상태',
]

/** Analytics ids of this browser (lib/analytics.ts). Dropping them starts a new, unrelated id. */
const LOCAL_ID_KEYS = ['nearbook-anonymous-id']
const SESSION_ID_KEYS = ['nearbook-session-id', 'nearbook-session-started-at', 'nearbook-source', 'nearbook-visit-marked']

/** Best effort: the server records are already gone, so nothing here may block the completion page. */
export async function forgetDeletedAccountOnThisDevice() {
  try {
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
