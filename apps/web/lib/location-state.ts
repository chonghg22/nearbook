import { currentDistricts, regionDisplay, regionOf } from '@nearbook/shared-types'
import { REGION_COORDS, REGION_TREE } from './region-coords'
import { REGION_MAP } from './region-districts'

export interface GpsLocation {
  mode: 'gps'
  lat: number
  lng: number
  label: string
  isSaved?: boolean
}
export interface RegionLocation {
  mode: 'region'
  regionSlug: string
  lat: number
  lng: number
  label: string
}
export interface LibraryLocation {
  mode: 'library'
  libraryId: number
  libraryName: string
  lat: number
  lng: number
  label: string
}
export type LocationMode = 'gps' | 'region' | 'library'
export type LocationContext = GpsLocation | RegionLocation | LibraryLocation
export const LOCATION_STORAGE_KEY = 'nearbook_location_ctx'

export function validCoordinates(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    Math.abs(lat) <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    Math.abs(lng) <= 180
  )
}
/**
 * 기기가 알려 준 위치는 소수점 셋째 자리(약 100m)까지만 쓴다. 가까운 도서관을 찾는 데는 충분하다.
 * 고른 지역이나 도서관의 좌표는 사용자의 위치가 아니므로 줄이지 않는다.
 */
export function coarseCoordinates(lat: number, lng: number): { lat: number; lng: number } {
  return { lat: Math.round(lat * 1000) / 1000, lng: Math.round(lng * 1000) / 1000 }
}
export function regionLocation(slug: string): RegionLocation | null {
  if (!Object.hasOwn(REGION_COORDS, slug)) return null
  const coord = REGION_COORDS[slug]!
  const province = REGION_TREE.find((sido) => sido.children.includes(slug))
  if (!province) return null
  const label = regionDisplay(
    coord.label.endsWith(' 전체') ? province.label : `${province.label} ${coord.label}`
  )
  return { mode: 'region', regionSlug: slug, lat: coord.lat, lng: coord.lng, label }
}
export const DEFAULT_LOCATION: RegionLocation = regionLocation('seoul')!

/**
 * "경기도/이천시". 시·군·구가 없는 세종은 "세종특별자치시/".
 * 없어진 구(인천 동구·중구·서구)로 저장된 값은 기준점이 있는 지금의 구로 읽는다.
 */
export function districtLocation(
  sido: string,
  sigungu: string,
  center: { lat: number; lng: number }
): RegionLocation | null {
  if (!Object.hasOwn(REGION_MAP, sido) || !validCoordinates(center.lat, center.lng)) return null
  const districts = REGION_MAP[sido]!
  const known = regionOf(sido)
  const district = known ? currentDistricts(known, sigungu, center)[0]! : sigungu
  if (districts.length ? !districts.includes(district) : district !== '') return null
  return {
    mode: 'region',
    regionSlug: `${sido}/${district}`,
    lat: center.lat,
    lng: center.lng,
    label: regionDisplay(district ? `${sido} ${district}` : sido),
  }
}
export function districtOf(location: LocationContext): { sido: string; sigungu: string } | null {
  if (location.mode !== 'region' || !location.regionSlug.includes('/')) return null
  const [sido = '', sigungu = ''] = location.regionSlug.split('/')
  return { sido, sigungu }
}
/** 계측용 구분. 지역·도서관 이름과 좌표는 담지 않는다. GPS로 고른 곳은 동네로 센다. */
export type ReferenceKind = 'none' | 'region' | 'library'
export function referenceKind(location: LocationContext, isSet: boolean): ReferenceKind {
  return !isSet ? 'none' : location.mode === 'library' ? 'library' : 'region'
}
export function libraryLocation(lib: {
  id: number
  name: string
  lat: number
  lng: number
}): LibraryLocation | null {
  if (
    !Number.isSafeInteger(lib.id) ||
    lib.id <= 0 ||
    typeof lib.name !== 'string' ||
    !lib.name.trim() ||
    lib.name.length > 200 ||
    !validCoordinates(lib.lat, lib.lng)
  )
    return null
  const name = lib.name.trim()
  return {
    mode: 'library',
    libraryId: lib.id,
    libraryName: name,
    label: name,
    lat: lib.lat,
    lng: lib.lng,
  }
}
/**
 * Treat storage as untrusted; an old GPS fix is not the current position.
 * null means nothing usable was chosen, which is different from having chosen Seoul.
 */
export function restoreChoice(saved: string | null): LocationContext | null {
  try {
    const row = JSON.parse(saved ?? 'null')
    if (!row || typeof row !== 'object') return null
    if (row.mode === 'region' && typeof row.regionSlug === 'string') {
      const [sido, sigungu, extra] = row.regionSlug.split('/')
      return sigungu === undefined
        ? regionLocation(row.regionSlug)
        : extra === undefined
          ? districtLocation(sido, sigungu, { lat: row.lat, lng: row.lng })
          : null
    }
    if (row.mode === 'library')
      return libraryLocation({
        id: row.libraryId,
        name: row.libraryName,
        lat: row.lat,
        lng: row.lng,
      })
    if (row.mode === 'gps' && validCoordinates(row.lat, row.lng))
      return {
        mode: 'gps',
        ...coarseCoordinates(row.lat, row.lng),
        label: '저장된 GPS 위치',
        isSaved: true,
      }
  } catch {
    /* invalid JSON/storage is the normal first-visit fallback */
  }
  return null
}
export function restoreLocation(saved: string | null): LocationContext {
  return restoreChoice(saved) ?? DEFAULT_LOCATION
}
export function locationDescription(location: LocationContext, isSet = true) {
  if (location.mode === 'region')
    return {
      title: isSet ? '내 동네' : '기준 지역',
      label: location.label,
      detail: districtOf(location)
        ? '이 지역 도서관들의 가운데에 있는 도서관 주변을 조회합니다. 내 현재 위치가 아닙니다.'
        : '선택 지역의 중심 좌표 주변을 조회합니다. 내 현재 위치가 아닙니다.',
    }
  if (location.mode === 'library')
    return {
      title: '내 도서관',
      label: location.libraryName,
      detail: '선택한 도서관의 좌표 주변을 조회합니다. 내 현재 위치가 아닙니다.',
    }
  return {
    title: location.isSaved ? '저장된 GPS 기준' : 'GPS 기준',
    label: location.label,
    detail: location.isSaved
      ? '이전에 저장한 좌표입니다. 현재 위치는 다시 확인해 주세요.'
      : '방금 확인한 GPS 좌표 주변을 조회합니다.',
  }
}
