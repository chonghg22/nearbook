'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/auth/client'
import { syncWebPush } from '@/lib/web-push'

/** 로그아웃했거나 계정을 바꾼 브라우저에 앞 계정의 웹 푸시가 남지 않게 한다. Android 앱도 같은 웹이라 함께 적용된다. */
export function WebPushSync() {
  useEffect(() => {
    let last: string | null | undefined
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      // 로그아웃하는 중에는 그쪽이 직접 지운다.
      if (document.documentElement.dataset.accountLogout === 'true') return
      const user = session?.user.id ?? null
      if (user !== last) void syncWebPush(user)
      last = user
    })
    return () => subscription.unsubscribe()
  }, [])
  return null
}
