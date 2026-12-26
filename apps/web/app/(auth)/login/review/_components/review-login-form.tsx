'use client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useRef, useState } from 'react'
import { safeReturnPath } from '@/lib/auth-return-path'

const inputClass =
  'mt-1 w-full rounded-md border border-gray-300 px-3 py-2 focus:border-primary focus:outline-none'

/** The reader is an app store reviewer, so every line carries English too. */
function failureMessage(status: number | undefined) {
  if (status === 401) return '아이디 또는 비밀번호가 맞지 않습니다. (Incorrect username or password.)'
  if (status === 429) return '시도가 너무 많습니다. 15분 뒤에 다시 시도해 주세요. (Too many attempts. Please try again in 15 minutes.)'
  if (status === 404) return '지금은 심사용 로그인을 쓸 수 없습니다. (Reviewer sign-in is currently turned off.)'
  return '로그인하지 못했습니다. 잠시 후 다시 시도해 주세요. (Could not sign in. Please try again shortly.)'
}

export function ReviewLoginForm() {
  const next = safeReturnPath(useSearchParams().get('next'))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy.current) return
    const form = new FormData(event.currentTarget)
    busy.current = true
    setPending(true)
    setError(null)
    const status = await fetch('/auth-api/review-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: String(form.get('username')).trim(), password: form.get('password') }),
    })
      .then((response) => response.status)
      .catch(() => undefined)
    // A full load, as after Kakao, so every server component reads the new session.
    if (status === 200) return window.location.replace(next)
    setError(failureMessage(status))
    setPending(false)
    busy.current = false
  }

  return (
    <div className="max-w-sm mx-auto px-4 py-16">
      <h1 className="text-center text-2xl font-bold">심사용 로그인</h1>
      <p className="mb-8 mt-1 text-center text-sm text-gray-500">Reviewer sign-in</p>
      <p className="mb-6 text-sm leading-6 text-gray-600">
        앱 심사 담당자만 사용합니다. 일반 이용자는 카카오로 로그인해 주세요.
        <span lang="en" className="block">For app store reviewers only. Use the username and password provided to you.</span>
      </p>
      {/* method=post keeps the password out of the URL if this is submitted before the script loads. */}
      <form method="post" onSubmit={handleSubmit} className="space-y-4">
        <label className="block text-sm font-medium">
          아이디 (Username)
          <input name="username" required maxLength={64} autoComplete="username" autoCapitalize="none" autoCorrect="off" spellCheck={false} className={inputClass} />
        </label>
        <label className="block text-sm font-medium">
          비밀번호 (Password)
          <input name="password" type="password" required maxLength={128} autoComplete="current-password" className={inputClass} />
        </label>
        {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={pending}
          className="w-full rounded-md bg-primary py-2.5 text-white font-medium hover:bg-primary-700 disabled:opacity-50"
        >
          {pending ? '로그인 중… (Signing in…)' : '로그인 (Sign in)'}
        </button>
      </form>
      <Link
        href={`/login?next=${encodeURIComponent(next)}`}
        prefetch={false}
        className="mt-6 block py-2 text-center text-xs text-gray-600 underline hover:text-gray-900"
      >
        카카오 로그인으로 돌아가기 (Back)
      </Link>
    </div>
  )
}
