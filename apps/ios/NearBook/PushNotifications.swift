import UIKit
import UserNotifications

/// 찜한 책 알림의 권한, 기기 토큰, 눌렀을 때 열 화면. 켜고 끄는 것과 서버 등록은 웹이 한다.
final class PushNotifications: NSObject {
    /// 알림을 눌렀을 때 열 주소
    var onOpen: (URL) -> Void = { _ in }

    private var tokenWaiters: [UUID: CheckedContinuation<String?, Never>] = [:]

    /// 권한 창을 띄우지 않는다.
    func status() async -> [String: String] {
        let permission = await Self.permission()
        guard permission == "granted" else { return ["permission": permission] }
        var answer = ["permission": permission, "environment": Self.environment]
        answer["token"] = await deviceToken()
        return answer
    }

    /// 사용자가 웹에서 알림을 켰을 때만 부른다.
    func enable() async throws -> [String: String] {
        if await Self.permission() == "undetermined" {
            _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
        }
        return await status()
    }

    /// 성공과 실패를 모두 여기로 받는다. 실패하면 `nil`이다.
    func received(token: Data?) {
        let value = token?.map { String(format: "%02x", $0) }.joined()
        let waiters = tokenWaiters.values
        tokenWaiters = [:]
        waiters.forEach { $0.resume(returning: value) }
    }

    /// 탭마다 웹뷰가 있어 여러 화면이 한꺼번에 물을 수 있다.
    private func deviceToken() async -> String? {
        let id = UUID()
        let timeout = Task {
            try await Task.sleep(for: .seconds(10))
            tokenWaiters.removeValue(forKey: id)?.resume(returning: nil)
        }
        defer { timeout.cancel() }
        return await withCheckedContinuation {
            tokenWaiters[id] = $0
            UIApplication.shared.registerForRemoteNotifications()
        }
    }

    private static func permission() async -> String {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .authorized, .provisional, .ephemeral: "granted"
        case .denied: "denied"
        default: "undetermined"
        }
    }

    /// 서명 프로필이 정한다. App Store 설치본과 시뮬레이터에는 프로필 파일이 없어 빌드 설정을 따른다.
    private static let environment: String = {
        let profile = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision").flatMap { try? Data(contentsOf: $0) }
        let value = profile.flatMap(apsEnvironment) ?? Bundle.main.infoDictionary?["NearBookAPSEnvironment"] as? String
        return value == "development" ? "sandbox" : "production"
    }()

    /// 프로필은 서명된 묶음 안에 plist가 글자 그대로 들어 있는 파일이다.
    nonisolated static func apsEnvironment(profile: Data) -> String? {
        guard let start = profile.range(of: Data("<?xml".utf8)),
              let end = profile.range(of: Data("</plist>".utf8), in: start.lowerBound..<profile.endIndex),
              let plist = try? PropertyListSerialization.propertyList(
                  from: profile[start.lowerBound..<end.upperBound], format: nil) as? [String: Any]
        else { return nil }
        return (plist["Entitlements"] as? [String: Any])?["aps-environment"] as? String
    }

    /// 우리 웹 안의 주소만 연다. 아니면 홈을 연다.
    nonisolated static func destination(_ path: String?, base: URL) -> URL {
        let home = URL(string: "/", relativeTo: base)!.absoluteURL
        guard let path, path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
              let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host() == base.host(), url.port == base.port
        else { return home }
        return url
    }

    private func open(_ path: String?) {
        onOpen(Self.destination(path, base: AppConfig.baseURL))
    }
}

extension PushNotifications: UNUserNotificationCenterDelegate {
    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification
    ) async -> UNNotificationPresentationOptions {
        [.list, .banner]
    }

    nonisolated func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse
    ) async {
        await open(response.notification.request.content.userInfo["path"] as? String)
    }
}
