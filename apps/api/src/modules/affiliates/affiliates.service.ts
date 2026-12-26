import { Injectable } from '@nestjs/common'
import { AffiliateItemDto } from './dto/affiliate-item.dto'

@Injectable()
export class AffiliatesService {
  /**
   * 회원가입 없이 ISBN 검색으로 그 책이 열리는 서점만 둔다. 제휴 코드는 없다.
   * 알라딘 상품 주소(wproduct.aspx?ISBN=)는 파는 책도 오류 화면이 뜰 때가 있어 검색 주소를 쓴다.
   */
  async getAffiliateOptions(isbn: string): Promise<AffiliateItemDto[]> {
    if (!/^97[89]\d{10}$/.test(isbn)) return []

    return [
      {
        provider: 'kyobo',
        type: 'new',
        price: null,
        url: `https://search.kyobobook.co.kr/search?keyword=${isbn}`,
        available: true,
      },
      {
        provider: 'aladin',
        type: 'new',
        price: null,
        url: `https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=All&SearchWord=${isbn}`,
        available: true,
      },
    ]
  }
}
