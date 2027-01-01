import SwiftUI

@main
struct NearBookApp: App {
    @State private var model = AppModel()

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(model)
                .environment(model.network)
        }
    }
}
