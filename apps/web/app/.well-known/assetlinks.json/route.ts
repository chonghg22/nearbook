import { NextResponse } from 'next/server'
import { buildAssetLinks } from '@/lib/android-app'

export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json(buildAssetLinks())
}
