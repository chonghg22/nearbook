import { IsBoolean } from 'class-validator'

export class PublishNoticeDto {
  @IsBoolean()
  isPublished!: boolean
}
