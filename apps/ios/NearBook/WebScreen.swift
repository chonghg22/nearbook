import SafariServices
import SwiftUI
import WebKit

struct WebScreen: View {
    let page: WebPage
    @Environment(NetworkMonitor.self) private var network

    var body: some View {
        WebViewContainer(webView: page.webView)
            .ignoresSafeArea(edges: .bottom)
            .overlay {
                if let failure = page.failure {
                    ConnectionErrorView(
                        offline: failure == .offline || !network.isOnline,
                        canDismiss: page.hasContent,
                        retry: { page.retry() },
                        dismiss: { page.dismissFailure() }
                    )
                }
            }
            .overlay(alignment: .top) {
                if page.isLoading {
                    ProgressView(value: page.progress)
                        .progressViewStyle(.linear)
                        .accessibilityLabel("불러오는 중")
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) {
                if !network.isOnline, page.failure == nil {
                    Label("인터넷 연결이 끊겼어요. 보던 화면만 볼 수 있어요.", systemImage: "wifi.slash")
                        .font(.footnote)
                        .frame(maxWidth: .infinity)
                        .padding(8)
                        .background(.yellow.opacity(0.25))
                        .background(Color(.systemBackground))
                }
            }
            .navigationTitle(page.title)
            .navigationBarTitleDisplayMode(.inline)
            // 웹 안에서 돌아갈 곳이 있으면 그쪽이 먼저다.
            .navigationBarBackButtonHidden(page.canGoBack)
            .toolbar { pageToolbar }
            .onAppear(perform: page.startIfNeeded)
            .onChange(of: network.isOnline) { _, online in
                if online { page.retry() }
            }
    }

    @ToolbarContentBuilder private var pageToolbar: some ToolbarContent {
        if page.canGoBack {
            ToolbarItem(placement: .topBarLeading) {
                Button("뒤로", systemImage: "chevron.backward") { page.goBack() }
            }
        }
        if let url = page.shareURL {
            ToolbarItem(placement: .topBarTrailing) {
                ShareLink(item: url, subject: Text(page.title)) {
                    Label("공유", systemImage: "square.and.arrow.up")
                }
            }
        }
    }
}

private struct WebViewContainer: UIViewRepresentable {
    let webView: WKWebView

    func makeUIView(context: Context) -> WKWebView { webView }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

struct ConnectionErrorView: View {
    let offline: Bool
    let canDismiss: Bool
    let retry: () -> Void
    let dismiss: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(offline ? "인터넷에 연결되어 있지 않아요" : "화면을 불러오지 못했어요",
                  systemImage: offline ? "wifi.slash" : "exclamationmark.icloud")
        } description: {
            Text(offline
                ? "Wi-Fi나 셀룰러 연결을 확인해 주세요. 연결되면 자동으로 다시 불러와요."
                : "잠시 후 다시 시도해 주세요.")
        } actions: {
            Button("다시 시도", action: retry)
                .buttonStyle(.borderedProminent)
                .controlSize(.large)
            if canDismiss {
                Button(action: dismiss) { Text("보던 화면으로").tapArea() }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color(.systemBackground))
    }
}

struct SafariView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        SFSafariViewController(url: url)
    }

    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}
