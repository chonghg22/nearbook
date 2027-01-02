import { Controller, Get, Post, Param, Query, DefaultValuePipe, ParseIntPipe, BadRequestException, Header, Headers, UseGuards, Req, HttpCode } from '@nestjs/common'
import { HOLDINGS_CHECK_HEADER } from '@nearbook/shared-types'
import { mayCheckHoldings } from '../../common/http/crawler'
import { AuthGuard } from '../auth/auth.guard'
import { ApiTags, ApiOperation } from '@nestjs/swagger'
import { BooksService } from './books.service'

/** Optional hint only: anything but one positive int4 id is ignored, so it can never fail a lookup. */
export function parsePreferredLibraryId(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) return undefined
  const id = Number(value)
  return id <= 2147483647 ? id : undefined
}

@ApiTags('books')
@Controller('books')
export class BooksController {
  constructor(private readonly service: BooksService) {}

  @Post(':isbn/acquire')
  @UseGuards(AuthGuard)
  @HttpCode(200)
  @Header('Cache-Control', 'private, no-store')
  acquire(@Param('isbn') isbn: string, @Req() request: { user: { supabaseUserId: string } }) {
    if (!/^(?:97[89]\d{10}|\d{9}[\dXx])$/.test(isbn)) throw new BadRequestException('ISBN을 확인해 주세요.')
    return this.service.acquire(isbn, request.user.supabaseUserId)
  }

  @Get('popular')
  @ApiOperation({ summary: '인기 대출 도서' })
  async getPopular(
    @Query('region', new DefaultValuePipe('전국')) region: string,
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  ) {
    limit = Math.min(limit, 5000)
    const data = await this.service.getPopular(region, limit)
    return { data }
  }

  @Get('recent')
  @ApiOperation({ summary: '최신 도서' })
  async getRecent(
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  ) {
    const data = await this.service.getRecent(limit)
    return { data }
  }

  @Get('loan-item')
  @ApiOperation({ summary: '정보나루 인기대출도서' })
  async getLoanItemBooks(
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
  ) {
    const data = await this.service.getLoanItemBooks(Math.min(limit, 20))
    return { data }
  }

  @Get('hot-trend')
  @ApiOperation({ summary: '정보나루 대출 급상승도서' })
  async getHotTrendBooks(
    @Query('limit', new DefaultValuePipe(10), ParseIntPipe) limit: number,
    @Query('searchDt') searchDt?: string,
  ) {
    const data = await this.service.getHotTrendBooks(Math.min(limit, 20), searchDt)
    return { data }
  }

  @Get('categories')
  @ApiOperation({ summary: '캐시된 도서 카테고리 목록' })
  async getCategories(
    @Query('limit', new DefaultValuePipe(30), ParseIntPipe) limit: number,
  ) {
    const data = await this.service.getCategories(Math.min(limit, 100))
    return { data }
  }

  @Get('by-category')
  @ApiOperation({ summary: '카테고리별 캐시 도서' })
  async getByCategory(
    @Query('categoryCode') categoryCode: string,
    @Query('limit', new DefaultValuePipe(40), ParseIntPipe) limit: number,
  ) {
    const data = categoryCode ? await this.service.getByCategory(categoryCode, Math.min(limit, 100)) : []
    return { data }
  }

  @Get(':isbn/analysis')
  @ApiOperation({ summary: '도서별 이용 분석' })
  async getUsageAnalysis(@Param('isbn') isbn: string) {
    const data = await this.service.getUsageAnalysis(isbn)
    return { data }
  }

  @Get(':isbn/with-libraries')
  @ApiOperation({ summary: '책 + 주변 도서관 보유 + affiliate' })
  getWithLibraries(
    @Param('isbn') isbn: string,
    @Query('lat') lat: string,
    @Query('lng') lng: string,
    @Query('radius', new DefaultValuePipe(5), ParseIntPipe) radius: number,
    @Headers('user-agent') userAgent?: string,
    @Headers(HOLDINGS_CHECK_HEADER) mark?: string,
  ) {
    const defaultLat = parseFloat(lat) || 37.5665
    const defaultLng = parseFloat(lng) || 126.978
    return this.service.getWithLibraries(isbn, defaultLat, defaultLng, radius, { cacheOnly: !mayCheckHoldings(userAgent, mark) })
  }

  @Get(':isbn/holdings')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: '주변 도서관 보유 상태·확인 범위 (메타데이터/제휴 요청과 독립)' })
  getHoldings(
    @Param('isbn') isbn: string,
    @Query('lat') lat: string,
    @Query('lng') lng: string,
    @Query('radius', new DefaultValuePipe(5), ParseIntPipe) radius: number,
    @Headers('user-agent') userAgent?: string,
    @Query('libraryId') libraryId?: string,
    @Headers(HOLDINGS_CHECK_HEADER) mark?: string,
  ) {
    const latitude = lat === undefined ? 37.5665 : Number(lat)
    const longitude = lng === undefined ? 126.978 : Number(lng)
    if (!/^(?:\d{13}|\d{9}[\dXx])$/.test(isbn) || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180 || radius < 1 || radius > 20) {
      throw new BadRequestException('유효한 ISBN, 위치, 반경(1~20km)이 필요합니다.')
    }
    // Only people spend the provider budget; a page opened from outside gets stored answers until they ask.
    const preferredLibraryId = parsePreferredLibraryId(libraryId)
    return this.service.getHoldings(isbn, latitude, longitude, radius, {
      cacheOnly: !mayCheckHoldings(userAgent, mark),
      ...(preferredLibraryId === undefined ? {} : { preferredLibraryId }),
    })
  }

  @Get(':isbn')
  @ApiOperation({ summary: '책 상세 (ISBN)' })
  getByIsbn(@Param('isbn') isbn: string) {
    return this.service.getByIsbn(isbn)
  }
}
