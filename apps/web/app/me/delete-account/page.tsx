import { redirectToLogin } from '@/lib/auth/login-redirect'
import { getServerSession } from '@/lib/auth/server'
import { DeleteAccountForm } from './_components/delete-account-form'

export const metadata = { title: '계정 삭제 | 우리동네책' }

export default async function DeleteAccountPage() {
  const session = await getServerSession()

  if (!session) {
    return redirectToLogin()
  }

  return <DeleteAccountForm nickname={session.user.user_metadata.nickname ?? null} />
}
