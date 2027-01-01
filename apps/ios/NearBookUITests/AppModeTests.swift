import UIKit
import XCTest

/// 웹의 앱 모드, Apple 단추, 앱 알림 화면과 앱을 이어서 본다.
/// 그 화면이 들어 있는 웹과 `apps/web/e2e/server.mjs`가 떠 있고 `TEST_RUNNER_NEARBOOK_APP_MODE=1`일 때만 돈다.
/// 시작 전에 앱을 지우고, 이름 순서대로 모두 돌린다.
@MainActor
final class AppModeTests: XCTestCase {
    private var app: XCUIApplication!
    private let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

    override func setUp() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["NEARBOOK_APP_MODE"] == "1", "앱 모드가 있는 웹이 필요하다")
        continueAfterFailure = false
    }

    // MARK: 시험

    func test1HomeHasNoSiteFrame() async throws {
        try await reset()
        launch()
        XCTAssertTrue(text("우리 동네 도서관").waitForExistence(timeout: 30))
        shoot("home", settle: 3)
        XCTAssertFalse(app.webViews.buttons["메뉴 열기"].exists)
        XCTAssertFalse(text("이용약관").exists)
        let events = try await state()["events"] as? [Any]
        XCTAssertEqual(events?.count, 0, "앱에서 이용 통계가 나갔다")
    }

    func test2LoginButtonsAreEqualAndFailureIsShown() async throws {
        try await reset()
        launch()
        open("로그인 · 내 책장")
        let kakao = button("카카오로 시작하기"), apple = button("Apple로 로그인")
        XCTAssertTrue(apple.waitForExistence(timeout: 30))
        shoot("login", settle: 2)
        print("FRAMES kakao", kakao.frame, "apple", apple.frame)
        XCTAssertEqual(apple.frame.width, kakao.frame.width, accuracy: 1)
        XCTAssertEqual(apple.frame.height, kakao.frame.height, accuracy: 1)
        apple.tap()
        // 이 기기에 Apple 계정이 없으면 iOS 안내가 뜬다.
        let close = springboard.alerts.buttons.firstMatch
        if close.waitForExistence(timeout: 10) { close.tap() }
        XCTAssertTrue(text("Apple 로그인이 완료되지 않았습니다").waitForExistence(timeout: 20))
        shoot("login-failed")
        XCTAssertTrue(apple.isEnabled)
    }

    func test3AppleLoginThenDenyAlerts() async throws {
        try await reset()
        launch(fakeApple: true)
        signIn()
        XCTAssertTrue(button("로그아웃").exists)
        shoot("me")

        launch()
        open("알림 설정")
        XCTAssertTrue(button("앱 알림 켜기").waitForExistence(timeout: 30))
        shoot("alert-off", settle: 2)
        button("앱 알림 켜기").tap()
        XCTAssertTrue(springboard.alerts.firstMatch.waitForExistence(timeout: 10))
        shoot("alert-permission")
        springboard.alerts.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(text("설정에서 알림이 꺼져 있습니다").waitForExistence(timeout: 20))
        shoot("alert-denied")
        let registered = try await state()["device"]
        XCTAssertTrue(registered == nil || registered is NSNull)

        // 허용하고 돌아오면 안내가 사라진다. 이 계정은 아직 켜지 않았으므로 꺼진 채로 있다.
        switchAlertsInSettings()
        XCTAssertTrue(text("설정에서 알림이 꺼져 있습니다").waitForNonExistence(timeout: 20))
        XCTAssertTrue(button("앱 알림 켜기").exists)
        shoot("alert-after-settings")
    }

    func test4AlertsOnOffAndLogOut() async throws {
        launch()
        open("알림 설정")
        XCTAssertTrue(button("앱 알림 켜기").waitForExistence(timeout: 30))
        button("앱 알림 켜기").tap()
        XCTAssertTrue(text("앱 알림을 켰습니다").waitForExistence(timeout: 30))
        shoot("alert-on")
        let device = try await state()["device"] as? [String: Any]
        XCTAssertEqual(device?["environment"] as? String, "sandbox")
        XCTAssertNotNil((device?["token"] as? String)?.range(of: "^[0-9a-f]{64,}$", options: .regularExpression))

        button("앱 알림 끄기").tap()
        XCTAssertTrue(text("앱 알림을 껐습니다").waitForExistence(timeout: 20))
        let off = try await state()["device"]
        XCTAssertTrue(off is NSNull)
        button("앱 알림 켜기").tap()
        XCTAssertTrue(text("앱 알림을 켰습니다").waitForExistence(timeout: 30))

        // 설정 앱에서 끄고 돌아오면 서버에서도 지워지고, 다시 켜고 돌아오면 저절로 이어진다.
        switchAlertsInSettings()
        XCTAssertTrue(text("설정에서 알림이 꺼져 있습니다").waitForExistence(timeout: 20))
        try await waitForDevice(false)
        shoot("alert-off-in-settings")
        switchAlertsInSettings()
        XCTAssertTrue(button("앱 알림 끄기").waitForExistence(timeout: 20))
        XCTAssertFalse(text("설정에서 알림이 꺼져 있습니다").exists)
        try await waitForDevice(true)
        shoot("alert-on-in-settings")

        // 다시 열면 웹이 지금 토큰으로 다시 등록한다.
        let before = try await state()["deviceWrites"] as? Int ?? 0
        launch()
        try await Task.sleep(for: .seconds(8))
        let after = try await state()["deviceWrites"] as? Int ?? 0
        print("REREGISTER", before, after)
        XCTAssertGreaterThan(after, before)

        open("로그인 · 내 책장")
        XCTAssertTrue(button("로그아웃").waitForExistence(timeout: 30))
        button("로그아웃").tap()
        XCTAssertTrue(text("우리 동네 도서관").waitForExistence(timeout: 30))
        shoot("after-logout")
        launch()
        open("알림 설정")
        XCTAssertTrue(button("카카오로 시작하기").waitForExistence(timeout: 30))

        // 로그인하면 열려던 화면으로 돌아온다.
        launch(fakeApple: true)
        open("위시리스트")
        XCTAssertTrue(button("Apple로 로그인").waitForExistence(timeout: 30))
        button("Apple로 로그인").tap()
        XCTAssertTrue(text("내 위시리스트").waitForExistence(timeout: 30))
    }

    func test5CoverageTextsAndAccountDeletion() async throws {
        let texts = [
            "full": "빌릴 수 있게 되면 알려 드려요", "limited": "차례로 확인해요",
            "shared": "일부만 확인해", "no-library": "내 도서관을 먼저 등록해 주세요",
        ]
        try await reset()
        launch(fakeApple: true)
        signIn()
        for (coverage, expected) in texts.sorted(by: { $0.key < $1.key }) {
            try await reset(coverage: coverage)
            launch()
            open("알림 설정")
            XCTAssertTrue(text(expected).waitForExistence(timeout: 30), coverage)
            shoot("coverage-\(coverage)")
        }
        launch()
        open("계정 삭제")
        XCTAssertTrue(text("직접 삭제하기").waitForExistence(timeout: 30))
        shoot("account-deletion")
        launch()
        open("로그인 · 내 책장")
        let delete = app.webViews.links["계정 삭제"].firstMatch
        XCTAssertTrue(delete.waitForExistence(timeout: 30))
        delete.tap()
        shoot("delete-account", settle: 4)
        let events = try await state()["events"] as? [Any]
        XCTAssertEqual(events?.count, 0, "앱에서 이용 통계가 나갔다")
    }

    func test6SwitchingAccountStopsAlertsOfFormerOne() async throws {
        try await reset()
        launch(fakeApple: true)
        signIn()
        open("알림 설정")
        if button("앱 알림 켜기").waitForExistence(timeout: 10) { button("앱 알림 켜기").tap() }
        try await waitForDevice(true)

        // 로그아웃하지 않고 다른 계정으로 로그인한다.
        launch(start: "/login/review?next=/me/notifications")
        let name = app.webViews.textFields.firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 30))
        name.tap()
        name.typeText("e2e-reviewer")
        let password = app.webViews.secureTextFields.firstMatch
        password.tap()
        password.typeText("e2e-only-password\n")
        XCTAssertTrue(button("앱 알림 켜기").waitForExistence(timeout: 30))
        try await waitForDevice(false)
        let ended = try await state()["endedSessions"] as? [Any]
        XCTAssertEqual(ended?.count, 1)
        shoot("switched-account")
    }

    // MARK: 도우미

    private func launch(fakeApple: Bool = false, start: String? = nil) {
        app = XCUIApplication()
        app.launchEnvironment["NEARBOOK_BASE_URL"] = localWeb
        app.launchEnvironment["NEARBOOK_START_PATH"] = start
        if fakeApple { app.launchEnvironment["NEARBOOK_FAKE_APPLE"] = "1" }
        app.launch()
    }

    /// 설정 앱에서 우리 앱의 알림을 반대로 바꾸고 돌아온다.
    private func switchAlertsInSettings() {
        let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
        let allow = settings.switches["알림 허용"].firstMatch
        if button("설정 열기").exists {
            // iPhone에서는 탭 막대에 가려 있을 수 있다.
            if UIDevice.current.userInterfaceIdiom == .phone { app.webViews.firstMatch.swipeUp() }
            button("설정 열기").tap()
        } else {
            settings.activate()
        }
        XCTAssertTrue(settings.wait(for: .runningForeground, timeout: 20))
        // 시뮬레이터는 설정 첫 화면만 여는 때가 있어 직접 찾아간다.
        if !allow.waitForExistence(timeout: 5) {
            for name in ["앱", "우리동네책", "알림"] {
                let row = settings.buttons.matching(NSPredicate(format: "label == %@ OR label BEGINSWITH %@", name, name + ",")).firstMatch
                for _ in 0..<5 where !(row.waitForExistence(timeout: 2) && row.isHittable) { settings.collectionViews.firstMatch.swipeUp() }
                row.tap()
            }
        }
        XCTAssertTrue(allow.waitForExistence(timeout: 10))
        (allow.switches.firstMatch.exists ? allow.switches.firstMatch : allow).tap()
        app.activate()
    }

    private func waitForDevice(_ registered: Bool, line: UInt = #line) async throws {
        for _ in 0..<20 {
            if try await state()["device"] is [String: Any] == registered { return }
            try await Task.sleep(for: .seconds(1))
        }
        XCTFail("기기 등록이 \(registered ? "생기지" : "지워지지") 않았다", line: line)
    }

    /// 앞 시험에서 로그인한 채로 끝났으면 그대로 쓴다.
    private func signIn() {
        open("로그인 · 내 책장")
        let apple = button("Apple로 로그인")
        if apple.waitForExistence(timeout: 10) { apple.tap() }
        XCTAssertTrue(text("홍길동").waitForExistence(timeout: 30))
    }

    private func open(_ item: String) {
        let phone = app.tabBars.buttons["내 정보"]
        (phone.waitForExistence(timeout: 10) ? phone : app.buttons["내 정보"].firstMatch).tap()
        let row = app.buttons[item].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 10), item)
        row.tap()
        if item == "알림 설정" {
            // 앱 알림은 메일 알림 아래에 있어 iPhone에서는 내려야 보인다.
            _ = text("앱 알림 받기").waitForExistence(timeout: 15)
            if UIDevice.current.userInterfaceIdiom == .phone { app.webViews.firstMatch.swipeUp() }
        }
    }

    private func text(_ value: String) -> XCUIElement {
        app.webViews.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", value)).firstMatch
    }

    private func button(_ value: String) -> XCUIElement {
        // 눌린 상태가 있는 단추(aria-pressed)는 종류가 버튼이 아니다.
        let types = [XCUIElement.ElementType.button, .toggle, .switch].map(\.rawValue)
        return app.webViews.descendants(matching: .any)
            .matching(NSPredicate(format: "label CONTAINS %@ AND elementType IN %@", value, types)).firstMatch
    }

    private func shoot(_ name: String, settle: TimeInterval = 1) {
        Thread.sleep(forTimeInterval: settle)
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = "app-\(name)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func reset(coverage: String = "full") async throws {
        var request = URLRequest(url: URL(string: localAPI + "/__reset")!)
        request.httpMethod = "POST"
        request.httpBody = try JSONSerialization.data(
            withJSONObject: ["appleLogin": true, "reviewLogin": true, "iosPush": true, "coverage": coverage])
        _ = try await URLSession.shared.data(for: request)
    }

    private func state() async throws -> [String: Any] {
        let (data, _) = try await URLSession.shared.data(from: URL(string: localAPI + "/__state")!)
        return try JSONSerialization.jsonObject(with: data) as? [String: Any] ?? [:]
    }
}
