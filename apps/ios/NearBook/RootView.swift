import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        @Bindable var model = model
        TabView(selection: Binding { model.tab } set: { model.select($0) }) {
            Tab("홈", systemImage: "house", value: AppTab.home) {
                NavigationStack {
                    WebScreen(page: model.homePage)
                }
            }
            Tab("검색", systemImage: "magnifyingglass", value: AppTab.search) {
                NavigationStack {
                    WebScreen(page: model.page(for: .search, path: "/search"))
                }
            }
            Tab("스캔", systemImage: "barcode.viewfinder", value: AppTab.scan) {
                ScannerScreen()
            }
            Tab("도서관", systemImage: "building.columns", value: AppTab.libraries) {
                LibrariesScreen()
            }
            Tab("내 정보", systemImage: "person.crop.circle", value: AppTab.my) {
                MyScreen()
            }
            if sizeClass == .regular {
                TabSection("둘러보기") {
                    ForEach(BrowseItem.allCases) { item in
                        Tab(item.label, systemImage: item.icon, value: AppTab.browse(item)) {
                            NavigationStack {
                                WebScreen(page: model.page(for: .browse(item), path: item.path))
                            }
                        }
                    }
                }
                .defaultVisibility(.hidden, for: .tabBar)
            }
        }
        .tabViewStyle(.sidebarAdaptable)
        .sheet(item: $model.externalPage) { page in
            SafariView(url: page.url).ignoresSafeArea()
        }
        .onChange(of: sizeClass) { _, size in
            // 좁아지면 사이드바 항목이 사라지므로 빈 화면이 되지 않게 홈으로 옮긴다.
            if size == .compact, case .browse = model.tab { model.tab = .home }
        }
    }
}
