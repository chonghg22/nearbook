import { IsOptional, IsString, IsUrl, Matches, MaxLength, MinLength } from 'class-validator'

export class KakaoSessionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  code!: string

  @IsUrl({ require_tld: false, require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(512)
  redirectUri!: string
}

export class RefreshTokenDto {
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  refreshToken!: string
}

export class AppleSessionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4096)
  identityToken!: string

  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  authorizationCode!: string

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  nonce!: string

  @IsOptional()
  @IsString()
  @MaxLength(256)
  fullName?: string
}

export class ReviewSessionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  username!: string

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string
}
