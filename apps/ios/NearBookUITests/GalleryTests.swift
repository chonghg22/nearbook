import UIKit
import XCTest

/// 화면 모음용 사진. `TEST_RUNNER_NEARBOOK_GALLERY=1`일 때만 돈다.
/// 밝은 모드와 어두운 모드는 `xcrun simctl ui <기기 ID> appearance dark`로 바꿔 두 번 돌린다.
@MainActor
final class GalleryTests: XCTestCase {
    private var app: XCUIApplication!
    private var appearance = ""

    override func setUp() async throws {
        let environment = ProcessInfo.processInfo.environment
        try XCTSkipUnless(environment["NEARBOOK_GALLERY"] == "1", "화면 모음을 찍을 때만 실행")
        continueAfterFailure = true
        appearance = environment["NEARBOOK_APPEARANCE"] ?? "light"
        app = XCUIApplication()
        if let base = environment["NEARBOOK_BASE_URL"] { app.launchEnvironment["NEARBOOK_BASE_URL"] = base }
    }

    private func shoot(_ name: String, settle: TimeInterval = 3) {
        Thread.sleep(forTimeInterval: settle)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "\(name)-\(appearance)"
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
    func testKakaoLoginPage() {
        app.launch()
        openTab("내 정보")
        app.staticTexts["로그인 · 내 책장"].firstMatch.tap()
        let button = app.webViews.buttons.containing(NSPredicate(format: "label CONTAINS '카카오로 시작하기'")).firstMatch
        XCTAssertTrue(button.waitForExistence(timeout: 30))
        shoot("14-login", settle: 1)
        button.tap()
        XCTAssertTrue(app.webViews.secureTextFields.firstMatch.waitForExistence(timeout: 30))
        shoot("15-kakao")
    }

    func testOffline() {
        app.launchEnvironment["NEARBOOK_BASE_URL"] = "http://127.0.0.1:3199"
        app.launchEnvironment["NEARBOOK_OFFLINE"] = "1"
        app.launch()
        shoot("13-offline")
    }
}
