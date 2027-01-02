'use client'

import { useEffect } from 'react'
import { markBookLinkClick } from '@/lib/opened-books'

/** Notes book links pressed anywhere on the site, before the router acts on them. */
export function OpenedBookMarker() {
  useEffect(() => {
    document.addEventListener('click', markBookLinkClick, true)
    return () => document.removeEventListener('click', markBookLinkClick, true)
  }, [])
  return null
}
