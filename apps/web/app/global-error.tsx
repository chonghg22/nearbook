'use client'

import './globals.css'
import { BrandMark } from '@/components/layout/brand-mark'
import { PageMessage, primaryAction, secondaryAction } from '@/components/page-message'

// Replaces the root layout, so it brings its own document and uses plain links instead of the router.
/* eslint-disable @next/next/no-html-link-for-pages */
export default function GlobalError() {
  return (
    <html lang="ko">
      <head>
        <title>화면을 열지 못했어요 | 우리동네책</title>
      </head>
      <body className="min-h-screen bg-canvas antialiased">
        <header className="border-b border-gray-200 bg-white">
          <div className="mx-auto flex h-16 max-w-7xl items-center px-4 lg:px-8">
            <a href="/" className="flex items-center gap-2">
              <BrandMark />
              <span className="text-lg font-bold">우리동네책</span>
            </a>
          </div>
        </header>
        <main>
          <PageMessage
            alert
            title="화면을 열지 못했어요"
            description="잠깐 생긴 문제일 수 있어요. 다시 시도해도 열리지 않으면 잠시 뒤에 다시 들어와 주세요."
          >
            <button type="button" onClick={() => window.location.reload()} className={primaryAction}>다시 시도</button>
            <a href="/search" className={secondaryAction}>책 검색</a>
            <a href="/" className={secondaryAction}>홈으로</a>
          </PageMessage>
        </main>
      </body>
    </html>
  )
}
