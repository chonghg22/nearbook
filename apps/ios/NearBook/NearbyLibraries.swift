import CoreLocation
import Foundation
import Observation

nonisolated struct Library: Decodable, Identifiable, Hashable, Sendable {
    let id: Int
    let name: String
    let address: String?
    let lat: Double
    let lng: Double
    let distanceKm: Double?

    var coordinate: CLLocationCoordinate2D { .init(latitude: lat, longitude: lng) }

    var distanceText: String? {
        distanceKm.map { $0 < 1 ? "\(Int(($0 * 1000).rounded()))m" : String(format: "%.1fkm", $0) }
    }

    /// 지금 API는 배열을 그대로 주고, 다른 도서관 API는 `data`로 감싼다. 둘 다 받는다.
    static func decodeList(_ data: Data) throws -> [Library] {
        struct Envelope: Decodable { let data: [Library] }
        let decoder = JSONDecoder()
        if let list = try? decoder.decode([Library].self, from: data) { return list }
        return try decoder.decode(Envelope.self, from: data).data
    }
}

@Observable
final class NearbyLibraries: NSObject, CLLocationManagerDelegate {
    enum State: Equatable {
        case idle
        case loading
        case loaded([Library])
        case denied
        case failed
    }

    private(set) var state: State = .idle
    private(set) var isFinding = false
    /// 목록이 있는데 다시 찾지 못했다. 예전 목록은 그대로 둔다.
    private(set) var refreshFailed = false
    private(set) var foundAt: Date?
    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private var isWaiting = false
    /// 한 번 물어도 위치가 여러 번 오거나 위치 바로 뒤에 오류가 오기도 한다. 처음 답만 쓴다.
    @ObservationIgnored private var needsLocation = false
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private let authorization: (() -> CLAuthorizationStatus)?
    @ObservationIgnored private let fetch: (URLRequest) async throws -> (Data, URLResponse)
    @ObservationIgnored private var waiters: [CheckedContinuation<Void, Never>] = []

    /// 이만큼 지난 목록은 도서관 탭을 열거나 앱으로 돌아올 때 다시 찾는다.
    nonisolated static let maxAge: TimeInterval = {
        #if DEBUG
        if let value = ProcessInfo.processInfo.environment["NEARBOOK_NEARBY_MAX_AGE"].flatMap(TimeInterval.init) { return value }
        #endif
        return 300
    }()

    /// 시험에서만 권한과 서버 답을 바꿔 넣는다.
    init(
        authorization: (() -> CLAuthorizationStatus)? = nil,
        fetch: @escaping (URLRequest) async throws -> (Data, URLResponse) = { try await URLSession.shared.data(for: $0) }
    ) {
        self.authorization = authorization
        self.fetch = fetch
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.delegate = self
    }

    private var permission: CLAuthorizationStatus { authorization?() ?? manager.authorizationStatus }

    /// 이미 허용한 사람에게만 바로 보여 준다. 권한은 사용자가 단추를 눌렀을 때만 묻는다.
    func startIfAllowed() {
        switch permission {
        case .authorizedWhenInUse, .authorizedAlways:
            if state == .idle || state == .denied || Self.isStale(foundAt) { find() }
        case .denied, .restricted:
            deny()
        default:
            break
        }
    }

    nonisolated static func isStale(_ foundAt: Date?, now: Date = .now) -> Bool {
        foundAt.map { now.timeIntervalSince($0) >= maxAge } ?? false
    }

    /// 당겨서 새로고침. 끝날 때까지 기다린다.
    func refresh() async {
        find()
        guard isFinding else { return }
        await withCheckedContinuation { waiters.append($0) }
    }

    func find() {
        guard !isFinding else { return }
        switch permission {
        case .notDetermined:
            isWaiting = true
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            isWaiting = false
            isFinding = true
            needsLocation = true
            refreshFailed = false
            // 다시 찾는 동안에는 보던 목록을 남긴다.
            if foundAt == nil { state = .loading }
            manager.requestLocation()
        default:
            deny()
        }
    }

    /// 찾던 것도 그만둔다. 늦게 온 답이 안내를 덮지 않는다.
    private func deny() {
        loading?.cancel()
        isWaiting = false
        needsLocation = false
        isFinding = false
        foundAt = nil
        state = .denied
        resumeWaiters()
    }

    private func finish(_ libraries: [Library]?) {
        isFinding = false
        if let libraries {
            state = .loaded(libraries)
            foundAt = .now
        } else if foundAt != nil {
            refreshFailed = true
        } else {
            state = .failed
        }
        resumeWaiters()
    }

    private func resumeWaiters() {
        waiters.forEach { $0.resume() }
        waiters = []
    }

    private func load(_ coordinate: CLLocationCoordinate2D) async {
        // 약 100m 단위로 줄여 보낸다. 5km 안을 찾는 데는 충분하다.
        let query = [
            URLQueryItem(name: "lat", value: String(format: "%.3f", coordinate.latitude)),
            URLQueryItem(name: "lng", value: String(format: "%.3f", coordinate.longitude)),
            URLQueryItem(name: "radius", value: "5"),
        ]
        let request = URLRequest(url: AppConfig.url("/api/libraries/near").appending(queryItems: query), timeoutInterval: 15)
        do {
            let (data, response) = try await fetch(request)
            guard !Task.isCancelled else { return }
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            finish(try Library.decodeList(data))
        } catch {
            guard !Task.isCancelled else { return }
            finish(nil)
        }
    }

    nonisolated func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        MainActor.assumeIsolated {
            guard isWaiting, self.manager.authorizationStatus != .notDetermined else { return }
            find()
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let coordinate = locations.last?.coordinate else { return }
        MainActor.assumeIsolated {
            guard needsLocation else { return }
            needsLocation = false
            loading = Task { await load(coordinate) }
        }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated {
            guard needsLocation else { return }
            needsLocation = false
            finish(nil)
        }
    }
}
