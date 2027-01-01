import UIKit
import XCTest

/// 로컬 시험 서버(`apps/web/e2e`)로 도는 흐름 시험. 실행 방법은 README에 있다.
@MainActor
final class NearBookUITests: XCTestCase {
    private let isbn = "9791161571195"
    private var app: XCUIApplication!

    override func setUp() async throws {
        continueAfterFailure = false
        app = launch()
    }

    private func launch(base: String = "http://127.0.0.1:3100") -> XCUIApplication {
        let app = XCUIApplication()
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
        XCTAssertTrue(app.buttons["ISBN 숫자로 찾기"].firstMatch.waitForExistence(timeout: 10))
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
        app = XCUIApplication()
        app.launchEnvironment = ["NEARBOOK_BASE_URL": "http://127.0.0.1:3100", "NEARBOOK_OFFLINE": "1"]
        app.launch()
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
        let terms = app.staticTexts["이용약관"].firstMatch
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
        app.staticTexts["계정 삭제"].firstMatch.tap()
        assertShows("직접 삭제하기")
        // 목록이 옆에 남는 iPad에서 다른 항목을 고르면 화면도 바뀌어야 한다.
        let privacy = app.staticTexts["개인정보처리방침"].firstMatch
        if UIDevice.current.userInterfaceIdiom == .pad {
            privacy.tap()
            assertShows("처리하는 개인정보 항목")
        }
    }
}
