import { REGIONS, currentDistricts, regionOf } from '@nearbook/shared-types'
import type { FetchJson } from './sitemap-source'

export type DirectoryLibrary = {
  id: number
  name: string
  address: string
  region: string
  lat?: number
  lng?: number
}
export type RegionDirectoryEntry = {
  slug: string
  name: string
  libraries: DirectoryLibrary[]
  districts: string[]
}
export const MIN_REGION_LIBRARIES = 3

/** Slugs are stable public URLs. Old and new administrative names resolve to the same slug. */
export function buildRegionDirectory(libraries: DirectoryLibrary[]): RegionDirectoryEntry[] {
  return REGIONS.flatMap((definition) => {
    const rows = libraries
      .filter((library) => {
        const parts = library.region.trim().split(/\s+/)
        // A bare province or polluted administrative name cannot create a landing.
        // Sejong is a single-tier city and legitimately has no district.
        return (
          regionOf(library.region) === definition &&
          ((parts.length > 1 && /^[가-힣]{2,}$/.test(parts[1] ?? '')) ||
            (parts.length === 1 && definition.slug === 'sejong'))
        )
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'ko') || a.id - b.id)
    if (rows.length < MIN_REGION_LIBRARIES) return []
    const districts = [
      ...new Set(
        rows.flatMap((row) => {
          const district = row.region.trim().split(/\s+/)[1]
          return district ? currentDistricts(definition, district, row) : []
        })
      ),
    ].sort((a, b) => a.localeCompare(b, 'ko'))
    return [{ slug: definition.slug, name: definition.label, libraries: rows, districts }]
  })
}

/** A complete snapshot is mandatory: partial pages never become regional counts/URLs. */
export async function collectRegionLibraries(
  fetchPage: (page: number) => ReturnType<FetchJson>
): Promise<DirectoryLibrary[]> {
  const result: DirectoryLibrary[] = []
  const seen = new Set<number>()
  for (let page = 1; page <= 40; page++) {
    const payload = await fetchPage(page)
    if (
      !payload ||
      typeof payload !== 'object' ||
      !('data' in payload) ||
      !Array.isArray(payload.data)
    ) {
      throw new Error('Invalid library directory')
    }
    const rows: unknown[] = payload.data
    for (const row of rows) {
      if (!row || typeof row !== 'object') throw new Error('Invalid library row')
      const item = row as Record<string, unknown>
      const id = Number(item.id)
      if (
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        seen.has(id) ||
        typeof item.name !== 'string' ||
        !item.name.trim()
      ) {
        throw new Error('Incomplete or unstable library directory')
      }
      seen.add(id)
      result.push({
        id,
        name: item.name.trim(),
        address: typeof item.address === 'string' ? item.address.trim() : '',
        region: typeof item.region === 'string' ? item.region.trim() : '',
        ...(typeof item.lat === 'number' && typeof item.lng === 'number'
          ? { lat: item.lat, lng: item.lng }
          : {}),
      })
    }
    if (rows.length < 100) return result
  }
  throw new Error('Library directory page limit exceeded')
}

export function regionDescription(entry: RegionDirectoryEntry) {
  const area = entry.districts.slice(0, 4).join('·')
  return `${entry.name}${area ? ` ${area} 등` : ''}의 공공도서관 ${entry.libraries.length}곳을 찾아보세요. 도서관별 주소와 이용 정보를 확인할 수 있습니다.`
}
