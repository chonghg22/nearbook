import type { Metadata, Viewport } from 'next'
import 'pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'
import './globals.css'
import { SiteHeader } from '@/components/layout/site-header'
import { IosDataSource, SiteFooter } from '@/components/layout/site-footer'
import { EmailStatusBannerGate } from '@/components/banner/email-status-banner-gate'
import { LocationProvider } from '@/lib/use-location-context'
import { IosAppMode } from '@/components/layout/ios-app-mode'
import { OpenedBookMarker } from '@/components/book/opened-book-marker'
import { UmamiScript } from '@/components/layout/umami-script'
import { RegisterSW } from '@/components/pwa/register-sw'
import { InstallPrompt } from '@/components/pwa/install-prompt'
import { IosPushSync } from '@/components/pwa/ios-push-sync'
import { WebPushSync } from '@/components/pwa/web-push-sync'
import { PwaRouteTracker } from '@/components/pwa/pwa-route-tracker'
import { isProductionDeployment } from '@/lib/seo/deployment-environment'
import { getSiteOrigin } from '@/lib/seo/site-url'
import { DEFAULT_SHARE_IMAGE, buildVerificationMetadata, SITE_DESCRIPTION, SITE_NAME } from '@/lib/seo/metadata'

const isProduction = isProductionDeployment()

export const metadata: Metadata = {
  metadataBase: new URL(getSiteOrigin()),
  title: { template: `%s | ${SITE_NAME}`, default: '우리동네책 — 동네 도서관 책 찾기' },
  description: SITE_DESCRIPTION,
  applicationName: SITE_NAME,
  // canonical은 각 페이지가 직접 선언한다.
  // 루트에 두면 metadata를 선언하지 않은 모든 하위 페이지가 "/"를 상속해 색인에서 빠진다.
  openGraph: {
    type: 'website',
    siteName: SITE_NAME,
    locale: 'ko_KR',
    images: [{ url: DEFAULT_SHARE_IMAGE, width: 1200, height: 630, alt: '우리동네책 — 동네 도서관 책 찾기' }],
    title: '우리동네책 — 동네 도서관 책 찾기',
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    images: [DEFAULT_SHARE_IMAGE],
    title: '우리동네책 — 동네 도서관 책 찾기',
    description: SITE_DESCRIPTION,
  },
  robots: isProduction
    ? { index: true, follow: true, googleBot: { index: true, follow: true, 'max-image-preview': 'large', 'max-snippet': -1 } }
    : { index: false, follow: false, googleBot: { index: false, follow: false } },
  ...(buildVerificationMetadata() ? { verification: buildVerificationMetadata() } : {}),
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: '48x48', type: 'image/x-icon' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: '우리동네책',
  },
  formatDetection: {
    telephone: false,
  },
}

export const viewport: Viewport = {
  themeColor: '#0f172a',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const umamiWebsiteId = process.env.NEXT_PUBLIC_UMAMI_WEBSITE_ID
  const umamiSrc = process.env.NEXT_PUBLIC_UMAMI_SRC ?? "https://analytics.near-book.com/script.js"

  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <IosAppMode />
        <link rel="apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        {umamiWebsiteId && (
          <UmamiScript src={umamiSrc} websiteId={umamiWebsiteId} />
        )}
      </head>
      <body className="antialiased min-h-screen bg-canvas flex flex-col">
        <RegisterSW />
        <PwaRouteTracker />
        <IosPushSync />
        <WebPushSync />
        <LocationProvider>
          <SiteHeader />
          <EmailStatusBannerGate />
          <main className="flex-1">
            {children}
          </main>
          <OpenedBookMarker />
          <InstallPrompt />
          <IosDataSource />
          <SiteFooter />
        </LocationProvider>
      </body>
    </html>
  )
}
