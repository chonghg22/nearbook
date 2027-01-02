import { createClient } from './client'
import { clearPwaCaches } from '../pwa-privacy.mjs'

/** 화면과 캐시에서 개인 자료를 지우고 서버 세션을 끝낸 뒤 홈으로 간다. */
export async function logOut() {
  document.documentElement.dataset.accountLogout = 'true'
  document.body.style.visibility = 'hidden'
  await clearPwaCaches(window.caches, true).catch(() => {})
  // Revokes the server session and clears the httpOnly session cookies.
  await createClient().auth.signOut().catch(() => {})

  window.location.replace('/')
}
