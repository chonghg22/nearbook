import Foundation

enum AppConfig {
    /// 운영 웹 주소. 디버그 빌드만 시험용 로컬 서버로 바꿀 수 있다.
    static let baseURL: URL = {
        #if DEBUG
        if let value = ProcessInfo.processInfo.environment["NEARBOOK_BASE_URL"], let url = URL(string: value) {
            return url
        }
        #endif
        return URL(string: "https://www.near-book.com")!
    }()

    /// 웹이 나중에 앱을 구분할 때 쓰는 User-Agent 표시. 웹과 맞춘 뒤에는 바꾸지 않는다.
    static let userAgentToken = "NearBookiOS/\(version)"

    static var version: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.0"
    }

    static func url(_ path: String) -> URL {
        URL(string: path, relativeTo: baseURL)!.absoluteURL
    }
}
