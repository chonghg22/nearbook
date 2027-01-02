import { BadRequestException, Body, Controller, HttpCode, Logger, NotFoundException, Post, ServiceUnavailableException } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { AccountService } from '../account/account.service'
import { AppleAuthClient, AppleAuthError } from '../auth/apple/apple-auth.client'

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
  async handle(@Body() body: Record<string, unknown>) {
    if (!this.apple.enabled) throw new NotFoundException()
    // Read by hand: a field Apple adds later must not make the validator refuse the notice.
    const payload = body?.payload
    if (typeof payload !== 'string' || !payload || payload.length > 8192) throw new BadRequestException('invalid payload')
    const event = await this.apple.verifyNotification(payload).catch((error: unknown) => {
      // Apple's keys could not be read; a 5xx lets Apple send it again.
      if (error instanceof AppleAuthError && error.reason === 'unavailable') throw new ServiceUnavailableException()
      throw new BadRequestException('invalid payload')
    })
    this.logger.log(`Apple notice: type=${event.type.slice(0, 32).replace(/[^a-z-]/g, '')}`)
    // Email notices need nothing: we neither ask for nor store the Apple email.
    if (!ENDS_ACCOUNT.includes(event.type)) return { received: true }
    // Without its time nobody can tell whether the person has signed in again since. Deleting cannot be undone.
    if (event.at === null) this.logger.error('Apple notice has no event time: the account was kept, check it by hand')
    else await this.account.deleteAfterAppleRevocation(event.sub, event.at)
    return { received: true }
  }
}
