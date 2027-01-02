'use client'

import { logOut } from '@/lib/auth/log-out'

/** iOS 앱에는 웹 머리글의 계정 메뉴가 없어 로그아웃을 내 책장 아래에 둔다. 계정 삭제는 위 메뉴에 있다. */
export function IosAccountActions() {
  return (
    <div className="mt-8 border-t pt-6 text-sm">
      <button type="button" onClick={() => void logOut()} className="rounded-full border px-5 py-2 font-semibold text-gray-800">
        로그아웃
      </button>
    </div>
  )
}
