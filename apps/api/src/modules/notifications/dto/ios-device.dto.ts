import { IsIn, IsString, Matches } from 'class-validator'

export class IosDeviceTokenDto {
  /** Lowercase hex. Apple says the length may change, so only whole bytes and the column size are checked. */
  @IsString()
  @Matches(/^(?:[0-9a-f]{2}){16,256}$/)
  token!: string
}

export class IosDeviceDto extends IosDeviceTokenDto {
  @IsIn(['production', 'sandbox'])
  environment!: 'production' | 'sandbox'
}
