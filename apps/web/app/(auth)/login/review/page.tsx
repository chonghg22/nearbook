import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { reviewLoginEnabled } from '@/lib/auth/api'
import { ReviewLoginForm } from './_components/review-login-form'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: '심사용 로그인' }

export default async function ReviewLoginPage() {
  if (!(await reviewLoginEnabled())) notFound()
  return (
    <Suspense>
      <ReviewLoginForm />
    </Suspense>
  )
}
