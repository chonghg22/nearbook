import { Module } from '@nestjs/common'
import { AccountModule } from '../account/account.module'
import { AppleWebhookController } from './apple.controller'
import { ResendWebhookController } from './resend.controller'
import { ResendWebhookService } from './resend-webhook.service'

@Module({
  imports: [AccountModule],
  controllers: [ResendWebhookController, AppleWebhookController],
  providers: [ResendWebhookService],
})
export class WebhooksModule {}
