import { Controller, Delete, HttpCode, Req, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'
import { VerifiedTokenGuard } from '../auth/auth.guard'
import type { AuthUser } from '../auth/jwt-payload.interface'
import { AccountService } from './account.service'

@ApiTags('account')
@Controller('me')
export class AccountController {
  constructor(private readonly service: AccountService) {}

  /** The target is always the bearer token's owner; the request carries no user id. */
  @Delete()
  @HttpCode(204)
  @UseGuards(VerifiedTokenGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: '내 계정과 연결된 데이터를 모두 삭제 (되돌릴 수 없음)' })
  async deleteMe(@Req() req: { user: AuthUser }) {
    await this.service.deleteAccount(req.user.supabaseUserId, req.user.sessionId)
  }
}
