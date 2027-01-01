import AVFoundation
import Foundation
import Testing
import UIKit
@testable import NearBook

struct AppModelTests {
    private let app = URL(string: "nmap://route/public?dlat=1")!
    private let web = URL(string: "https://map.naver.com/p/directions/1")!

    /// 웹뷰를 탭마다 하나씩 함께 쓰므로 창이 둘이면 한쪽이 빈다.
    @Test func hasOneWindow() {
        #expect(!UIApplication.shared.supportsMultipleScenes)
    }

    @Test func webMapWaitsForAnswerAndOpensOnlyOnFailure() {
        for opened in [true, false] {
            let handoff = MapHandoff()
            let attempt = handoff.begin(app)
            #expect(handoff.takes(web))
            #expect(handoff.finish(attempt, opened: opened) == (opened ? nil : web))
            #expect(!handoff.takes(web))
        }
    }

    @Test func webMapAfterAnswer() {
        let handoff = MapHandoff()
        var attempt = handoff.begin(app)
        #expect(handoff.finish(attempt, opened: true) == nil)
        #expect(handoff.takes(web))
        #expect(!handoff.takes(web))

        attempt = handoff.begin(app)
        #expect(handoff.finish(attempt, opened: false) == nil)
        #expect(!handoff.takes(web))
    }

    /// 지도 앱을 묻는 중에 알림으로 다른 화면을 열었다.
    @Test func notificationDropsWaitingWebMap() {
        for webMapCameFirst in [true, false] {
            let model = AppModel()
            let attempt = model.mapHandoff.begin(app)
            if webMapCameFirst { #expect(model.mapHandoff.takes(web)) }
            model.push.onOpen(URL(string: "about:blank")!)
            #expect(model.mapHandoff.finish(attempt, opened: false) == nil)
            // 뒤늦게 온 웹 지도도 알림 화면을 덮지 않는다.
            if !webMapCameFirst { #expect(model.mapHandoff.takes(web)) }
            #expect(!model.mapHandoff.takes(web))
        }
    }

    @Test func onlyTappingSelectedTabAgainReturnsToStart() {
        let model = AppModel()
        model.select(.my)
        #expect(model.tab == .my && model.reselections.isEmpty)
        model.select(.my)
        #expect(model.tab == .my && model.reselections == [.my: 1])
        model.select(.scan)
        #expect(model.tab == .scan && model.reselections == [.my: 1])
    }

    @Test func otherAppsAndPagesAreNotHeld() {
        let handoff = MapHandoff()
        #expect(handoff.begin(URL(string: "tel:021234567")!) == nil)
        #expect(!handoff.takes(web))
        _ = handoff.begin(app)
        #expect(!handoff.takes(URL(string: "https://example.com/")!))
    }

    @Test func notificationClosesWhatCoversIt() {
        let model = AppModel()
        model.tab = .scan
        model.isEnteringISBN = true
        model.externalPage = ExternalPage(url: web)
        model.push.onOpen(URL(string: "about:blank")!)
        #expect(!model.isEnteringISBN && model.externalPage == nil && model.tab == .home)
    }

    @Test func splitViewExplainsStoppedCamera() {
        let split = AVCaptureSession.InterruptionReason.videoDeviceNotAvailableWithMultipleForegroundApps.rawValue
        #expect(ScannerScreen.interruptionText([AVCaptureSessionInterruptionReasonKey: split])?.contains("전체 화면") == true)
        let background = AVCaptureSession.InterruptionReason.videoDeviceNotAvailableInBackground.rawValue
        #expect(ScannerScreen.interruptionText([AVCaptureSessionInterruptionReasonKey: background]) == nil)
    }

    @Test func nearbyListGetsOld() {
        let now = Date.now
        #expect(!NearbyLibraries.isStale(nil, now: now))
        #expect(!NearbyLibraries.isStale(now.addingTimeInterval(-60), now: now))
        #expect(NearbyLibraries.isStale(now.addingTimeInterval(-600), now: now))
    }

    @Test func webTextFollowsSystemSizeWithinLimit() {
        #expect(WebPageScript.textPercent(.small) == 100)
        #expect(WebPageScript.textPercent(.large) == 100)
        #expect((101..<130).contains(WebPageScript.textPercent(.extraLarge)))
        #expect(WebPageScript.textPercent(.accessibilityExtraExtraExtraLarge) == 130)
    }
}
