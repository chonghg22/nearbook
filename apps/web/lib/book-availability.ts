// Edge-safe: used by middleware before a book detail page renders.
import { isProductionApiEnvironment, resolveServerApiBaseUrl } from './api-base-url.mjs'

const TIMEOUT_MS = 8_000
/** 정보나루 일일 한도·일시 장애는 보통 몇 시간 안에 풀린다. 크롤러에게 그때 다시 오라고 알린다. */
export const BOOK_RETRY_AFTER_SECONDS = 3_600

const BOOK_PATH = /^\/book\/([^/]+)\/?$/

/** `/book/<isbn>` 경로면 ISBN을, 아니면 null을 돌려준다. */
export function bookIsbnFromPath(pathname: string): string | null {
  const match = BOOK_PATH.exec(pathname)
  if (!match?.[1]) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return null
  }
}

function apiBase() {
  return resolveServerApiBaseUrl({
    internalUrl: process.env.INTERNAL_API_URL,
    publicUrl: process.env.NEXT_PUBLIC_API_BASE_URL,
    production: isProductionApiEnvironment({ vercelEnv: process.env.VERCEL_ENV, appEnv: process.env.APP_ENV }),
  })
}

export async function bookAvailability(
  isbn: string,
  fetchImpl: typeof fetch = fetch,
): Promise<'ready' | 'unacquired' | 'unavailable'> {
  try {
    const response = await fetchImpl(`${apiBase()}/books/${encodeURIComponent(isbn)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    // Only the explicit acquisition state gets the preparation page.
    if (response.status === 409) {
      const body = await response.json().catch(() => null)
      return body?.code === 'BOOK_NOT_ACQUIRED' ? 'unacquired' : 'ready'
    }
    return response.status === 429 || response.status >= 500 ? 'unavailable' : 'ready'
  } catch {
    // 설정 오류·네트워크 오류·시간 초과: 페이지도 같은 이유로 실패한다.
    return 'unavailable'
  }
}

export function bookUnavailableResponse(isbn?: string, head = false): Response {
  const title = '도서 정보를 잠시 불러올 수 없습니다'
  const message = '지금은 도서 정보를 가져오기 어렵습니다. 잠시 후 다시 시도해 주세요.'
  const action = isbn && /^(?:97[89]\d{10}|\d{9}[\dXx])$/.test(isbn)
    ? `<p><a href="/book-request?isbn=${encodeURIComponent(isbn)}">도서 정보 가져오기</a></p>` : ''
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} | 우리동네책</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:20vh auto;padding:0 1.5rem;line-height:1.6;color:#212529"><h1 style="font-size:1.25rem">${title}</h1><p>${message}</p>${action}<p><a href="/">우리동네책 홈으로</a></p></body></html>`
  return new Response(head ? null : html, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Retry-After': String(BOOK_RETRY_AFTER_SECONDS),
      'Cache-Control': 'no-store',
    },
  })
}
