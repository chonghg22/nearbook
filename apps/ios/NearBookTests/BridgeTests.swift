import Foundation
import Testing
@testable import NearBook

struct BridgeTests {
    private let base = URL(string: "https://www.near-book.com")!

    @Test func trustsOnlyExactOrigin() {
        #expect(WebBridge.isTrusted(scheme: "https", host: "www.near-book.com", port: 0, base: base))
        #expect(!WebBridge.isTrusted(scheme: "http", host: "www.near-book.com", port: 0, base: base))
        #expect(!WebBridge.isTrusted(scheme: "https", host: "near-book.com", port: 0, base: base))
        #expect(!WebBridge.isTrusted(scheme: "https", host: "www.near-book.com", port: 8443, base: base))
        #expect(!WebBridge.isTrusted(scheme: "https", host: "accounts.kakao.com", port: 0, base: base))
    }

    @Test func nonceIsLowercaseSHA256Hex() {
        #expect(WebBridge.isNonce(String(repeating: "0a", count: 32)))
        for bad in ["", String(repeating: "0A", count: 32), String(repeating: "a", count: 63), String(repeating: "g", count: 64)] {
            #expect(!WebBridge.isNonce(bad))
        }
    }

    @Test func pushEnvironmentComesFromSigningProfile() {
        func profile(_ value: String) -> Data {
            Data([0x30, 0x82, 0xFF]) + Data("""
            <?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Entitlements</key>
            <dict><key>aps-environment</key><string>\(value)</string></dict></dict></plist>
            """.utf8) + Data([0x00, 0xFE])
        }
        #expect(PushNotifications.apsEnvironment(profile: profile("development")) == "development")
        #expect(PushNotifications.apsEnvironment(profile: profile("production")) == "production")
        #expect(PushNotifications.apsEnvironment(profile: Data("x".utf8)) == nil)
    }

    @Test func notificationOpensPathOnOwnSite() {
        let url = PushNotifications.destination("/me/wishlist?source=push", base: base)
        #expect(url.absoluteString == "https://www.near-book.com/me/wishlist?source=push")
    }

    @Test(arguments: [nil, "", "me", "//example.com/a", "/\\example.com", "https://example.com/", "javascript:alert(1)"])
    func otherNotificationPathsOpenHome(_ path: String?) {
        #expect(PushNotifications.destination(path, base: base).absoluteString == "https://www.near-book.com/")
    }
}
