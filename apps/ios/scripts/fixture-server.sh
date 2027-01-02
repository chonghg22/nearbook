#!/bin/sh
# 흐름 시험용 로컬 서버. apps/web/playwright.config.ts의 webServer 설정과 같은 값을 쓴다.
set -eu
cd "$(dirname "$0")/../../web"
node e2e/server.mjs &
api=$!
trap 'kill "$api" 2>/dev/null' EXIT
trap 'exit 130' INT TERM
INTERNAL_API_URL=http://127.0.0.1:4101 NEXT_PUBLIC_API_BASE_URL=/api \
AUTH_JWT_SECRET=isolated-e2e-auth-secret-0123456789abcdef KAKAO_REST_API_KEY= \
APP_ENV=test VERCEL_ENV=development \
DATABASE_URL=postgres://unused:unused@127.0.0.1:1/unused \
NEXT_PUBLIC_NAVER_MAP_CLIENT_ID= NEXT_PUBLIC_GA_ID= \
node e2e/start.mjs
