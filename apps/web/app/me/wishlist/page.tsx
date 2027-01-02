import { redirectToLogin } from '@/lib/auth/login-redirect'
import { getServerSession } from '@/lib/auth/server'
import { WishlistView } from './_components/wishlist-view'

export const metadata = { title: '내 위시리스트 | 우리동네책' }

export default async function WishlistPage() {
  const session = await getServerSession()
  if (!session) return redirectToLogin()

  return <WishlistView />
}
