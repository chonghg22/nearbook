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
    let network = NetworkMonitor()
    let push = PushNotifications()

    /// 탭마다 웹뷰를 하나씩 계속 쓴다. 탭을 옮겨도 보던 자리가 남는다.
    @ObservationIgnored private var tabPages: [AppTab: WebPage] = [:]
    @ObservationIgnored private lazy var bridge = WebBridge(push: push)
    @ObservationIgnored private var openedAppAt: Date?

    init() {
        push.onOpen = { [weak self] in self?.openNotification($0) }
    }

    var homePage: WebPage { page(for: .home, path: "/?source=ios-app") }

    private func openNotification(_ url: URL) {
        externalPage = nil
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
        WebPage(url: AppConfig.url(path), bridge: bridge) { [weak self] in self?.handle($0) }
    }

    private func handle(_ decision: LinkPolicy.Decision) {
        switch decision {
        case .scan:
            tab = .scan
        case .safari(let url):
            // 웹의 길찾기는 지도 앱을 부른 뒤 0.8초 뒤에 웹 지도도 연다. 앱이 열렸으면 웹 지도는 열지 않는다.
            if let openedAppAt, Date.now.timeIntervalSince(openedAppAt) < 3 { return }
            externalPage = ExternalPage(url: url)
        case .openApp(let url):
            UIApplication.shared.open(url) { [weak self] opened in
                if opened { self?.openedAppAt = .now }
            }
        case .allow, .block:
            break
        }
    }
}
