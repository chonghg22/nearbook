import CoreLocation
import Foundation
import Testing
@testable import NearBook

/// 권한을 바꾸고 서버 답을 원하는 때에 주는 가짜
private final class Fake {
    var permission = CLAuthorizationStatus.authorizedWhenInUse
    private var replies: [CheckedContinuation<(Data, URLResponse), any Error>] = []

    func fetch(_ request: URLRequest) async throws -> (Data, URLResponse) {
        try await withCheckedThrowingContinuation { replies.append($0) }
    }

    /// 요청이 올 때까지 기다렸다가 답한다.
    func reply(name: String) async {
        while replies.isEmpty { await Task.yield() }
        let body = #"[{"id":1,"name":"\#(name)","address":null,"lat":37.5,"lng":127,"distanceKm":1}]"#
        let response = HTTPURLResponse(url: URL(string: "https://example.com")!, statusCode: 200, httpVersion: nil, headerFields: nil)!
        replies.removeFirst().resume(returning: (Data(body.utf8), response))
        for _ in 0..<20 { await Task.yield() }
    }

    func waitForRequest() async {
        while replies.isEmpty { await Task.yield() }
    }
}

struct NearbyLibrariesTests {
    private let here = CLLocation(latitude: 37.5, longitude: 127)

    private func names(_ nearby: NearbyLibraries) -> [String]? {
        if case .loaded(let libraries) = nearby.state { libraries.map(\.name) } else { nil }
    }

    @Test(.timeLimit(.minutes(1))) func lateAnswerDoesNotCoverDeniedNotice() async {
        let fake = Fake()
        let nearby = NearbyLibraries(authorization: { fake.permission }, fetch: fake.fetch)
        nearby.find()
        nearby.locationManager(CLLocationManager(), didUpdateLocations: [here])
        await fake.waitForRequest()

        fake.permission = .denied
        nearby.startIfAllowed()
        #expect(nearby.state == .denied && !nearby.isFinding)
        await fake.reply(name: "늦은 답")
        #expect(nearby.state == .denied)
        #expect(nearby.foundAt == nil)

        // 다시 허용하면 새로 찾는다.
        fake.permission = .authorizedWhenInUse
        nearby.startIfAllowed()
        #expect(nearby.isFinding)
        nearby.locationManager(CLLocationManager(), didUpdateLocations: [here])
        await fake.reply(name: "새 답")
        #expect(names(nearby) == ["새 답"])
    }

    /// 권한을 껐다 바로 켜면 앞 요청의 답이 새 찾기보다 먼저 올 수 있다.
    @Test(.timeLimit(.minutes(1))) func answerOfStoppedSearchIsIgnoredWhileSearchingAgain() async {
        let fake = Fake()
        let nearby = NearbyLibraries(authorization: { fake.permission }, fetch: fake.fetch)
        nearby.find()
        nearby.locationManager(CLLocationManager(), didUpdateLocations: [here])
        await fake.waitForRequest()
        fake.permission = .denied
        nearby.startIfAllowed()
        fake.permission = .authorizedWhenInUse
        nearby.startIfAllowed()
        await fake.reply(name: "늦은 답")
        #expect(nearby.isFinding && names(nearby) == nil)
    }
}
