import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { RETURN_PATH_HEADER, safeReturnPath } from '../auth-return-path'

/** 로그인한 뒤 열려던 /me 화면으로 돌아오게 한다. 그 밖의 주소는 받지 않는다. */
export async function redirectToLogin(): Promise<never> {
  const path = safeReturnPath((await headers()).get(RETURN_PATH_HEADER))
  redirect(`/login?next=${encodeURIComponent(/^\/me(?:[/?]|$)/.test(path) ? path : '/me')}`)
}
