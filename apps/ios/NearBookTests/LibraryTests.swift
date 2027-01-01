import Foundation
import Testing
@testable import NearBook

struct LibraryTests {
    private let row = #"{"id":1,"name":"도서관","address":null,"lat":37.5,"lng":127,"distanceKm":0.42,"phone":null}"#

    @Test func decodesBareListAndEnvelope() throws {
        for text in ["[\(row)]", #"{"data":[\#(row)]}"#] {
            let list = try Library.decodeList(Data(text.utf8))
            #expect(list.map(\.name) == ["도서관"])
            #expect(list.first?.distanceText == "420m")
        }
    }

    @Test func errorBodyIsNotAnEmptyList() {
        #expect(throws: (any Error).self) { try Library.decodeList(Data(#"{"error":"x"}"#.utf8)) }
    }

    @Test func titleDropsSiteName() {
        #expect(WebPage.displayTitle("개인정보처리방침 | 우리동네책") == "개인정보처리방침")
        #expect(WebPage.displayTitle("우리동네책 — 동네 도서관 책 찾기") == "우리동네책")
        #expect(WebPage.displayTitle(nil) == "")
    }
}
