import { Controller, Get, Header } from '@nestjs/common'
import { JeongbonaruClient } from './modules/jeongbonaru/jeongbonaru.client'
import { CacheService } from './common/cache/cache.service'
import { SkipThrottle } from '@nestjs/throttler'

export const API_ROBOTS_TXT = [
  'User-agent: *',
  'Disallow: /books/*/holdings',
  'Disallow: /books/*/with-libraries',
  'Disallow: /me/',
  'Disallow: /naru/',
  '',
].join('\n')

@Controller()
export class AppController {
  constructor(
    private readonly jeongbonaru: JeongbonaruClient,
    private readonly cache: CacheService
  ) {}

  /**
   * Crawlers must not trigger provider lookups (bookExist / libSrchByBook spend the daily budget).
   * Cloudflare prepends its managed content-signal block to this origin file.
   */
  @Get('robots.txt')
  @SkipThrottle()
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'public, max-age=3600')
  robots() {
    return API_ROBOTS_TXT
  }

  @Get('health')
  @SkipThrottle()
  health() {
    return {
      status: 'ok',
      time: new Date().toISOString(),
      jeongbonaru: this.jeongbonaru.getLocalStatus(),
      cache: { memorySize: this.cache.size },
    }
  }
}
