import Image, { type ImageProps } from 'next/image'

/**
 * 책 표지는 제공처 주소에서 바로 불러온다. 도서관 정보나루 이용 조건이 표지의 저장과 재배포를 금한다.
 * 우리 서버를 거치는 `/_next/image`는 next.config.ts의 `images.unoptimized`가 닫는다.
 *
 * 제공처가 `http://`로 주는 주소는 https 화면에서 막히지 않게 `https://`로 바꾼다.
 */
export function secureCoverUrl(url: string) {
  return url.replace(/^http:\/\//i, 'https://')
}

export function BookCover({ src, alt, ...props }: Omit<ImageProps, 'src'> & { src: string }) {
  return <Image {...props} src={secureCoverUrl(src)} alt={alt} />
}
