'use client'

import { useIosApp } from '@/lib/use-ios-app'

/** 웹과 iOS 앱이 함께 쓰는 안내문. 앱에서는 저장하는 곳을 브라우저 대신 앱이라고 부른다. */
export function SavedPlaceText({ children }: { children: string }) {
  return useIosApp() ? children.replaceAll('브라우저에만', '앱에만') : children
}
