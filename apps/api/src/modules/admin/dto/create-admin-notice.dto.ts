import { IsBoolean, IsIn, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator'

export class CreateAdminNoticeDto {
  @IsString()
  @MinLength(2)
  @MaxLength(256)
  title!: string

  @IsString()
  @MinLength(5)
  @MaxLength(20000)
  content!: string

  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @IsIn(['general', 'update', 'maintenance'])
  category?: 'general' | 'update' | 'maintenance'

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isPinned?: boolean

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isPublished?: boolean
}
