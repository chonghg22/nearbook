import SwiftUI

struct MyScreen: View {
    private struct Item: Hashable, Identifiable {
        let label: String
        let icon: String
        let path: String
        var id: String { path }
    }

    private static let account = [
        Item(label: "로그인 · 내 책장", icon: "books.vertical", path: "/me"),
        Item(label: "위시리스트", icon: "heart", path: "/me/wishlist"),
        Item(label: "내 도서관", icon: "star", path: "/me/libraries"),
        Item(label: "알림 설정", icon: "bell", path: "/me/notifications"),
        Item(label: "계정 삭제", icon: "person.crop.circle.badge.minus", path: "/account-deletion"),
    ]
    private static let help = [
        Item(label: "공지사항", icon: "megaphone", path: "/notices"),
        Item(label: "자주 묻는 질문", icon: "questionmark.circle", path: "/qna"),
        Item(label: "오류신고 · 건의사항", icon: "exclamationmark.bubble", path: "/feedback"),
        Item(label: "개인정보처리방침", icon: "hand.raised", path: "/privacy"),
        Item(label: "이용약관", icon: "doc.text", path: "/terms"),
    ]

    @State private var selection: Item?
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        NavigationSplitView {
            List(selection: $selection) {
                Section("계정") { rows(Self.account) }
                if sizeClass == .compact {
                    Section("둘러보기") {
                        rows(BrowseItem.allCases.map { Item(label: $0.label, icon: $0.icon, path: $0.path) })
                    }
                }
                Section("도움말과 약관") { rows(Self.help) }
                Section { LabeledContent("앱 버전", value: AppConfig.version) }
            }
            .navigationTitle("내 정보")
        } detail: {
            if let selection {
                DetailPage(path: selection.path)
            } else {
                ContentUnavailableView("왼쪽에서 항목을 고르세요", systemImage: "person.crop.circle")
            }
        }
        .onChange(of: model.reselections[.my]) {
            if sizeClass == .compact { selection = nil }
        }
    }

    private func rows(_ items: [Item]) -> some View {
        ForEach(items) { item in
            NavigationLink(value: item) { Label(item.label, systemImage: item.icon) }
        }
    }
}

/// 목록 옆이나 위에 여는 웹 화면. 주소가 바뀌면 새로 연다.
struct DetailPage: View {
    let path: String
    @Environment(AppModel.self) private var model
    @State private var page: WebPage?

    var body: some View {
        NavigationStack {
            // 웹뷰는 한 번 붙으면 바뀌지 않으므로 화면이 바뀔 때 새로 붙인다.
            if let page { WebScreen(page: page).id(ObjectIdentifier(page)) }
        }
        .task(id: path) { page = model.makePage(path) }
    }
}
