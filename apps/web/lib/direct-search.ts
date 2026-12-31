import { useSyncExternalStore } from 'react'
import { resolveSearchInput } from '@nearbook/shared-types'

// Searches the visitor entered in this tab. Only these may ask the outside provider (see
// docs/provider-acquisition-budgets.md). Kept out of the address so that a shared, crawled or indexed
// search URL never carries it, and in sessionStorage so that reload and back keep working.
const STORAGE_KEY = 'nearbook:direct-searches'
const MAX_ENTRIES = 50

const listeners = new Set<() => void>()
// Used when storage is blocked, so in-app searches still count until a full page load.
let memory: string[] = []

/** Page and sort are left out: they show the same search. */
function searchKey(query: string, searchType?: string): string {
  const input = resolveSearchInput(query, searchType)
  return JSON.stringify([input.searchType, input.q])
}

function entries(): string[] {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? 'null')
    if (Array.isArray(stored)) return stored.filter((item) => typeof item === 'string')
  } catch { /* blocked or damaged storage */ }
  return memory
}

/** Call from the visitor's own action (submit, button), before navigating. Never from a link. */
export function markDirectSearch(query: string, searchType?: string): void {
  const key = searchKey(query, searchType)
  memory = [key, ...entries().filter((item) => item !== key)].slice(0, MAX_ENTRIES)
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(memory))
  } catch { /* memory still has it */ }
  listeners.forEach((listener) => listener())
}

export function isDirectSearch(query: string, searchType?: string): boolean {
  return entries().includes(searchKey(query, searchType))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Re-renders when the search on screen is entered again by hand, even if the address stays the same. */
export function useDirectSearch(query: string, searchType?: string): boolean {
  return useSyncExternalStore(subscribe, () => isDirectSearch(query, searchType), () => false)
}
