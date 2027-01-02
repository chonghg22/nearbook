import path from 'node:path'
import type { NextConfig } from 'next'
import { isProductionApiEnvironment, resolvePublicApiBaseUrl, resolveServerApiBaseUrl } from './lib/api-base-url.mjs'

const production = isProductionApiEnvironment({
  vercelEnv: process.env.VERCEL_ENV,
  appEnv: process.env.APP_ENV,
})
// Validate both settings before Next starts building/static rendering.
resolvePublicApiBaseUrl(process.env.NEXT_PUBLIC_API_BASE_URL, production)
const serverApiBaseUrl = resolveServerApiBaseUrl({
  internalUrl: process.env.INTERNAL_API_URL,
  publicUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
  production,
})

const nextConfig: NextConfig = {
  // Self-hosted Docker image (apps/web/Dockerfile) runs the standalone server.
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  // 책 표지를 우리 서버가 복사·저장하지 않는다(도서관 정보나루 이용 조건). 이 값이 켜져 있으면
  // `/_next/image`는 404이고 모든 next/image가 원본 주소를 그대로 쓴다. 끄거나 remotePatterns를 더하지 않는다.
  images: { unoptimized: true },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${serverApiBaseUrl}/:path*`,
      },
    ]
  },
}

export default nextConfig
