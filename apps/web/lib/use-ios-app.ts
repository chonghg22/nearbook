import { useSyncExternalStore } from 'react'
import { isIosApp } from './ios-app'

const subscribe = () => () => {}

/** 서버와 첫 렌더는 항상 false다. 캐시된 HTML을 앱과 웹이 함께 쓰기 때문이다. */
export function useIosApp(): boolean {
  return useSyncExternalStore(subscribe, isIosApp, () => false)
}
