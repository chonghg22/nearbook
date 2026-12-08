import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { timingSafeEqual } from 'node:crypto'

const tokenPattern = /^[a-f0-9]{64}$/

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext) {
    const expected = this.config.get<string>('ADMIN_API_TOKEN')
    const http = context.switchToHttp()
    http.getResponse().setHeader('Cache-Control', 'no-store')
    const request = http.getRequest<{ headers: { authorization?: string } }>()
    const authorization = request.headers.authorization ?? ''
    const supplied = /^Bearer ([a-f0-9]{64})$/.exec(authorization)?.[1]
    if (!expected || !tokenPattern.test(expected) || !supplied ||
      !timingSafeEqual(Buffer.from(supplied, 'hex'), Buffer.from(expected, 'hex'))) {
      throw new UnauthorizedException()
    }
    return true
  }
}
