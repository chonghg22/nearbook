import Observation
import UIKit
import WebKit

/// 웹 화면 하나. 웹뷰와 그 상태(제목, 뒤로 가기, 오류)를 함께 가진다.
@Observable
final class WebPage: NSObject {
    enum Failure: Equatable {
        case offline
        case unreachable
    }

    private(set) var title = ""
    private(set) var url: URL?
    private(set) var canGoBack = false
    private(set) var isLoading = false
    private(set) var progress = 0.0
    private(set) var failure: Failure?

    /// 오류 화면을 닫으면 돌아갈 화면이 있는지
    var hasContent: Bool { webView.url != nil && hasCommitted }
    var shareURL: URL? { policy.shareURL(url) }

    @ObservationIgnored let webView: WKWebView
    @ObservationIgnored private let startURL: URL
    @ObservationIgnored private let policy = LinkPolicy(baseURL: AppConfig.baseURL)
    @ObservationIgnored private let onLink: (LinkPolicy.Decision, _ byScript: Bool) -> Void
    @ObservationIgnored private var observations: [NSKeyValueObservation] = []
    @ObservationIgnored private var hasStarted = false
    @ObservationIgnored private var hasCommitted = false
    @ObservationIgnored private var failedURL: URL?
    @ObservationIgnored private var crashedAt: Date?

    init(url: URL, bridge: WebBridge, onLink: @escaping (LinkPolicy.Decision, _ byScript: Bool) -> Void) {
        startURL = url
        self.onLink = onLink
        let configuration = WKWebViewConfiguration()
        configuration.applicationNameForUserAgent = AppConfig.userAgentToken
        configuration.allowsInlineMediaPlayback = true
        // iPad도 모바일 User-Agent를 써야 웹의 길찾기가 지도 앱을 연다. 화면 폭은 그대로 넓게 잡힌다.
        configuration.defaultWebpagePreferences.preferredContentMode = .mobile
        webView = WKWebView(frame: .zero, configuration: configuration)
        super.init()

        configuration.userContentController.add(ScanMessageHandler(self), name: WebPageScript.scanMessage)
        configuration.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: WebBridge.name)
        addPageScript()
        NotificationCenter.default.addObserver(
            self, selector: #selector(textSizeChanged), name: UIContentSizeCategory.didChangeNotification, object: nil)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        // 웹이 viewport-fit=cover를 써서 그냥 두면 맨 아래 내용이 탭 막대에 가린다.
        webView.scrollView.contentInsetAdjustmentBehavior = .always
        let refresh = UIRefreshControl()
        refresh.addTarget(self, action: #selector(refreshed), for: .valueChanged)
        webView.scrollView.refreshControl = refresh
        #if DEBUG
        webView.isInspectable = true
        #endif
        observe()
    }

    func startIfNeeded() {
        guard !hasStarted else { return }
        hasStarted = true
        webView.load(URLRequest(url: startURL))
    }

    func open(_ url: URL) {
        hasStarted = true
        webView.load(URLRequest(url: url))
    }

    func goBack() {
        // 열지 못한 화면에서 뒤로 가면 보던 화면이다. 웹뷰는 아직 그 화면에 있다.
        if failure != nil, hasContent { dismissFailure() } else { webView.goBack() }
    }

    /// 이 탭의 시작 화면으로 돌아간다. 꺼진 앱을 알림으로 열었으면 기록에 시작 화면이 없으므로 새로 연다.
    func goToStart() {
        guard hasContent else { return }
        if failure != nil { dismissFailure() }
        let history = webView.backForwardList
        if let start = history.backList.first(where: { isStart($0.url) }) {
            webView.go(to: start)
        } else if let current = history.currentItem, !isStart(current.url) {
            webView.load(URLRequest(url: startURL))
        }
    }

    private func isStart(_ url: URL) -> Bool {
        policy.isInternal(url) && url.path() == startURL.path()
    }

    func retry() {
        guard failure != nil else { return }
        webView.load(URLRequest(url: failedURL ?? webView.url ?? startURL))
    }

    func dismissFailure() {
        failure = nil
        failedURL = nil
    }

    @objc private func refreshed() {
        if webView.url == nil { webView.load(URLRequest(url: startURL)) } else { webView.reload() }
    }

    private func addPageScript() {
        let percent = WebPageScript.textPercent(UIApplication.shared.preferredContentSizeCategory)
        webView.configuration.userContentController.addUserScript(
            WebPageScript.make(host: AppConfig.baseURL.host() ?? "", textPercent: percent))
    }

    @objc private func textSizeChanged() {
        webView.configuration.userContentController.removeAllUserScripts()
        addPageScript()
        guard let url = webView.url, policy.isInternal(url) else { return }
        let percent = WebPageScript.textPercent(UIApplication.shared.preferredContentSizeCategory)
        webView.evaluateJavaScript(WebPageScript.textSize(percent))
    }

    private func observe() {
        observations = [
            webView.observe(\.title) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.title = Self.displayTitle(view.title) }
            },
            webView.observe(\.url) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.urlChanged(view.url) }
            },
            webView.observe(\.canGoBack) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.canGoBack = view.canGoBack }
            },
            webView.observe(\.isLoading) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.isLoading = view.isLoading }
            },
            webView.observe(\.estimatedProgress) { [weak self] view, _ in
                MainActor.assumeIsolated { self?.progress = view.estimatedProgress }
            },
        ]
    }

    private func urlChanged(_ newURL: URL?) {
        url = newURL
        // 웹 안에서 주소만 바뀌는 이동은 탐색 승인을 거치지 않는다. 스크립트가 놓친 경우를 여기서 막는다.
        if let newURL, policy.isInternal(newURL), LinkPolicy.isScan(newURL) {
            if webView.canGoBack { webView.goBack() }
            onLink(.scan, true)
        }
    }

    fileprivate func openScanner() {
        onLink(.scan, false)
    }

    static func displayTitle(_ title: String?) -> String {
        let name = (title ?? "").components(separatedBy: " | ").first ?? ""
        return name.hasPrefix("우리동네책") ? "우리동네책" : name
    }

    private func fail(_ error: Error) {
        webView.scrollView.refreshControl?.endRefreshing()
        let error = error as NSError
        // 사용자가 다른 곳을 눌러 취소된 이동과, 정책으로 막은 이동(102)은 오류가 아니다.
        if error.domain == NSURLErrorDomain, error.code == NSURLErrorCancelled { return }
        if error.domain == "WebKitErrorDomain", error.code == 102 { return }
        failedURL = error.userInfo[NSURLErrorFailingURLErrorKey] as? URL
        // 서버가 연결을 끊은 것(NetworkConnectionLost)은 기기가 끊긴 것과 다르다.
        let offline = [NSURLErrorNotConnectedToInternet, NSURLErrorDataNotAllowed]
        failure = error.domain == NSURLErrorDomain && offline.contains(error.code) ? .offline : .unreachable
    }
}

