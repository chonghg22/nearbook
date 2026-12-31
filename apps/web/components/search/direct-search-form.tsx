'use client'

import type { ReactNode } from 'react'
import { markDirectSearch } from '@/lib/direct-search'

/** A plain GET form to /search that still works without scripts. */
export function DirectSearchForm({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <form
      action="/search"
      method="get"
      className={className}
      onSubmit={(event) => markDirectSearch(String(new FormData(event.currentTarget).get('q') ?? ''))}
    >
      {children}
    </form>
  )
}
