import { Body, CanActivate, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Put, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import type { AuthUser } from '../auth/jwt-payload.interface'
import { AppPushService } from './app-push.service'
import { IosDeviceDto } from './dto/ios-device.dto'

/** Runs first, so without APNs settings these routes do not exist. */
@Injectable()
export class AppPushEnabledGuard implements CanActivate {
  constructor(private readonly push: AppPushService) {}

  canActivate() {
    if (!this.push.enabled) throw new NotFoundException()
    return true
  }
}

/** The phone is always the one of the session in the token; no request names another session. */
@ApiTags('notifications')
@ApiBearerAuth()
@Controller('me/ios-device')
@UseGuards(AppPushEnabledGuard, AuthGuard)
export class IosDeviceController {
  constructor(private readonly push: AppPushService) {}

  @Get()
  @ApiOperation({ summary: '이 세션의 iOS 알림 상태' })
  get(@Req() req: { user: AuthUser }) {
    return this.push.getDevice(req.user)
  }

  @Put()
  @HttpCode(204)
  @ApiOperation({ summary: '이 세션의 iOS 기기 등록' })
  register(@Req() req: { user: AuthUser }, @Body() body: IosDeviceDto) {
    return this.push.register(req.user, body.token, body.environment)
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: '이 세션의 iOS 기기 해제' })
  unregister(@Req() req: { user: AuthUser }) {
    return this.push.unregister(req.user)
  }
}
