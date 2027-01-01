import Foundation

/// 웹뷰가 열려는 주소를 어디에서 열지 정한다.
struct LinkPolicy {
    enum Decision: Equatable {
        case allow
        /// 웹의 `/scan` 대신 앱 스캐너를 연다.
        case scan
        /// 앱 안의 Safari 화면에서 연다.
        case safari(URL)
        /// 지도·전화·메일처럼 다른 앱에서 연다.
        case openApp(URL)
        case block
    }

    let baseURL: URL

    /// 로그인 화면은 같은 웹뷰에 남아야 한다. 로그인 시작 때 심은 쿠키로 돌아온 요청을 확인하기 때문이다.
    private static let loginHosts: Set<String> = ["kauth.kakao.com", "accounts.kakao.com"]
    private static let appSchemes: Set<String> = [
        "nmap", "kakaomap", "kakaotalk", "kakaolink", "kakaokompassauth", "tel", "mailto",
    ]

    func decide(_ url: URL, isMainFrame: Bool = true) -> Decision {
        let scheme = url.scheme?.lowercased() ?? ""
        // 페이지 안의 프레임이 다른 앱을 열게 두지 않는다.
        if Self.appSchemes.contains(scheme) { return isMainFrame ? .openApp(url) : .block }
        guard isMainFrame else { return .allow }
        if scheme == "about" { return .allow }
        guard scheme == "https" || scheme == "http" else { return .block }
        if isInternal(url) { return Self.isScan(url) ? .scan : .allow }
        if scheme == "https", let host = url.host()?.lowercased(), Self.loginHosts.contains(host) { return .allow }
        return .safari(url)
    }

    func isInternal(_ url: URL) -> Bool {
        guard let host = url.host()?.lowercased(), let base = baseURL.host()?.lowercased() else { return false }
        if url.scheme?.lowercased() == baseURL.scheme, host == base, url.port == baseURL.port { return true }
        // www가 없는 주소는 서버가 www로 옮긴다.
        return url.scheme?.lowercased() == "https" && url.port == nil && "www.\(host)" == base
    }

    static func isScan(_ url: URL) -> Bool {
        url.path() == "/scan" || url.path() == "/scan/"
    }

    /// 다른 사람에게 보낼 주소. 개인 화면은 `nil`, 유입 표시(`source`)는 뺀다.
    func shareURL(_ url: URL?) -> URL? {
        guard let url, isInternal(url) else { return nil }
        let first = url.pathComponents.dropFirst().first ?? ""
        if ["me", "login", "auth", "unsubscribe", "digest", "account-deletion"].contains(first) { return nil }
        guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let items = parts.queryItems?.filter { $0.name != "source" } ?? []
        parts.queryItems = items.isEmpty ? nil : items
        return parts.url
    }
}
