import Foundation
import Testing
@testable import NearBook

struct LinkPolicyTests {
    private let policy = LinkPolicy(baseURL: URL(string: "https://www.near-book.com")!)

    private func decide(_ value: String, main: Bool = true) -> LinkPolicy.Decision {
        policy.decide(URL(string: value)!, isMainFrame: main)
    }

    @Test(arguments: [
        "https://www.near-book.com/", "https://near-book.com/book/9791161571195",
        "https://kauth.kakao.com/oauth/authorize?client_id=x", "https://accounts.kakao.com/login",
        "about:blank",
    ])
    func staysInWebView(_ value: String) {
        #expect(decide(value) == .allow)
    }

    @Test(arguments: [
        "https://search.kyobobook.co.kr/search?keyword=1", "https://map.kakao.com/link/to/a,1,2",
        "http://www.near-book.com/", "https://www.near-book.com.example.com/", "https://www.near-book.com@example.com/",
        "https://www.near-book.com:8443/", "https://near-book.com:8443/", "https://api.near-book.com/", "http://kauth.kakao.com/",
    ])
    func opensSafari(_ value: String) {
        #expect(decide(value) == .safari(URL(string: value)!))
    }

    @Test(arguments: ["nmap://route/public?dlat=1", "kakaomap://route?ep=1,2", "tel:021234567", "mailto:a@example.com", "kakaotalk://main"])
    func opensOtherApp(_ value: String) {
        #expect(decide(value) == .openApp(URL(string: value)!))
    }

    @Test(arguments: ["javascript:alert(1)", "file:///etc/hosts", "data:text/html,a", "unknown-app://x"])
    func blocksEverythingElse(_ value: String) {
        #expect(decide(value) == .block)
    }

    @Test func scanOpensNativeScanner() {
        #expect(decide("https://www.near-book.com/scan") == .scan)
        #expect(decide("https://www.near-book.com/scanner") == .allow)
    }

    @Test func framesAreLeftAlone() {
        #expect(decide("https://example.com/", main: false) == .allow)
        #expect(decide("tel:021234567", main: false) == .block)
    }

    @Test func sharesPublicPagesWithoutSource() {
        let book = URL(string: "https://www.near-book.com/book/9791161571195?source=scan")
        #expect(policy.shareURL(book)?.absoluteString == "https://www.near-book.com/book/9791161571195")
        let search = URL(string: "https://www.near-book.com/search?q=a&source=x")
        #expect(policy.shareURL(search)?.absoluteString == "https://www.near-book.com/search?q=a")
    }

    @Test(arguments: ["/me", "/me/wishlist", "/login?next=/me", "/auth/callback?code=1", "/unsubscribe?token=1"])
    func neverSharesPersonalPages(_ path: String) {
        #expect(policy.shareURL(URL(string: "https://www.near-book.com\(path)")) == nil)
    }
}
