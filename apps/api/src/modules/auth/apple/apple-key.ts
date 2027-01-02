import { createPrivateKey } from 'crypto'

/** Reads a `.p8` key from one environment line: real line breaks, `\n` text, or the whole file in base64. */
export function parseApplePrivateKey(value: string | undefined): string | null {
  const raw = value?.trim()
  if (!raw) return null
  const pem = raw.includes('BEGIN') ? raw.replace(/\\n/g, '\n') : Buffer.from(raw, 'base64').toString('utf8')
  try {
    const key = createPrivateKey(pem)
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? pem : null
  } catch {
    return null
  }
}

/** Team and key ids are always ten characters. */
export const isAppleId = (value: string | undefined): value is string => /^[A-Z0-9]{10}$/.test(value ?? '')
