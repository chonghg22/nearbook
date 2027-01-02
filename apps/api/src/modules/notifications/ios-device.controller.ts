import { Body, CanActivate, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Post, Put, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/auth.guard'
import type { AuthUser } from '../auth/jwt-payload.interface'
import { AppPushService } from './app-push.service'
import { IosDeviceDto, IosDeviceTokenDto } from './dto/ios-device.dto'

/** Runs first, so without APNs settings these routes do not exist. */
@Injectable()
export class AppPushEnabledGuard implements CanActivate {
  constructor(private readonly push: AppPushService) {}

  canActivate() {
    if (!this.push.enabled) throw new NotFoundException()
    return true
  }
}

/** A phone is named by its APNs token, which only that phone, Apple and this server know. */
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

  /** For a signed-in reader who has not turned alerts on here: the last account's alerts must stop on this phone. */
  @Post('release')
  @HttpCode(204)
  @ApiOperation({ summary: '이 기기에 남은 다른 세션의 등록 해제' })
  release(@Req() req: { user: AuthUser }, @Body() body: IosDeviceTokenDto) {
    return this.push.release(req.user, body.token)
  }

  @Delete()
  @HttpCode(204)
  @ApiOperation({ summary: '이 세션의 iOS 기기 해제' })
  unregister(@Req() req: { user: AuthUser }) {
    return this.push.unregister(req.user)
  }
}
