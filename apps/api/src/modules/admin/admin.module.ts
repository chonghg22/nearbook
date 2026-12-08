import { Module } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module'
import { AdminAuthGuard } from './admin-auth.guard'
import { AdminDashboardController } from './admin-dashboard.controller'
import { AdminDashboardService } from './admin-dashboard.service'
import { AdminFeedbackController } from './admin-feedback.controller'
import { AdminFeedbackService } from './admin-feedback.service'
import { AdminLibrariesController } from './admin-libraries.controller'
import { AdminLibrariesService } from './admin-libraries.service'
import { AdminNoticesController } from './admin-notices.controller'
import { AdminNoticesService } from './admin-notices.service'
import { AdminOperationsController } from './admin-operations.controller'
import { AdminUsersController } from './admin-users.controller'
import { AdminUsersService } from './admin-users.service'

@Module({
  imports: [NotificationsModule],
  controllers: [
    AdminDashboardController,
    AdminFeedbackController,
    AdminLibrariesController,
    AdminNoticesController,
    AdminOperationsController,
    AdminUsersController,
  ],
  providers: [
    AdminAuthGuard,
    AdminDashboardService,
    AdminFeedbackService,
    AdminLibrariesService,
    AdminNoticesService,
    AdminUsersService,
  ],
})
export class AdminModule {}