extension WebPage: WKNavigationDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        // 새 창 요청(targetFrame == nil)은 createWebViewWith가 처리한다.
        guard let frame = action.targetFrame else { return .allow }
        let decision = policy.decide(url, isMainFrame: frame.isMainFrame)
        if decision == .allow { return .allow }
        onLink(decision, action.navigationType == .other)
        return .cancel
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        hasCommitted = true
        dismissFailure()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.scrollView.refreshControl?.endRefreshing()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        fail(error)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // 바로 또 죽는 화면을 끝없이 다시 열지 않는다.
        if let crashedAt, Date.now.timeIntervalSince(crashedAt) < 10 {
            hasCommitted = false
            failure = .unreachable
        } else {
            webView.reload()
        }
        crashedAt = .now
    }
}

extension WebPage: WKUIDelegate {
    func webView(
        _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        let decision = policy.decide(url)
        if case .openApp = decision, !action.sourceFrame.isMainFrame { return nil }
        if decision == .allow { webView.load(action.request) } else { onLink(decision, action.navigationType == .other) }
        return nil
    }

    func webView(
        _ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
        initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
    ) async -> WKPermissionDecision {
        // 카메라는 앱 스캐너만 쓴다.
        .deny
    }
}

/// 콘텐츠 컨트롤러가 처리기를 강하게 잡으므로 사이에 두어 순환을 끊는다.
private final class ScanMessageHandler: NSObject, WKScriptMessageHandler {
    private weak var page: WebPage?

    init(_ page: WebPage) {
        self.page = page
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame else { return }
        page?.openScanner()
    }
}
