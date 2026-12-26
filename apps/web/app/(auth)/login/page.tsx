import { Suspense } from 'react'
import { reviewLoginEnabled } from '@/lib/auth/api'
import { LoginInner } from './_components/login-inner'

// The API decides at request time whether the reviewer login exists.
export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const reviewLogin = await reviewLoginEnabled()
  return (
    <Suspense>
      <LoginInner reviewLogin={reviewLogin} />
    </Suspense>
  )
}
