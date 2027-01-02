import { Global, Module } from '@nestjs/common'
import { JwtModule } from '@nestjs/jwt'
import { ConfigService } from '@nestjs/config'
import { AuthService } from './auth.service'
import { SessionService } from './session.service'
import { KakaoOAuthClient } from './kakao-oauth.client'
import { AuthController } from './auth.controller'
import { AppleAuthClient } from './apple/apple-auth.client'
import { AppleLoginController } from './apple/apple-login.controller'
import { AppleLoginService } from './apple/apple-login.service'
import { ReviewLoginController } from './review/review-login.controller'
import { ReviewLoginService } from './review/review-login.service'

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: config.get<string>('AUTH_JWT_SECRET'),
        signOptions: { algorithm: 'HS256' },
      }),
    }),
  ],
  controllers: [AuthController, AppleLoginController, ReviewLoginController],
  providers: [AuthService, SessionService, KakaoOAuthClient, AppleAuthClient, AppleLoginService, ReviewLoginService],
  exports: [AuthService, SessionService, KakaoOAuthClient, AppleAuthClient, JwtModule],
})
export class AuthModule {}
