import UIKit
import XCTest

/// 화면 모음용 사진. `TEST_RUNNER_NEARBOOK_GALLERY=1`일 때만 돈다.
@MainActor
final class GalleryTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() async throws {
        let environment = ProcessInfo.processInfo.environment
        try XCTSkipUnless(environment["NEARBOOK_GALLERY"] == "1", "화면 모음을 찍을 때만 실행")
        continueAfterFailure = true
        app = XCUIApplication()
        if let base = environment["NEARBOOK_BASE_URL"] { app.launchEnvironment["NEARBOOK_BASE_URL"] = base }
    }

    private func shoot(_ name: String, settle: TimeInterval = 3) {
        Thread.sleep(forTimeInterval: settle)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func openTab(_ name: String) {
        let phone = app.tabBars.buttons[name]
        (phone.waitForExistence(timeout: 10) ? phone : app.buttons[name].firstMatch).tap()
    }

    private func answerAlert(_ index: Int) {
        let button = XCUIApplication(bundleIdentifier: "com.apple.springboard").alerts.buttons.element(boundBy: index)
        if button.waitForExistence(timeout: 5) { button.tap() }
    }

    func testGallery() {
        app.launch()
        shoot("01-home", settle: 8)
        openTab("검색")
        shoot("02-search", settle: 6)

        openTab("내 정보")
        shoot("07-my", settle: 2)

        openTab("스캔")
        shoot("08-scan-before", settle: 2)
        app.buttons["계속"].firstMatch.tap()
        shoot("09-camera-alert", settle: 2)
        answerAlert(0)
        shoot("10-scan-denied", settle: 2)
        app.buttons["ISBN 숫자로 찾기"].firstMatch.tap()
        let field = app.textFields["ISBN"]
        _ = field.waitForExistence(timeout: 5)
        shoot("11-isbn", settle: 1)
        field.tap()
        field.typeText("9791161571188\n")
        shoot("12-book", settle: 10)
    }

    func testLibraries() {
        app.launch()
        openTab("도서관")
        shoot("03-libraries-before", settle: 2)
        let find = app.buttons["가까운 도서관 찾기"]
        if find.exists {
            find.tap()
            shoot("04-location-alert")
            answerAlert(1)
        }
        shoot("05-libraries-nearby", settle: 8)
        let library = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '도서관, ' AND (label ENDSWITH 'm')")).firstMatch
        if library.waitForExistence(timeout: 5) {
            library.tap()
            shoot("06-library", settle: 8)
        }
    }

    func testLandscapeAndSidebar() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "iPad만")
        XCUIDevice.shared.orientation = .landscapeLeft
        defer { XCUIDevice.shared.orientation = .portrait }
        app.launch()
        // 가로에서는 사이드바가 처음부터 열려 있다.
        shoot("16-landscape-sidebar", settle: 8)
        app.cells.containing(NSPredicate(format: "label == '도서관'")).firstMatch.tap()
        let find = app.buttons["가까운 도서관 찾기"]
        if find.waitForExistence(timeout: 3) {
            find.tap()
            answerAlert(1)
        }
        shoot("17-landscape-libraries", settle: 8)
    }

    /// 카카오 화면이 웹뷰 안에서 열리는지만 본다. 로그인하지 않는다.
    func testLoginPage() {
        app.launch()
        openTab("내 정보")
        app.staticTexts["로그인 · 내 책장"].firstMatch.tap()
        let button = app.webViews.buttons.containing(NSPredicate(format: "label CONTAINS '카카오로 시작하기'")).firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 30))
        shoot("14-login", settle: 5)
        button.tap()
        XCTAssertTrue(app.webViews.secureTextFields.firstMatch.waitForExistence(timeout: 30))
        shoot("15-kakao")
    }

    /// iOS가 띄우는 창만 본다. 단추는 웹이 그린다. 앱을 새로 깐 상태에서 시작한다.
    func testSystemPrompts() throws {
        let listener = try serve(bridgePage, port: 3199)
        defer { listener.cancel() }
        app.launchEnvironment["NEARBOOK_BASE_URL"] = "http://127.0.0.1:3199"
        app.launch()
        let enable = app.webViews.buttons["enable"]
        XCTAssertTrue(enable.waitForExistence(timeout: 20))
        enable.tap()
        shoot("18-push-permission", settle: 2)
        answerAlert(1)
        let result = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'enable='")).firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 20))
        print("RESULT", result.label)
        XCTAssertTrue(result.label.contains("granted"))
        app.webViews.buttons["apple"].tap()
        shoot("19-apple-sign-in", settle: 5)
        // 시뮬레이터에 Apple 계정이 없으면 여기까지다. 닫은 것이 웹에 실패로 전해져야 한다.
        answerAlert(0)
        let apple = app.webViews.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'apple='")).firstMatch
        XCTAssertTrue(apple.waitForExistence(timeout: 20))
        print("RESULT", apple.label)
        XCTAssertTrue(["apple=canceled", "apple=failed"].contains(apple.label))
    }

    /// README의 `simctl push`를 밖에서 되풀이해 보내는 동안 돌린다. `testSystemPrompts`로 알림을 먼저 허용한다.
    func testNotificationTap() throws {
        let listener = try serve(bridgePage, port: 3199)
        defer { listener.cancel() }
        let banner = XCUIApplication(bundleIdentifier: "com.apple.springboard")
            .descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '찜한 책을 빌릴 수 있어요'")).firstMatch
        app.launchEnvironment["NEARBOOK_BASE_URL"] = "http://127.0.0.1:3199"
        app.launch()
        XCTAssertTrue(app.webViews.buttons["status"].waitForExistence(timeout: 20))
        // 앱을 보고 있을 때
        XCTAssertTrue(banner.waitForExistence(timeout: 30))
        shoot("20-push-banner", settle: 0)
        banner.tap()
        XCTAssertTrue(app.webViews.staticTexts["path=/me/wishlist?source=push"].waitForExistence(timeout: 20))
        // 앱이 꺼져 있을 때. 환경변수 없이 켜지므로 운영 웹의 로그인 화면이 열린다.
        app.terminate()
        XCTAssertTrue(banner.waitForExistence(timeout: 30))
        banner.tap()
        XCTAssertTrue(app.wait(for: .runningForeground, timeout: 20))
        XCTAssertTrue(app.webViews.staticTexts["로그인"].firstMatch.waitForExistence(timeout: 30))
        shoot("21-push-cold-start")
    }

    func testOffline() {
        app.launchEnvironment["NEARBOOK_BASE_URL"] = "http://127.0.0.1:3199"
        app.launchEnvironment["NEARBOOK_OFFLINE"] = "1"
        app.launch()
        shoot("13-offline")
    }
}
