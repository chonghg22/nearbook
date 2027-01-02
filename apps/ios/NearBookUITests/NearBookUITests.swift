import CoreLocation
import UIKit
import XCTest

/// 시험 서버가 다른 스레드에서 받은 주소
private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var values: [String] = []
    var paths: [String] { lock.withLock { values } }
    func add(_ path: String) { lock.withLock { values.append(path) } }
}

/// 로컬 시험 서버(`apps/web/e2e`)로 도는 흐름 시험. 실행 방법은 README에 있다.
@MainActor
final class NearBookUITests: XCTestCase {
    private let isbn = "9791161571195"
    private var app: XCUIApplication!

    override func setUp() async throws {
        continueAfterFailure = false
        app = launch()
    }

    private func launch(base: String = localWeb, environment: [String: String] = [:]) -> XCUIApplication {
        let app = XCUIApplication()
        app.launchEnvironment = environment
        app.launchEnvironment["NEARBOOK_BASE_URL"] = base
        app.launch()
        return app
    }

    private func openTab(_ name: String) {
        let phone = app.tabBars.buttons[name]
        let button = phone.exists ? phone : app.buttons[name].firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 20), name)
        button.tap()
    }

    private func webText(_ text: String) -> XCUIElement {
        app.webViews.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
    }

    private func assertShows(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(webText(text).waitForExistence(timeout: 30), text, file: file, line: line)
    }

    /// 목록의 줄은 iPhone과 iPad에서 모두 단추여야 한다(VoiceOver가 누를 수 있다고 알려 준다).
    private func row(_ name: String) -> XCUIElement {
        app.buttons[name].firstMatch
    }

    private func allow(_ index: Int) {
        let button = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons.element(boundBy: index)
        if button.waitForExistence(timeout: 5) { button.tap() }
    }

    /// 카메라 안내가 나오면 권한을 정하고 지나간다. 시뮬레이터에는 카메라가 없다.
    private func passCameraIntro() {
        let next = app.buttons["계속"].firstMatch
        if next.waitForExistence(timeout: 3) {
            next.tap()
            allow(1)
        }
        XCTAssertTrue(app.buttons["ISBN 숫자로 찾기"].firstMatch.waitForExistence(timeout: 10))
    }

    private func enterISBN(_ value: String) {
        app.buttons["ISBN 숫자로 찾기"].firstMatch.tap()
        let field = app.textFields["ISBN"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.tap()
        field.typeText(value + "\n")
    }

    func testHomeHidesWebHeader() {
        assertShows("우리 동네 도서관")
        XCTAssertFalse(app.webViews.buttons["메뉴 열기"].exists)
        XCTAssertFalse(app.buttons["뒤로"].exists)
    }

    func testSearchOpensBookAndGoesBack() {
        openTab("검색")
        let field = app.webViews.searchFields.firstMatch.exists ? app.webViews.searchFields.firstMatch : app.webViews.textFields.firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 30))
        field.tap()
        field.typeText("회귀\n")
        let book = app.webViews.links.containing(NSPredicate(format: "label CONTAINS '회귀 검증을 위한 책'")).firstMatch
        XCTAssertTrue(book.waitForExistence(timeout: 30))
        book.tap()
        XCTAssertTrue(app.buttons["공유"].firstMatch.waitForExistence(timeout: 30))
        assertShows("검증 출판사")
        app.buttons["뒤로"].firstMatch.tap()
        XCTAssertTrue(book.waitForExistence(timeout: 30))
    }

    func testScanByNumberOpensBook() {
        openTab("스캔")
        passCameraIntro()
        enterISBN("9791161571196")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH 'ISBN이 맞지 않아요'")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["취소"].tap()
        enterISBN(isbn)
        assertShows("회귀 검증을 위한 책")
        // 앱 화면 위에 연 책에서는 앱의 뒤로 단추로 스캔 화면에 돌아온다.
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["ISBN 숫자로 찾기"].firstMatch.waitForExistence(timeout: 10))
    }

    func testWebScanLinkOpensNativeScanner() {
        let link = app.webViews.links["ISBN 바코드 스캔"]
        XCTAssertTrue(link.waitForExistence(timeout: 30))
        link.tap()
        XCTAssertTrue(app.navigationBars["바코드 스캔"].waitForExistence(timeout: 10))
    }

    func testCameraIntroHasOneButton() {
        app.terminate()
        app.resetAuthorizationStatus(for: .camera)
        app = launch()
        openTab("스캔")
        XCTAssertTrue(app.buttons["계속"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["ISBN 숫자로 찾기"].exists)
        app.buttons["계속"].firstMatch.tap()
        allow(0)
        // 거절한 뒤에는 숫자로 찾을 수 있다.
        let entry = app.buttons["ISBN 숫자로 찾기"].firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["설정 열기"].exists)
        XCTAssertGreaterThanOrEqual(entry.frame.height, 44)
    }

    func testNearbyLibrariesCanBeFoundAgain() throws {
        let asked = Recorder()
        let listener = try serve(port: 3199) { path in
            guard path.hasPrefix("/api/libraries/near") else { return "<h1>시험</h1>" }
            asked.add(path)
            return #"[{"id":1,"name":"시험 도서관","address":null,"lat":37.5665,"lng":126.978,"distanceKm":0.1}]"#
        }
        defer { listener.cancel() }
        func move(_ latitude: Double, _ longitude: Double) {
            XCUIDevice.shared.location = XCUILocation(location: .init(latitude: latitude, longitude: longitude))
        }
        func assertAsked(_ count: Int, _ latitude: String, line: UInt = #line) {
            let done = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in asked.paths.count >= count }, object: nil)
            XCTAssertEqual(XCTWaiter.wait(for: [done], timeout: 20), .completed, "\(asked.paths)", line: line)
            XCTAssertTrue(asked.paths.last?.contains("lat=\(latitude)") == true, "\(asked.paths)", line: line)
        }
        defer { move(37.57, 126.978) }
        move(37.57, 126.978)
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199", environment: ["NEARBOOK_NEARBY_MAX_AGE": "8"])
        openTab("도서관")
        let find = app.buttons["가까운 도서관 찾기"]
        if find.waitForExistence(timeout: 3) {
            find.tap()
            allow(1)
        }
        assertAsked(1, "37.570")

        move(35.18, 129.076)
        let again = app.buttons["다시 찾기"].firstMatch
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        again.tap()
        assertAsked(2, "35.180")

        move(33.5, 126.531)
        XCTAssertTrue(again.waitForExistence(timeout: 10))
        // iPad의 좁은 목록은 단추를 잡고 당기면 움직이지 않고, iPhone은 목록 아래에 당길 자리가 모자란다.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        let middle = (isPad ? row("지역별 도서관") : again).coordinate(withNormalizedOffset: .init(dx: 0.5, dy: 0.5))
        let start = middle.withOffset(.init(dx: 0, dy: isPad ? 60 : 0))
        let end = start.withOffset(.init(dx: 0, dy: isPad ? 500 : 400))
        start.press(forDuration: 0.05, thenDragTo: end, withVelocity: .slow, thenHoldForDuration: 0.5)
        assertAsked(3, "33.500")

        // 오래된 목록은 앱으로 돌아올 때 다시 찾는다.
        move(37.57, 126.978)
        XCUIDevice.shared.press(.home)
        Thread.sleep(forTimeInterval: 9)
        app.activate()
        assertAsked(4, "37.570")
        XCTAssertTrue(row("시험 도서관, 100m").waitForExistence(timeout: 10))
    }

    /// 선택된 탭을 다시 누르면 처음 화면으로, 다른 탭에 다녀오면 보던 자리로 돌아온다.
    func testTappingSelectedTabReturnsToStart() throws {
        let listener = try serve(port: 3199) { path in
            """
            <meta name=viewport content="width=device-width"><h1>주소 \(path.components(separatedBy: "?")[0])</h1><a href="/next">다음</a>
            """
        }
        defer { listener.cancel() }
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199")
        for (tab, start) in [("홈", "주소 /"), ("검색", "주소 /search")] {
            openTab(tab)
            let next = app.webViews.links["다음"].firstMatch
            assertShows(start)
            next.tap()
            assertShows("주소 /next")
            openTab("스캔")
            openTab(tab)
            assertShows("주소 /next")
            openTab(tab)
            XCTAssertTrue(app.webViews.staticTexts[start].waitForExistence(timeout: 10), tab)
            XCTAssertFalse(app.buttons["뒤로"].exists, tab)
        }

        openTab("스캔")
        passCameraIntro()
        enterISBN(isbn)
        assertShows("주소 /book/\(isbn)")
        openTab("홈")
        openTab("스캔")
        assertShows("주소 /book/\(isbn)")
        openTab("스캔")
        XCTAssertTrue(app.buttons["ISBN 숫자로 찾기"].firstMatch.waitForExistence(timeout: 10))

        // iPad는 목록이 늘 옆에 있으므로 고른 화면을 그대로 둔다.
        let isPad = UIDevice.current.userInterfaceIdiom == .pad
        for (tab, item, page) in [("도서관", "지역별 도서관", "주소 /libraries"), ("내 정보", "공지사항", "주소 /notices")] {
            openTab(tab)
            if !row(item).waitForExistence(timeout: 5) || !row(item).isHittable { app.swipeUp() }
            row(item).tap()
            assertShows(page)
            openTab("홈")
            openTab(tab)
            assertShows(page)
            openTab(tab)
            XCTAssertTrue(row(item).waitForExistence(timeout: 10), tab)
            XCTAssertEqual(webText(page).exists, isPad, tab)
        }
    }

    /// 꺼진 앱을 알림으로 열면 이전 기록이 없다. 그래도 홈 탭을 다시 누르면 홈이 나와야 한다.
    func testHomeIsReachableAfterLaunchFromNotification() throws {
        let listener = try serve(port: 3199) { path in
            """
            <meta name=viewport content="width=device-width"><h1>주소 \(path.components(separatedBy: "?")[0])</h1><a href="/next">다음</a>
            """
        }
        defer { listener.cancel() }
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199", environment: ["NEARBOOK_LAUNCH_NOTIFICATION": "/me/wishlist?source=push"])
        let home = app.webViews.staticTexts["주소 /"], back = app.buttons["뒤로"].firstMatch
        assertShows("주소 /me/wishlist")
        XCTAssertFalse(back.exists)
        openTab("홈")
        XCTAssertTrue(home.waitForExistence(timeout: 10))

        // 뒤로 가면 알림으로 연 화면이고, 거기서도 홈으로 갈 수 있다.
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        assertShows("주소 /me/wishlist")
        XCTAssertTrue(back.waitForNonExistence(timeout: 5))
        openTab("홈")
        XCTAssertTrue(home.waitForExistence(timeout: 10))

        // 홈에서 더 들어간 뒤에도 알림 화면이 아니라 홈으로 돌아온다. 홈에서 또 눌러도 그대로다.
        app.webViews.links["다음"].firstMatch.tap()
        assertShows("주소 /next")
        openTab("홈")
        XCTAssertTrue(home.waitForExistence(timeout: 10))
        openTab("홈")
        Thread.sleep(forTimeInterval: 2)
        XCTAssertTrue(home.exists)
    }

    func testBackLeavesFailedPage() throws {
        let listener = try serve(port: 3199) { path in
            path == "/dead" ? nil : """
            <meta name=viewport content="width=device-width"><h1 id=t>처음 화면</h1>
            <button onclick="history.pushState({}, '', '/inner'); t.textContent = '안쪽 화면'">안으로</button><a href="/dead">끊긴 곳</a>
            """
        }
        defer { listener.cancel() }
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199")
        app.webViews.buttons["안으로"].tap()
        assertShows("안쪽 화면")
        app.webViews.links["끊긴 곳"].tap()
        XCTAssertTrue(app.buttons["다시 시도"].waitForExistence(timeout: 30))
        // 서버가 끊은 것이지 기기가 끊긴 것이 아니다.
        XCTAssertTrue(app.staticTexts["화면을 불러오지 못했어요"].exists)
        app.buttons["뒤로"].firstMatch.tap()
        XCTAssertTrue(app.buttons["다시 시도"].waitForNonExistence(timeout: 5))
        assertShows("안쪽 화면")
    }

    func testNearbyLibraryOpensDetailAndExternalSite() {
        openTab("도서관")
        let find = app.buttons["가까운 도서관 찾기"]
        if find.waitForExistence(timeout: 5) {
            find.tap()
            let allow = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons.element(boundBy: 1)
            if allow.waitForExistence(timeout: 5) { allow.tap() }
        }
        let library = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH '검증 도서관, '")).firstMatch
        XCTAssertTrue(library.waitForExistence(timeout: 30))
        library.tap()
        assertShows("평일 09:00~18:00")

        let site = app.webViews.links.containing(NSPredicate(format: "label CONTAINS '홈페이지' OR label CONTAINS '사이트'")).firstMatch
        XCTAssertTrue(site.waitForExistence(timeout: 10))
        site.tap()
        // 막 켠 시뮬레이터에서는 Safari 화면이 처음 뜨는 데 오래 걸린다.
        XCTAssertTrue(app.otherElements["SFSafariView"].firstMatch.waitForExistence(timeout: 45)
            || app.buttons["닫기"].exists || app.buttons["완료"].exists)
    }

    func testOfflineNoticeKeepsPage() {
        app.terminate()
        app = launch(environment: ["NEARBOOK_OFFLINE": "1"])
        assertShows("우리 동네 도서관")
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH '인터넷 연결이 끊겼어요'")).firstMatch.exists)
    }

    /// 웹의 단추 대신 약속(`docs/ios-app-api.md`)대로 다리를 부르는 시험 화면
    func testBridgeAnswersOwnPageOnly() throws {
        let listener = try serve(bridgePage, port: 3199)
        defer { listener.cancel() }
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199")

        func ask(_ name: String) -> String {
            let button = app.webViews.buttons[name]
            XCTAssertTrue(button.waitForExistence(timeout: 20), name)
            button.tap()
            let result = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "\(name)=")).firstMatch
            XCTAssertTrue(result.waitForExistence(timeout: 20), name)
            return result.label
        }
        XCTAssertTrue(ask("status").contains("permission"))
        XCTAssertEqual(ask("badnonce"), "badnonce=failed")
        XCTAssertEqual(ask("unknown"), "unknown=unavailable")
        XCTAssertEqual(ask("frame"), "frame=unavailable")
        // 설정 앱으로 넘어가므로 돌아와서 답을 본다.
        app.webViews.buttons["settings"].tap()
        XCTAssertTrue(XCUIApplication(bundleIdentifier: "com.apple.Preferences").wait(for: .runningForeground, timeout: 20))
        app.activate()
        XCTAssertTrue(app.webViews.staticTexts["settings={}"].waitForExistence(timeout: 20))
    }

    func testUnreachableServerRecoversOnRetry() throws {
        app.terminate()
        app = launch(base: "http://127.0.0.1:3199")
        let retry = app.buttons["다시 시도"].firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 30))
        let listener = try serve("<h1>다시 연결됨</h1>", port: 3199)
        defer { listener.cancel() }
        retry.tap()
        assertShows("다시 연결됨")
        XCTAssertFalse(retry.exists)
    }

    func testBottomOfPageClearsTabBar() {
        openTab("내 정보")
        let terms = row("이용약관")
        // 작은 화면에서는 목록 아래쪽이 아직 만들어지지 않았다.
        if !terms.waitForExistence(timeout: 2) || !terms.isHittable { app.swipeUp() }
        terms.tap()
        XCTAssertTrue(app.webViews.staticTexts.firstMatch.waitForExistence(timeout: 30))
        for _ in 0..<6 { app.webViews.firstMatch.swipeUp(velocity: .fast) }
        let last = app.webViews.staticTexts.allElementsBoundByIndex.last!
        let bar = app.tabBars.firstMatch
        // iPad는 탭 막대가 위에 있다.
        let limit = bar.exists && bar.frame.minY > app.frame.midY ? bar.frame.minY : app.frame.maxY
        XCTAssertLessThanOrEqual(last.frame.maxY, limit)
        XCTAssertGreaterThan(last.frame.maxY, app.frame.midY)
    }

    func testMyTabReachesAccountDeletionAndPrivacy() {
        openTab("내 정보")
        row("계정 삭제").tap()
        assertShows("직접 삭제하기")
        // 목록이 옆에 남는 iPad에서 다른 항목을 고르면 화면도 바뀌어야 한다.
        let privacy = row("개인정보처리방침")
        if UIDevice.current.userInterfaceIdiom == .pad {
            privacy.tap()
            assertShows("처리하는 개인정보 항목")
        }
    }
}
