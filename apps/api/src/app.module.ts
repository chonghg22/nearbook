import { Module } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { ConfigModule } from '@nestjs/config'
import { ThrottlerModule } from '@nestjs/throttler'
import { ClientIpThrottlerGuard } from './common/client-ip-throttler.guard'
import { ScheduleModule } from '@nestjs/schedule'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { AuthModule } from './modules/auth/auth.module'
import { JeongbonaruModule } from './modules/jeongbonaru/jeongbonaru.module'
import { LibrariesModule } from './modules/libraries/libraries.module'
import { BooksModule } from './modules/books/books.module'
import { AccountModule } from './modules/account/account.module'
import { SearchModule } from './modules/search/search.module'
import { WishlistsModule } from './modules/wishlists/wishlists.module'
import { LibraryCardsModule } from './modules/library-cards/library-cards.module'
import { NoticesModule } from './modules/notices/notices.module'
import { FeedbackModule } from './modules/feedback/feedback.module'
import { NotifyModule } from './modules/notify/notify.module'
import { AffiliatesModule } from './modules/affiliates/affiliates.module'
import { NotificationsModule } from './modules/notifications/notifications.module'
import { WebhooksModule } from './modules/webhooks/webhooks.module'
import { HealthModule } from './modules/health/health.module'
import { AnalyticsModule } from './modules/analytics/analytics.module'
import { CommonModule } from './common/common.module'
import { CacheModule } from './common/cache/cache.module'
import { AdminModule } from './modules/admin/admin.module'

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([
      { name: 'short', ttl: 1_000, limit: 10 },
      { name: 'medium', ttl: 60_000, limit: 100 },
    ]),
    ScheduleModule.forRoot({
      cronJobs: process.env.API_SCHEDULER_ENABLED !== 'false',
      intervals: process.env.API_SCHEDULER_ENABLED !== 'false',
      timeouts: process.env.API_SCHEDULER_ENABLED !== 'false',
    }),
    CacheModule,
    CommonModule,
    NotifyModule,
    AffiliatesModule,
    JeongbonaruModule,
    LibrariesModule,
    BooksModule,
    AuthModule,
    AccountModule,
    SearchModule,
    WishlistsModule,
    LibraryCardsModule,
    NoticesModule,
    FeedbackModule,
    AnalyticsModule,
    NotificationsModule,
    AdminModule,
    WebhooksModule,
    HealthModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: ClientIpThrottlerGuard },
  ],
})
export class AppModule {}
