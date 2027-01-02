import { redirectToLogin } from '@/lib/auth/login-redirect'
import { getServerSession } from '@/lib/auth/server'
import { LibraryCardsView } from './_components/library-cards-view'

export const metadata = { title: '내 도서관 | 우리동네책' }

export default async function LibrariesPage() {
  const session = await getServerSession()
  if (!session) return redirectToLogin()

  return <LibraryCardsView />
}
