'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/auth/client'
import { isIosApp } from '@/lib/ios-app'
import { syncIosPush } from '@/lib/ios-push'

/** iOS 앱에서 로그인할 때와 앱을 열 때 기기 등록을 맞춘다. 웹과 Android에서는 아무것도 하지 않는다. */
export function IosPushSync() {
  useEffect(() => {
    if (!isIosApp()) return
    let synced: string | null = null
    const { data: { subscription } } = createClient().auth.onAuthStateChange((_event, session) => {
      const user = session?.user.id ?? null
      if (user && user !== synced) void syncIosPush(user)
      synced = user
    })
    return () => subscription.unsubscribe()
  }, [])
  return null
}
