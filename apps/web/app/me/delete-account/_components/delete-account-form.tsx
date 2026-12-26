'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { DELETED_ITEMS, forgetDeletedAccountOnThisDevice } from '@/lib/account-deletion'
import { authFetch } from '@/lib/api-client'
import { createClient } from '@/lib/auth/client'
import { clearPwaCaches } from '@/lib/pwa-privacy.mjs'

function failureMessage(status: number | undefined, unconfirmed: boolean) {
  // An earlier attempt may have succeeded with its answer lost; signing in again would open a new account.
  if (status === 401 && unconfirmed)
    return '이미 삭제됐을 수 있습니다. 다시 로그인하면 빈 새 계정이 만들어질 수 있으니 로그인하지 말고, 확인이 필요하면 계정 삭제 안내에 있는 메일로 문의해 주세요.'
  if (status === 401) return '로그인이 끝나 계정을 삭제하지 못했습니다. 다시 로그인한 뒤 시도해 주세요.'
  if (status === 409) return '다른 계정으로 로그인이 바뀌어 삭제하지 않았습니다. 새로고침해 계정을 확인해 주세요.'
  return '삭제가 끝났는지 확인하지 못했습니다. 잠시 후 다시 눌러 주세요. 여러 번 눌러도 괜찮습니다.'
}

export function DeleteAccountForm({ nickname }: { nickname: string | null }) {
  const [confirmed, setConfirmed] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const unconfirmed = useRef(false)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (!confirmed || busy.current) return
    busy.current = true
    setPending(true)
    setError(null)

    const status = await authFetch('/auth-api/account', { method: 'DELETE', timeoutMs: 20_000 })
      .then((response) => response.status)
      .catch(() => undefined)
    if (status !== 200) {
      setError(failureMessage(status, unconfirmed.current))
      if (status !== 401 && status !== 409) unconfirmed.current = true
      setPending(false)
      busy.current = false
      return
    }

    // Same order as logout: keep the account boundary from navigating away before cleanup ends.
    document.documentElement.dataset.accountLogout = 'true'
    await forgetDeletedAccountOnThisDevice()
    await clearPwaCaches(window.caches, true).catch(() => {})
    await createClient().auth.signOut().catch(() => {})
    window.location.replace('/account-deletion/complete')
  }

  return (
    <div>
      <h1 className="text-2xl font-bold">계정 삭제</h1>
      <p className="mt-2 text-sm leading-6 text-gray-600">
        {nickname ? <><strong className="font-semibold text-gray-900">{nickname}</strong>님의 계정과 </> : '계정과 '}
        아래 정보를 바로 삭제합니다.
      </p>

      <section className="mt-6 rounded-2xl border p-5" aria-labelledby="deleted-items">
        <h2 id="deleted-items" className="font-semibold text-gray-900">삭제되는 것</h2>
        <ul className="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-gray-700">
          {DELETED_ITEMS.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </section>

      <p className="mt-4 rounded-md bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">
        삭제한 정보는 되돌릴 수 없습니다. 같은 카카오 계정으로 다시 로그인하면 빈 새 계정이 만들어집니다.
      </p>
      <p className="mt-4 text-sm leading-6 text-gray-600">
        남는 정보와 카카오 연결을 끊는 방법은{' '}
        <Link href="/account-deletion" className="font-semibold text-primary-700 hover:underline">계정 삭제 안내</Link>에서
        확인하세요.
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-gray-900">
          <input
            type="checkbox"
            checked={confirmed}
            disabled={pending}
            onChange={(event) => setConfirmed(event.target.checked)}
            className="mt-0.5 h-5 w-5 shrink-0 accent-red-600"
          />
          <span>위 정보가 삭제되고 되돌릴 수 없다는 것을 확인했습니다.</span>
        </label>

        {error && <p role="alert" className="rounded-md bg-red-50 px-4 py-3 text-sm leading-6 text-red-700">{error}</p>}

        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="submit"
            disabled={!confirmed || pending}
            className="rounded-full bg-red-600 px-5 py-3 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {pending ? '삭제하는 중…' : '계정 삭제'}
          </button>
          <Link href="/me" className="rounded-full border px-5 py-3 text-center text-sm font-medium text-gray-700 hover:bg-gray-50">
            취소
          </Link>
        </div>
      </form>
    </div>
  )
}
