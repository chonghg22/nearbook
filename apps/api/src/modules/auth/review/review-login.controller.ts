import {
  Body,
  CanActivate,
  Controller,
  ExecutionContext,
  Get,
  Headers,
  HttpCode,
  Injectable,
  NotFoundException,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { cloudflareClientIp, isPrivatePeer } from '../../../common/client-ip-throttler.guard'
import { ReviewSessionDto } from '../dto/auth-session.dto'
import { ReviewLoginService } from './review-login.service'

/** Runs before body validation, so a switched-off login answers like a route that does not exist. */
@Injectable()
export class ReviewLoginEnabledGuard implements CanActivate {
  constructor(private readonly review: ReviewLoginService) {}

  canActivate(context: ExecutionContext) {
    if (this.review.enabled) return true
    const { method, url } = context.switchToHttp().getRequest<{ method: string; url: string }>()
    throw new NotFoundException(`Cannot ${method} ${url}`)
  }
}

@ApiTags('auth')
@Controller('auth/review')
@UseGuards(ReviewLoginEnabledGuard)
export class ReviewLoginController {
  constructor(private readonly review: ReviewLoginService) {}

  /** Lets the web server decide whether to show the link. 404 when off. */
  @Get()
  status() {
    return { enabled: true }
  }

  /** Called server-to-server by the web, which passes on the visitor's CF-Connecting-IP. */
  @Post('session')
  @HttpCode(200)
  session(
    @Body() body: ReviewSessionDto,
    @Req() req: { headers: Record<string, string | string[] | undefined>; ip?: string; socket?: { remoteAddress?: string } },
    @Headers('user-agent') userAgent?: string
  ) {
    const peer = req.socket?.remoteAddress ?? null
    const clientIp = cloudflareClientIp(req) ?? (peer && isPrivatePeer(peer) ? null : peer)
    return this.review.signIn(body.username, body.password, clientIp, userAgent)
  }
}
