'use client'

import useSWR from 'swr'
import { Loader2 } from 'lucide-react'
import { regionDisplay } from '@nearbook/shared-types'
import { REGION_MAP, districtCenter, librariesInDistrict } from '@/lib/region-districts'
import { requestLibraries, resolveLibraryQuery, type MapLibrary } from '@/lib/map-libraries.mjs'

export type RegionStep = { sido: string | null; sigungu: string | null }

type Props = {
  step: RegionStep
  onStep: (step: RegionStep) => void
  onDistrict: (sido: string, sigungu: string, center: { lat: number; lng: number }) => void
  onLibrary: (library: MapLibrary) => void
}

const chip =
  'rounded-full border border-gray-200 bg-white px-3 py-1.5 text-sm text-gray-700 transition-colors hover:border-primary-300 hover:bg-primary-50'
const hint = 'text-xs font-medium text-gray-500'

async function loadDistrict([, sido, sigungu]: [string, string, string]) {
  const { libraries } = await requestLibraries(resolveLibraryQuery({ sido, sigungu }))
  return librariesInDistrict(libraries, sigungu, sido)
}

/** 시·도 → 시·군·구 → 동네 전체 또는 도서관 한 곳. */
export function RegionPicker({ step, onStep, onDistrict, onLibrary }: Props) {
  const { sido } = step
  const districts = sido ? (REGION_MAP[sido] ?? []) : []
  // 세종처럼 시·군·구가 없는 곳은 바로 도서관 목록으로 간다.
  const sigungu = sido && districts.length === 0 ? '' : step.sigungu
  const ready = sido !== null && sigungu !== null
  const { data, error, isLoading, mutate } = useSWR(
    ready ? (['district-libraries', sido, sigungu] as [string, string, string]) : null,
    loadDistrict,
    { shouldRetryOnError: false, revalidateOnFocus: false }
  )

  if (!sido)
    return (
      <div>
        <p className={hint}>시·도 선택</p>
        <div className="mt-1.5 flex flex-wrap gap-2">
          {Object.keys(REGION_MAP).map((name) => (
            <button
              key={name}
              type="button"
              className={chip}
              onClick={() => onStep({ sido: name, sigungu: null })}
            >
              {regionDisplay(name)}
            </button>
          ))}
        </div>
      </div>
    )

  const place = sigungu || regionDisplay(sido)
  const center = data ? districtCenter(data) : null
  return (
    <div>
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 font-semibold text-gray-900 [overflow-wrap:anywhere]">
          {regionDisplay(sigungu ? `${sido} ${sigungu}` : sido)}
        </p>
        <button
          type="button"
          className={`${chip} shrink-0`}
          onClick={() =>
            onStep(step.sigungu ? { sido, sigungu: null } : { sido: null, sigungu: null })
          }
        >
          다시 선택
        </button>
      </div>

      {!ready ? (
        <div className="mt-3">
          <p className={hint}>시·군·구 선택</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {districts.map((name) => (
              <button
                key={name}
                type="button"
                className={chip}
                onClick={() => onStep({ sido, sigungu: name })}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
      ) : isLoading ? (
        <p
          role="status"
          className="flex items-center justify-center gap-2 py-8 text-sm text-gray-500"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {place} 도서관을 불러오는
          중…
        </p>
      ) : error || !data ? (
        <div role="alert" className="py-6 text-center text-sm">
          <p className="text-red-600">
            도서관 목록을 불러오지 못했습니다. 도서관이 없다는 뜻은 아닙니다.
          </p>
          <button type="button" className={`${chip} mt-3`} onClick={() => void mutate()}>
            다시 시도
          </button>
        </div>
      ) : !center ? (
        <p role="status" className="py-6 text-center text-sm leading-6 text-gray-500">
          {place}에는 아직 등록된 도서관이 없습니다.
          <br />
          가까운 다른 시·군·구를 골라 주세요.
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={() => onDistrict(sido, sigungu, center)}
            className="mt-3 flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-white hover:bg-primary-700"
          >
            {place} 전체를 내 동네로 설정
          </button>
          <p className={`mt-5 ${hint}`}>자주 가는 도서관이 있다면 한 곳을 고르세요</p>
          <LibraryChoices libraries={data} onSelect={onLibrary} />
        </>
      )}
    </div>
  )
}

export function LibraryChoices<T extends { id: number; name: string; address: string }>({
  libraries,
  onSelect,
}: {
  libraries: T[]
  onSelect: (library: T) => void
}) {
  return (
    <ul className="mt-1 divide-y divide-gray-100">
      {libraries.map((library) => (
        <li key={library.id}>
          <button
            type="button"
            onClick={() => onSelect(library)}
            className="w-full rounded-lg px-2 py-3 text-left transition-colors hover:bg-primary-50"
          >
            <span className="block text-sm font-medium text-gray-900">{library.name}</span>
            <span className="mt-0.5 block text-xs text-gray-500">{library.address}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}
