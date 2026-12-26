// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { forgetDeletedAccountOnThisDevice } from './account-deletion'
import { libraryLocation, LOCATION_STORAGE_KEY } from './location-state'
import { readSearchLibrary, rememberSearchLibrary, SEARCH_LIBRARY_STORAGE_KEY } from './search-library'

const library = libraryLocation({ id: 111314, name: '검증 도서관', lat: 37.5, lng: 127 })!
beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

it('forgets my library and per-library search references, and keeps unrelated settings', async () => {
  localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(library))
  localStorage.setItem('nearbook-anonymous-id', 'anon')
  localStorage.setItem('preferredMap', 'naver')
  const key = rememberSearchLibrary(library)
  expect(localStorage.getItem(SEARCH_LIBRARY_STORAGE_KEY)).not.toBeNull()

  await forgetDeletedAccountOnThisDevice()

  expect(Object.keys(localStorage)).toEqual(['preferredMap'])
  expect(readSearchLibrary(key)).toBeNull() // also gone from memory
})

it('finishes when the browser blocks storage', async () => {
  vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => { throw new DOMException('blocked', 'SecurityError') })
  await expect(forgetDeletedAccountOnThisDevice()).resolves.toBeUndefined()
})
