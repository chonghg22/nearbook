import { Controller, Get, HttpCode, Post, ServiceUnavailableException, UseGuards } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { WishlistDigestCron } from '../notifications/wishlist-digest.cron'
import { NotificationsService } from '../notifications/notifications.service'
import { AdminAuthGuard } from './admin-auth.guard'

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(AdminAuthGuard)
@Controller('admin/operations')
export class AdminOperationsController {
  constructor(
    private readonly notificationsService: NotificationsService,
    private readonly wishlistDigestCron: WishlistDigestCron,
    private readonly config: ConfigService,
  ) {}

  @Post('notifications/wishlist-digest')
  @HttpCode(202)
  @ApiOperation({ summary: '관리자 위시리스트 digest 수동 실행' })
  runWishlistDigest() {
    if (!this.config.get<string>('WISHLIST_DIGEST_CRON_SECRET')) {
      throw new ServiceUnavailableException('Manual wishlist digest is disabled')
    }
    return this.wishlistDigestCron.run('manual')
  }

  @Get('notifications/health')
  @ApiOperation({ summary: '관리자 알림 헬스 조회' })
  async getNotificationHealth() {
    return { data: await this.notificationsService.getHealth() }
  }
}
