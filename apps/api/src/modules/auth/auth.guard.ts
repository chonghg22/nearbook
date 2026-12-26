import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { AuthService } from './auth.service'
import type { AuthUser } from './jwt-payload.interface'

/** 인증 필수 — 401 자동 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  protected async authenticate(context: ExecutionContext, required: boolean) {
    const request = context.switchToHttp().getRequest()
    const header = request.headers.authorization as string | undefined

    if (!header?.startsWith('Bearer ')) {
      if (required) throw new UnauthorizedException()
      request.user = null
      return true
    }

    const accessToken = header.slice('Bearer '.length)
    const user = await this.authService.verifyAccessToken(accessToken)

    // An access token outlives its deleted account by up to 15 minutes; it must not recreate the row.
    if (!user || !(await this.hasLocalUser(user))) {
      if (required) throw new UnauthorizedException()
      request.user = null
      return true
    }

    request.user = user
    return true
  }

  protected async hasLocalUser(user: AuthUser) {
    // Supabase owned identity; application rows live in our independent PostgreSQL database.
    if (user.legacy) await this.authService.getOrCreateUser(user.supabaseUserId, user.email, user.nickname)
    else if (!(await this.authService.findUser(user.supabaseUserId))) return false
    return true
  }

  canActivate(context: ExecutionContext) {
    return this.authenticate(context, true)
  }
}

/** 유효한 토큰만 확인. 계정이 이미 없어도 통과하므로 멱등한 계정 삭제에만 쓴다. */
@Injectable()
export class VerifiedTokenGuard extends AuthGuard {
  protected async hasLocalUser() {
    return true
  }
}

/** 인증 선택 — 미인증도 null로 통과 */
@Injectable()
export class OptionalAuthGuard extends AuthGuard {
  canActivate(context: ExecutionContext) {
    return this.authenticate(context, false)
  }
}
