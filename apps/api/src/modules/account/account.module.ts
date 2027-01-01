import { Module } from '@nestjs/common'
import { NotifyModule } from '../notify/notify.module'
import { AccountController } from './account.controller'
import { AccountService } from './account.service'
import { ProviderUnlinkService } from './provider-unlink.service'

@Module({
  imports: [NotifyModule],
  controllers: [AccountController],
  providers: [AccountService, ProviderUnlinkService],
  exports: [AccountService],
})
export class AccountModule {}
