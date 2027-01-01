import Foundation
import Network
import Observation

@Observable
final class NetworkMonitor {
    private(set) var isOnline = true
    private let monitor = NWPathMonitor()

    init() {
        #if DEBUG
        // 시뮬레이터는 Mac의 연결을 그대로 써서 끊을 수 없다. 끊긴 화면을 볼 때만 쓴다.
        if ProcessInfo.processInfo.environment["NEARBOOK_OFFLINE"] == "1" {
            isOnline = false
            return
        }
        #endif
        monitor.pathUpdateHandler = { [weak self] path in
            let online = path.status != .unsatisfied
            Task { @MainActor in self?.isOnline = online }
        }
        monitor.start(queue: .main)
    }
}
