import SwiftUI

enum AppTab: Hashable {
    case home, search, scan, libraries, my
    /// iPad 사이드바에만 나오는 둘러보기 항목
    case browse(BrowseItem)
}

enum BrowseItem: String, CaseIterable, Identifiable {
    case popular, category, newBooks = "new-books", rising, keywords

    var id: Self { self }
    var path: String { "/\(rawValue)" }

    var label: String {
        switch self {
        case .popular: "인기도서"
        case .category: "카테고리"
        case .newBooks: "새로 들어온 책"
        case .rising: "대출 급상승 도서"
        case .keywords: "이달의 키워드"
        }
    }

    var icon: String {
        switch self {
        case .popular: "chart.line.uptrend.xyaxis"
        case .category: "tag"
        case .newBooks: "book.closed"
        case .rising: "flame"
        case .keywords: "sparkles"
        }
    }
}

struct ExternalPage: Identifiable {
    let url: URL
    var id: URL { url }
}

@Observable
final class AppModel {
    var tab: AppTab = .home
    var externalPage: ExternalPage?
    var isEnteringISBN = false
    /// 선택된 탭을 다시 누른 횟수. 앱이 그린 화면은 이 값이 바뀌면 처음으로 돌아간다.
    private(set) var reselections: [AppTab: Int] = [:]
    let network = NetworkMonitor()
    let push = PushNotifications()

    /// 탭마다 웹뷰를 하나씩 계속 쓴다. 탭을 옮겨도 보던 자리가 남는다.
    @ObservationIgnored private var tabPages: [AppTab: WebPage] = [:]
    @ObservationIgnored private lazy var bridge = WebBridge(push: push)
    @ObservationIgnored let mapHandoff = MapHandoff()

    init() {
        push.onOpen = { [weak self] in self?.openNotification($0) }
    }

    var homePage: WebPage { page(for: .home, path: Self.homePath) }

    private static let homePath: String = {
        #if DEBUG
        if let path = ProcessInfo.processInfo.environment["NEARBOOK_START_PATH"] { return path }
        #endif
        return "/?source=ios-app"
    }()

    /// 탭 막대에서 누른 탭. iOS 26은 다시 누르면 스스로 처음으로 돌아가지만 18은 그러지 않고, 웹 화면은 둘 다 그대로다.
    func select(_ tapped: AppTab) {
        guard tapped == tab else { return tab = tapped }
        tabPages[tapped]?.goToStart()
        reselections[tapped, default: 0] += 1
    }

    private func openNotification(_ url: URL) {
        // 떠 있는 화면이 알림으로 연 화면을 가리지 않게 모두 닫는다.
        externalPage = nil
        isEnteringISBN = false
        Self.closeShareSheet()
        mapHandoff.cancel()
        tab = .home
        homePage.open(url)
    }

    func page(for tab: AppTab, path: String) -> WebPage {
        if let page = tabPages[tab] { return page }
        let page = makePage(path)
        tabPages[tab] = page
        return page
    }

    func makePage(_ path: String) -> WebPage {
        WebPage(url: AppConfig.url(path), bridge: bridge) { [weak self] in self?.handle($0, byScript: $1) }
    }

    private func handle(_ decision: LinkPolicy.Decision, byScript: Bool) {
        switch decision {
        case .scan:
            tab = .scan
        case .safari(let url):
            if byScript, mapHandoff.takes(url) { return }
            externalPage = ExternalPage(url: url)
        case .openApp(let url):
            let attempt = mapHandoff.begin(url)
            UIApplication.shared.open(url) { [weak self] opened in
                guard let webMap = self?.mapHandoff.finish(attempt, opened: opened) else { return }
                self?.externalPage = ExternalPage(url: webMap)
            }
        case .allow, .block:
            break
        }
    }

    /// 공유 창은 UIKit이 직접 띄워 SwiftUI 상태로 닫을 수 없다.
    private static func closeShareSheet() {
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes {
            var top = scene.keyWindow?.rootViewController
            while let next = top?.presentedViewController {
                if next is UIActivityViewController { next.dismiss(animated: false); break }
                top = next
            }
        }
    }
}

/// 웹의 길찾기는 지도 앱을 부르고 0.8초 뒤에 웹 지도도 부른다. iOS가 앱을 열지 묻는 동안 답을 기다렸다가
/// 지도 앱이 열리지 않았을 때만 웹 지도를 연다.
final class MapHandoff {
    private enum State {
        case none
        case asking(webMap: URL?)
        /// 다음 웹 지도를 한 번 막는다. 앱이 열리면 웹의 타이머가 멈췄다가 돌아왔을 때 이어질 수 있어, 시간이 아니라 횟수로 막는다.
        case blockingNext
    }

    private static let appSchemes: Set<String> = ["nmap", "kakaomap"]
    private static let webHosts: Set<String> = ["map.naver.com", "map.kakao.com"]

    private var state = State.none
    private var attempt = 0

    func begin(_ url: URL) -> Int? {
        guard Self.appSchemes.contains(url.scheme?.lowercased() ?? "") else { return nil }
        attempt += 1
        state = .asking(webMap: nil)
        return attempt
    }

    /// 웹이 스스로 부른 웹 지도를 지금 열지 않아야 하면 `true`
    func takes(_ url: URL) -> Bool {
        guard Self.webHosts.contains(url.host()?.lowercased() ?? "") else { return false }
        switch state {
        case .none: return false
        case .asking: state = .asking(webMap: url)
        case .blockingNext: state = .none
        }
        return true
    }

    /// 다른 화면으로 옮겼다. 기다리던 웹 지도를 버리고, 아직 오지 않았으면 와도 막는다.
    func cancel() {
        if case .asking(let webMap) = state { state = webMap == nil ? .blockingNext : .none }
    }

    /// 지도 앱이 열리지 않아 지금 열어야 하는 웹 지도
    func finish(_ attempt: Int?, opened: Bool) -> URL? {
        guard let attempt, attempt == self.attempt, case .asking(let webMap) = state else { return nil }
        // 이미 웹 지도를 부른 뒤라면 더 막을 것이 없다.
        state = opened && webMap == nil ? .blockingNext : .none
        return opened ? nil : webMap
    }
}
