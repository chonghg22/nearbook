import { Body, CanActivate, Controller, ExecutionContext, Get, Headers, HttpCode, Injectable, NotFoundException, Post, UseGuards } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { AppleSessionDto } from '../dto/auth-session.dto'
import { AppleLoginService } from './apple-login.service'

/** Runs before body validation, so a switched-off login answers like a route that does not exist. */
@Injectable()
export class AppleLoginEnabledGuard implements CanActivate {
  constructor(private readonly login: AppleLoginService) {}

  canActivate(context: ExecutionContext) {
    if (this.login.enabled) return true
    const { method, url } = context.switchToHttp().getRequest<{ method: string; url: string }>()
    throw new NotFoundException(`Cannot ${method} ${url}`)
  }
}

@ApiTags('auth')
@Controller('auth/apple')
@UseGuards(AppleLoginEnabledGuard)
export class AppleLoginController {
  constructor(private readonly login: AppleLoginService) {}

  /** Lets the web server decide whether to show the button. 404 when off. */
  @Get()
  status() {
    return { enabled: true }
  }

  /** Called server-to-server by the web with what the iOS app received from Apple. */
  @Post('session')
  @HttpCode(200)
  session(@Body() body: AppleSessionDto, @Headers('user-agent') userAgent?: string) {
    return this.login.signIn(body, userAgent)
  }
}
