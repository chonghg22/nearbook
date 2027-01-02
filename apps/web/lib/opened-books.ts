import { useSyncExternalStore } from 'react'
import { isAndroidApp } from './android-app'
import { isIosApp } from './ios-app'

// Books a person opened or asked to check in this tab. Only these may ask the outside provider about nearby
// libraries (see docs/provider-acquisition-budgets.md). Like direct-search.ts: never in the address, and in
// sessionStorage so that reload and back keep working.
const STORAGE_KEY = 'nearbook:opened-books'
const MAX_ENTRIES = 50

const listeners = new Set<() => void>()
// Used when storage is blocked, so books opened inside the site still count until a full page load.
let memory: string[] = []

function entries(): string[] {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '[]')
    if (Array.isArray(stored)) return [...memory, ...stored.filter((item) => typeof item === 'string')]
  } catch { /* blocked or damaged storage */ }
  return memory
}

/** Call from the person's own action (opening a book, the check button), before navigating. */
export function markOpenedBook(isbn: string): void {
  const next = [isbn, ...entries().filter((item) => item !== isbn)].slice(0, MAX_ENTRIES)
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    memory = next
  }
  listeners.forEach((listener) => listener())
}

/** Everything in the iOS and Android apps is opened by a person, links from outside included. */
export function isOpenedByPerson(isbn: string): boolean {
  return entries().includes(isbn) || isIosApp() || isAndroidApp()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useOpenedByPerson(isbn: string): boolean {
  return useSyncExternalStore(subscribe, () => isOpenedByPerson(isbn), () => false)
}

/**
 * A plain click (or Enter) on a link to another book. Opening in a new tab is not marked, because the new tab
 * does not share this tab's storage; it shows the check button. Links to the book on screen only change the
 * reference library, which is not a request to check.
 */
export function markBookLinkClick(event: MouseEvent): void {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  const link = event.target instanceof Element ? event.target.closest('a') : null
  if (!link || link.target === '_blank' || link.origin !== window.location.origin) return
  const isbn = /^\/book\/([0-9Xx]+)\/?$/.exec(link.pathname)?.[1]
  if (isbn && link.pathname !== window.location.pathname) markOpenedBook(isbn)
}
