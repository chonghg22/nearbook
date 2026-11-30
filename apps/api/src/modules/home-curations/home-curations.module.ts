import { Module } from '@nestjs/common'
import { JeongbonaruModule } from '../jeongbonaru/jeongbonaru.module'
import { HomeCurationsCron } from './home-curations.cron'
import { HomeCurationsService } from './home-curations.service'
import { OperationsModule } from '../operations/operations.module'
import { QuotaModule } from '../quota/quota.module'
import { BookBackfillCron } from './book-backfill.cron'

@Module({
  imports: [JeongbonaruModule, OperationsModule, QuotaModule],
  providers: [HomeCurationsService, HomeCurationsCron, BookBackfillCron],
  exports: [HomeCurationsService],
})
export class HomeCurationsModule {}
