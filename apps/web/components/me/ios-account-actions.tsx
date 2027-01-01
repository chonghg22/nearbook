'use client'

import Link from 'next/link'
import { logOut } from '@/lib/auth/log-out'

/** iOS 앱에는 웹 머리글의 계정 메뉴가 없어 로그아웃과 계정 삭제를 내 책장 아래에 둔다. */
export function IosAccountActions() {
  return (
    <div className="mt-8 flex flex-wrap gap-3 border-t pt-6 text-sm">
      <button type="button" onClick={() => void logOut()} className="rounded-full border px-5 py-2 font-semibold text-gray-800">
        로그아웃
      </button>
      <Link href="/me/delete-account" className="inline-flex items-center px-3 py-2 text-gray-600 underline underline-offset-2">
        계정 삭제
      </Link>
    </div>
  )
}
