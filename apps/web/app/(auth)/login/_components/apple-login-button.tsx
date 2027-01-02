'use client'

import { useSyncExternalStore } from 'react'
import { askIosApp, hasIosBridge, IosBridgeError } from '@/lib/ios-bridge'

const MESSAGES = {
  unavailable: '이 기기에서는 Apple로 로그인할 수 없습니다.',
  failed: 'Apple 로그인이 완료되지 않았습니다. 다시 시도해 주세요.',
}

async function post(path: string, body: object = {}) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new IosBridgeError('failed')
  return response.json()
}

interface Props {
  next: string
  disabled: boolean
  onStart: () => boolean
  onEnd: (message: string | null) => void
}

/** iOS 앱에서만 나온다. 일반 웹에 보일지는 정하지 않았다. */
export function AppleLoginButton({ next, disabled, onStart, onEnd }: Props) {
  const available = useSyncExternalStore(() => () => {}, hasIosBridge, () => false)
  if (!available) return null

  async function signIn() {
    if (!onStart()) return
    try {
      const { nonce } = (await post('/auth-api/apple/nonce')) as { nonce: string }
      const { identityToken, authorizationCode, fullName } = await askIosApp('apple-sign-in', { nonce })
      await post('/auth-api/apple/session', { identityToken, authorizationCode, fullName })
      window.location.replace(next)
    } catch (error) {
      const reason = error instanceof IosBridgeError ? error.reason : 'failed'
      onEnd(reason === 'canceled' ? null : MESSAGES[reason])
    }
  }

  return (
    <button
      type="button"
      onClick={() => void signIn()}
      disabled={disabled}
      className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-black py-4 text-lg font-semibold text-white disabled:opacity-50"
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="h-5 w-5 fill-current">
        <path d="M17.05 12.54c-.03-2.6 2.12-3.85 2.22-3.91-1.21-1.77-3.09-2.01-3.76-2.04-1.6-.16-3.12.94-3.93.94-.81 0-2.06-.92-3.39-.89-1.74.03-3.35 1.01-4.25 2.57-1.81 3.14-.46 7.79 1.3 10.34.86 1.25 1.89 2.65 3.24 2.6 1.3-.05 1.79-.84 3.36-.84 1.57 0 2.01.84 3.39.81 1.4-.02 2.28-1.27 3.14-2.53.99-1.45 1.4-2.85 1.42-2.93-.03-.01-2.72-1.04-2.74-4.12zM14.47 4.9c.71-.87 1.2-2.07 1.06-3.27-1.03.04-2.28.69-3.02 1.55-.66.77-1.24 2-1.09 3.18 1.15.09 2.33-.59 3.05-1.46z" />
      </svg>
      Apple로 로그인
    </button>
  )
}
