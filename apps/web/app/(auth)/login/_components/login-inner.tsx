'use client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useRef, useState } from 'react'
import { safeReturnPath } from '@/lib/auth-return-path'
import { AppleLoginButton } from './apple-login-button'

export function LoginInner({ reviewLogin, appleLogin = false }: { reviewLogin: boolean; appleLogin?: boolean }) {
  const params = useSearchParams()
  const next = safeReturnPath(params.get('next'))
  const [pending, setPending] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(
    params.get('error') === 'auth' ? '로그인이 완료되지 않았습니다. 다시 시도해 주세요.' : null
  )
  const busy = useRef(false)

  function start() {
    if (busy.current) return false
    busy.current = true
    setPending(true)
    setErrorMessage(null)
    return true
  }

  function end(message: string | null) {
    busy.current = false
    setPending(false)
    setErrorMessage(message)
  }

  function handleKakaoLogin() {
    if (!start()) return
    // The server route binds a one-time state to this browser and redirects to Kakao (profile_nickname only).
    window.location.href = `/auth/kakao?next=${encodeURIComponent(next)}`
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-16 text-center">
      <h1 className="text-2xl font-bold mb-2">로그인</h1>
      <p className="text-gray-500 mb-8 text-sm">즐겨찾기·위시리스트를 사용하려면 로그인하세요.</p>
      <button
        type="button"
        onClick={handleKakaoLogin}
        disabled={pending}
        className="w-full py-4 bg-yellow-300 hover:bg-yellow-400 rounded-xl font-semibold text-lg transition-colors disabled:opacity-50"
      >
        {pending ? '로그인 연결 중…' : '🟡 카카오로 시작하기'}
      </button>
      {appleLogin && <AppleLoginButton next={next} disabled={pending} onStart={start} onEnd={end} />}
      {errorMessage && (
        <p role="alert" className="mt-3 text-sm text-red-600">
          {errorMessage}
        </p>
      )}
      <p className="text-xs text-gray-500 mt-6">검색·도서관 보기는 로그인 없이 사용 가능합니다</p>
      {reviewLogin && (
        <Link
          href={`/login/review?next=${encodeURIComponent(next)}`}
          prefetch={false}
          className="mt-4 inline-block px-3 py-2 text-xs text-gray-600 underline hover:text-gray-900"
        >
          심사용 로그인 (Reviewer sign-in)
        </Link>
      )}
    </div>
  )
}
