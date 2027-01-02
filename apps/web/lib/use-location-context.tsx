'use client'

import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react'
import {
  DEFAULT_LOCATION,
  LOCATION_STORAGE_KEY,
  districtLocation,
  libraryLocation,
  referenceKind,
  regionLocation,
  restoreChoice,
} from './location-state'
import type { GpsLocation, LocationContext } from './location-state'
import { GpsError, requestBrowserLocation } from './location-gps'
import { forgetSearchLibraries } from './search-library'
import { trackEvent } from './analytics'
export type {
  GpsLocation,
  RegionLocation,
  LibraryLocation,
  LocationMode,
  LocationContext,
} from './location-state'

interface LocationContextValue {
  /** The chosen reference, or Seoul while nothing is chosen. */
  location: LocationContext
  /** false: nothing chosen yet, so `location` is only the Seoul fallback. */
  isSet: boolean
  isLoaded: boolean
  /** true: the browser refused to store the choice, so it lasts only until this page is reloaded. */
  saveFailed: boolean
  requestGps: (signal?: AbortSignal) => Promise<GpsLocation>
  selectRegion: (regionSlug: string) => void
  selectDistrict: (
    sido: string,
    sigungu: string,
    center: { lat: number; lng: number }
  ) => boolean
  /** @returns false when the library has no usable coordinates; the choice is then unchanged */
  selectLibrary: (lib: { id: number; name: string; lat: number; lng: number }) => boolean
  clearLocation: () => void
  toSearchParams: () => Record<string, string>
}

const Context = createContext<LocationContextValue | undefined>(undefined)

export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [choice, setChoice] = useState<LocationContext | null>(null)
  const [isLoaded, setIsLoaded] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)
  const version = useRef(0)
  const mounted = useRef(false)
  const location = choice ?? DEFAULT_LOCATION
  const isSet = choice !== null

  // localStorage에서 복원
  useEffect(() => {
    mounted.current = true
    version.current++
    try {
      const saved = localStorage.getItem(LOCATION_STORAGE_KEY)
      const restored = restoreChoice(saved)
      setChoice(restored)
      // 예전에 그대로 저장한 정밀한 GPS 좌표를 줄인 값으로 바꿔 둔다.
      if (restored?.mode === 'gps') {
        const { lat, lng } = JSON.parse(saved!)
        if (lat !== restored.lat || lng !== restored.lng)
          localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(restored))
      }
    } catch {
      // ignore
    }
    setIsLoaded(true)
    return () => {
      mounted.current = false
    }
  }, [])

  const setLocation = useCallback((ctx: LocationContext) => {
    version.current++
    forgetSearchLibraries()
    setChoice(ctx)
    try {
      localStorage.setItem(LOCATION_STORAGE_KEY, JSON.stringify(ctx))
      setSaveFailed(false)
    } catch {
      setSaveFailed(true)
    }
    void trackEvent('reference_set', { referenceKind: referenceKind(ctx, true) })
  }, [])

  const clearLocation = useCallback(() => {
    version.current++
    forgetSearchLibraries()
    setChoice(null)
    setSaveFailed(false)
    try {
      localStorage.removeItem(LOCATION_STORAGE_KEY)
    } catch {
      // ignore
    }
    void trackEvent('reference_clear', { referenceKind: referenceKind(location, isSet) })
  }, [location, isSet])

  const requestGps = useCallback(
    async (signal?: AbortSignal): Promise<GpsLocation> => {
      const current = ++version.current
      const coords = await requestBrowserLocation(navigator.geolocation, signal)
      if (!mounted.current || version.current !== current || signal?.aborted)
        throw new GpsError('cancelled')
      const ctx: GpsLocation = { mode: 'gps', ...coords, label: '현재 GPS 위치' }
      setLocation(ctx)
      return ctx
    },
    [setLocation]
  )

  const selectRegion = useCallback(
    (regionSlug: string) => {
      const ctx = regionLocation(regionSlug)
      if (ctx) setLocation(ctx)
    },
    [setLocation]
  )

  const selectDistrict = useCallback(
    (sido: string, sigungu: string, center: { lat: number; lng: number }) => {
      const ctx = districtLocation(sido, sigungu, center)
      if (ctx) setLocation(ctx)
      return ctx !== null
    },
    [setLocation]
  )

  const selectLibrary = useCallback(
    (lib: { id: number; name: string; lat: number; lng: number }) => {
      const ctx = libraryLocation(lib)
      if (ctx) setLocation(ctx)
      return ctx !== null
    },
    [setLocation]
  )

  const toSearchParams = useCallback((): Record<string, string> => {
    if (location.mode === 'library') {
      return { libraryId: String(location.libraryId) }
    }
    if (location.mode === 'region') {
      return {
        regionSlug: location.regionSlug,
        lat: String(location.lat),
        lng: String(location.lng),
      }
    }
    return {
      lat: String(location.lat),
      lng: String(location.lng),
    }
  }, [location])

  return (
    <Context.Provider
      value={{
        location,
        isSet,
        isLoaded,
        saveFailed,
        requestGps,
        selectRegion,
        selectDistrict,
        selectLibrary,
        clearLocation,
        toSearchParams,
      }}
    >
      {children}
    </Context.Provider>
  )
}

export function useLocationContext() {
  const context = useContext(Context)
  if (context === undefined) {
    throw new Error('useLocationContext must be used within a LocationProvider')
  }
  return context
}
