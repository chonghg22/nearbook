import { headers } from 'next/headers'
import { Suspense } from 'react'
import { appleLoginEnabled, reviewLoginEnabled } from '@/lib/auth/api'
import { isIosAppUserAgent } from '@/lib/ios-app'
import { LoginInner } from './_components/login-inner'

// The API decides at request time whether the reviewer and Apple logins exist.
export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const iosApp = isIosAppUserAgent((await headers()).get('user-agent'))
  const [reviewLogin, appleLogin] = await Promise.all([reviewLoginEnabled(), iosApp && appleLoginEnabled()])
  return (
    <Suspense>
      <LoginInner reviewLogin={reviewLogin} appleLogin={appleLogin} />
    </Suspense>
  )
}
