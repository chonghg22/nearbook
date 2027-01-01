import { IsIn, IsString, Matches } from 'class-validator'

export class IosDeviceDto {
  /** Lowercase hex. Apple says the length may change, so only whole bytes and the column size are checked. */
  @IsString()
  @Matches(/^(?:[0-9a-f]{2}){16,256}$/)
  token!: string

  @IsIn(['production', 'sandbox'])
  environment!: 'production' | 'sandbox'
}
