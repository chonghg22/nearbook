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
    @ObservationIgnored private let manager = CLLocationManager()
    @ObservationIgnored private var isWaiting = false

    override init() {
        super.init()
        manager.desiredAccuracy = kCLLocationAccuracyHundredMeters
        manager.delegate = self
    }

    /// 이미 허용한 사람에게만 바로 보여 준다. 권한은 사용자가 단추를 눌렀을 때만 묻는다.
    func startIfAllowed() {
        switch manager.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            if state == .idle || state == .denied { find() }
        case .denied, .restricted:
            state = .denied
        default:
            break
        }
    }

    func find() {
        switch manager.authorizationStatus {
        case .notDetermined:
            isWaiting = true
            manager.requestWhenInUseAuthorization()
        case .authorizedWhenInUse, .authorizedAlways:
            isWaiting = false
            state = .loading
            manager.requestLocation()
        default:
            state = .denied
        }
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
            let (data, response) = try await URLSession.shared.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
            state = .loaded(try Library.decodeList(data))
        } catch {
            state = .failed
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
        MainActor.assumeIsolated { _ = Task { await load(coordinate) } }
    }

    nonisolated func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        MainActor.assumeIsolated { state = .failed }
    }
}
