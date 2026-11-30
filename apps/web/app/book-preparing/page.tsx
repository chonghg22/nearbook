import type { Metadata } from 'next'
import { BookRequest } from '../book-request/request-form'

export const metadata: Metadata = {
  title: '도서 정보 준비 중',
  robots: { index: false },
}

export default async function BookPreparingPage({ searchParams }: { searchParams: Promise<{ isbn?: string }> }) {
  const { isbn } = await searchParams
  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <h1 className="text-2xl font-bold">도서 정보 준비 중</h1>
      <p className="mt-4">아직 이 책의 정보가 준비되지 않았습니다. 로그인한 뒤 도서 정보를 가져올 수 있습니다.</p>
      <BookRequest isbn={typeof isbn === 'string' ? isbn : ''} preparing />
    </main>
  )
}
