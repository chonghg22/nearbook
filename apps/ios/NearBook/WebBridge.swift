import AuthenticationServices
import UIKit
import WebKit

/// 웹이 부르는 앱 기능. 약속은 `docs/ios-app-api.md` 2절에 있고, 이름과 형식은 이 파일에만 둔다.
/// Apple 단추와 알림 스위치, 서버 호출은 웹이 맡고 앱은 Apple 창과 기기 토큰만 건넨다.
final class WebBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "nearbook"

    /// 웹이 아는 실패 코드는 이 셋뿐이다.
    enum Failure: String, Error {
        case canceled, unavailable, failed
    }

    private let push: PushNotifications
    private var appleSignIn: AppleSignIn?

    init(push: PushNotifications) {
        self.push = push
    }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        let origin = message.frameInfo.securityOrigin
        // 카카오 로그인 화면도 같은 웹뷰에서 열린다. 우리 웹에만 답한다.
        guard message.frameInfo.isMainFrame,
              Self.isTrusted(scheme: origin.protocol, host: origin.host, port: origin.port, base: AppConfig.baseURL)
        else { return (nil, Failure.unavailable.rawValue) }
        do {
            return (try await answer(message), nil)
        } catch {
            return (nil, (error as? Failure ?? .failed).rawValue)
        }
    }

    private func answer(_ message: WKScriptMessage) async throws -> [String: String] {
        let request = message.body as? [String: Any]
        switch request?["type"] as? String {
        case "apple-sign-in":
            guard let nonce = request?["nonce"] as? String, Self.isNonce(nonce) else { throw Failure.failed }
            return try await signInWithApple(nonce: nonce, window: message.webView?.window)
        case "push-status":
            return await push.status()
        case "push-enable":
            return try await push.enable()
        case "open-settings":
            await UIApplication.shared.open(URL(string: UIApplication.openNotificationSettingsURLString)!)
            return [:]
        default:
            throw Failure.unavailable
        }
    }

    private func signInWithApple(nonce: String, window: UIWindow?) async throws -> [String: String] {
        #if DEBUG
        // 시뮬레이터에는 Apple 계정이 없다. 웹의 가짜 API(`apps/web/e2e/server.mjs`)만 받아 주는 값이다.
        if ProcessInfo.processInfo.environment["NEARBOOK_FAKE_APPLE"] == "1" {
            return ["identityToken": "e2e-identity-token", "authorizationCode": "e2e-code", "fullName": "홍길동"]
        }
        #endif
        guard appleSignIn == nil, let window else { throw Failure.failed }
        let attempt = AppleSignIn(window: window)
        appleSignIn = attempt
        defer { appleSignIn = nil }
        return try await attempt.run(nonce: nonce)
    }

    /// WebKit은 기본 포트를 0으로 준다.
    static func isTrusted(scheme: String, host: String, port: Int, base: URL) -> Bool {
        scheme == base.scheme && host == base.host() && port == base.port ?? 0
    }

    static func isNonce(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
}

/// Apple 로그인 창 한 번. 받은 값은 웹에 건네기만 하고 저장하거나 기록하지 않는다.
private final class AppleSignIn: NSObject {
    private let window: UIWindow
    private var continuation: CheckedContinuation<[String: String], any Error>?

    init(window: UIWindow) {
        self.window = window
    }

    func run(nonce: String) async throws -> [String: String] {
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = [.fullName]
        // 서버가 이미 SHA-256으로 만든 값이라 그대로 넣는다.
        request.nonce = nonce
        let controller = ASAuthorizationController(authorizationRequests: [request])
        controller.delegate = self
        controller.presentationContextProvider = self
        return try await withCheckedThrowingContinuation {
            continuation = $0
            controller.performRequests()
        }
    }

    private func finish(_ result: Result<[String: String], any Error>) {
        continuation?.resume(with: result)
        continuation = nil
    }
}

extension AppleSignIn: ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
    func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor { window }

    func authorizationController(
        controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization
    ) {
        guard let apple = authorization.credential as? ASAuthorizationAppleIDCredential,
              let token = apple.identityToken.flatMap({ String(data: $0, encoding: .utf8) }),
              let code = apple.authorizationCode.flatMap({ String(data: $0, encoding: .utf8) })
        else { return finish(.failure(WebBridge.Failure.failed)) }
        var answer = ["identityToken": token, "authorizationCode": code]
        if let name = apple.fullName.map({ PersonNameComponentsFormatter().string(from: $0) }), !name.isEmpty {
            answer["fullName"] = name
        }
        finish(.success(answer))
    }

    func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: any Error) {
        let canceled = (error as? ASAuthorizationError)?.code == .canceled
        finish(.failure(canceled ? WebBridge.Failure.canceled : .failed))
    }
}
