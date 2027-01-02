import SwiftUI
import UserNotifications

@main
struct NearBookApp: App {
    @UIApplicationDelegateAdaptor private var delegate: AppDelegate

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(delegate.model)
                .environment(delegate.model.network)
        }
    }
}

final class AppDelegate: NSObject, UIApplicationDelegate {
    let model = AppModel()

    func application(
        _ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        // 꺼진 앱을 알림으로 열 때도 받으려면 실행이 끝나기 전에 정해야 한다.
        UNUserNotificationCenter.current().delegate = model.push
        #if DEBUG
        // 꺼진 앱을 알림으로 연 것처럼 시작한다. 진짜 알림으로 켜지면 시험이 환경변수를 줄 수 없다.
        if let path = ProcessInfo.processInfo.environment["NEARBOOK_LAUNCH_NOTIFICATION"] {
            model.push.onOpen(PushNotifications.destination(path, base: AppConfig.baseURL))
        }
        #endif
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        model.push.received(token: token)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        model.push.received(token: nil)
    }
}
