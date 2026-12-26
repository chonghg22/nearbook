export type AffiliateProvider = 'kyobo' | 'aladin'

export type AffiliateType = 'new'

export class AffiliateItemDto {
  provider!: AffiliateProvider
  type!: AffiliateType
  price!: number | null
  url!: string
  available!: boolean
}
