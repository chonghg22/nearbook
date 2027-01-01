import { BadRequestException, Body, Controller, HttpCode, Logger, NotFoundException, Post, ServiceUnavailableException } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { IsString, MaxLength, MinLength } from 'class-validator'
import { AccountService } from '../account/account.service'
import { AppleAuthClient, AppleAuthError } from '../auth/apple/apple-auth.client'

class AppleNotificationDto {
  @IsString()
  @MinLength(1)
  @MaxLength(8192)
  payload!: string
}

/** `account-deleted` is the documented name. Apple's older text says `account-delete`, so both count. */
const ENDS_ACCOUNT = ['consent-revoked', 'account-deleted', 'account-delete']

/** Apple's server-to-server notices for Sign in with Apple. Only Apple's signature is trusted. */
@ApiTags('webhooks')
@Controller('webhooks')
export class AppleWebhookController {
  private readonly logger = new Logger(AppleWebhookController.name)

  constructor(
    private readonly apple: AppleAuthClient,
    private readonly account: AccountService,
  ) {}

  @Post('apple')
  @HttpCode(200)
  async handle(@Body() body: AppleNotificationDto) {
    if (!this.apple.enabled) throw new NotFoundException()
    const event = await this.apple.verifyNotification(body.payload).catch((error: unknown) => {
      // Apple's keys could not be read; a 5xx lets Apple send it again.
      if (error instanceof AppleAuthError && error.reason === 'unavailable') throw new ServiceUnavailableException()
      throw new BadRequestException('invalid payload')
    })
    this.logger.log(`Apple notice: type=${event.type.slice(0, 32).replace(/[^a-z-]/g, '')}`)
    // Email notices need nothing: we neither ask for nor store the Apple email.
    if (ENDS_ACCOUNT.includes(event.type)) await this.account.deleteAfterAppleRevocation(event.sub, event.at)
    return { received: true }
  }
}
