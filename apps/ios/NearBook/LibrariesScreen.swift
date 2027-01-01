import MapKit
import SwiftUI

struct LibrariesScreen: View {
    private enum Selection: Hashable {
        case library(Int)
        case region

        var path: String {
            switch self {
            case .library(let id): "/library/\(id)"
            case .region: "/libraries"
            }
        }
    }

    @State private var nearby = NearbyLibraries()
    @Environment(AppModel.self) private var model
    @State private var selection: Selection?
    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationSplitView {
            List(selection: $selection) {
                nearbySection
                Section("직접 찾기") {
                    NavigationLink(value: Selection.region) { Label("지역별 도서관", systemImage: "map") }
                }
            }
            .refreshable { await nearby.refresh() }
            .navigationTitle("도서관")
        } detail: {
            // 나란히 보이는 iPad에서는 처음부터 지역별 도서관을 채워 둔다.
            if let shown = selection ?? (sizeClass == .regular ? .region : nil) {
                DetailPage(path: shown.path)
            }
        }
        .onAppear(perform: nearby.startIfAllowed)
        .onChange(of: model.reselections[.libraries]) {
            // 나란히 보이는 iPad에는 돌아갈 목록이 이미 보인다.
            if sizeClass == .compact { selection = nil }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { nearby.startIfAllowed() }
        }
    }

    @ViewBuilder private var nearbySection: some View {
        switch nearby.state {
        case .idle:
            notice("내 위치에서 5km 안에 있는 도서관을 거리순으로 보여 드려요. 위치는 도서관을 찾을 때만 써요.",
                   action: "가까운 도서관 찾기", perform: nearby.find)
        case .loading:
            Section {
                HStack(spacing: 12) {
                    ProgressView()
                    Text("가까운 도서관을 찾고 있어요")
                }
            }
        case .denied:
            notice("위치를 쓸 수 없게 되어 있어요. 설정에서 켜거나 아래에서 지역을 직접 고를 수 있어요.", action: "설정 열기") {
                openURL(URL(string: UIApplication.openSettingsURLString)!)
            }
        case .failed:
            notice("가까운 도서관을 불러오지 못했어요.", action: "다시 시도", perform: nearby.find)
        case .loaded(let libraries) where libraries.isEmpty:
            notice("5km 안에서 도서관을 찾지 못했어요.", action: "다시 찾기", perform: nearby.find)
        case .loaded(let libraries):
            Section {
                if nearby.refreshFailed {
                    Text("새로 찾지 못해 앞서 찾은 목록을 보여 드려요.").font(.footnote).foregroundStyle(.secondary)
                }
                map(libraries)
                    // 다시 찾으면 지도도 새 자리로 옮긴다.
                    .id(nearby.foundAt)
                    .listRowInsets(EdgeInsets())
                ForEach(libraries) { library in
                    NavigationLink(value: Selection.library(library.id)) { LibraryRow(library: library) }
                }
            } header: {
                HStack {
                    Text("가까운 도서관")
                    Spacer()
                    if nearby.isFinding {
                        ProgressView().accessibilityLabel("가까운 도서관을 찾고 있어요")
                    } else {
                        Button(action: nearby.find) {
                            Label("다시 찾기", systemImage: "location").tapArea()
                        }
                        .font(.subheadline)
                    }
                }
                .textCase(nil)
            }
        }
    }

    private func map(_ libraries: [Library]) -> some View {
        Map {
            UserAnnotation()
            ForEach(libraries) { library in
                Marker(library.name, systemImage: "book", coordinate: library.coordinate)
                    .tint(Color.accentColor)
            }
        }
        .frame(height: 220)
        .accessibilityLabel("가까운 도서관 지도")
    }

    private func notice(_ text: String, action: String, perform: @escaping () -> Void) -> some View {
        Section("가까운 도서관") {
            Text(text).foregroundStyle(.secondary)
            Button(action, systemImage: "location", action: perform)
        }
    }
}

private struct LibraryRow: View {
    let library: Library

    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 2) {
                Text(library.name)
                if let address = library.address {
                    Text(address).font(.footnote).foregroundStyle(.secondary)
                }
            }
            Spacer()
            if let distance = library.distanceText {
                Text(distance).font(.footnote).monospacedDigit().foregroundStyle(.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

extension View {
    /// 글자만 있는 단추도 손가락으로 누르기 쉬운 크기(44pt)로 만든다.
    func tapArea() -> some View {
        frame(minWidth: 44, minHeight: 44).contentShape(.rect)
    }
}
