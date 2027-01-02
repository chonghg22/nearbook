import AVFoundation
import Combine
import SwiftUI

struct ScannerScreen: View {
    private struct Book: Hashable { let isbn: String }

    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @State private var path: [Book] = []
    @State private var permission = AVCaptureDevice.authorizationStatus(for: .video)
    @State private var interruption: String?

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $path) {
            content
                .navigationTitle("바코드 스캔")
                .navigationBarTitleDisplayMode(.inline)
                .navigationDestination(for: Book.self) { BookPage(isbn: $0.isbn) }
        }
        .onChange(of: model.reselections[.scan]) { path = [] }
        .sheet(isPresented: $model.isEnteringISBN) {
            ISBNEntryView { open($0) }
        }
        .onChange(of: scenePhase) {
            permission = AVCaptureDevice.authorizationStatus(for: .video)
        }
    }

    @ViewBuilder private var content: some View {
        switch permission {
        case .authorized where AVCaptureDevice.default(for: .video) != nil:
            camera
        case .authorized:
            message("이 기기에서는 카메라를 쓸 수 없어요", icon: "video.slash",
                    detail: "책 뒷면 바코드 아래에 있는 ISBN 숫자로 찾을 수 있어요.")
        case .notDetermined:
            message("책 뒷면 바코드로 찾기", icon: "barcode.viewfinder",
                    detail: "바코드를 비추면 가까운 도서관에 그 책이 있는지 바로 확인해요. 다음 화면에서 카메라 사용을 물어봐요. 영상은 저장하거나 보내지 않아요.",
                    action: "계속", offersEntry: false) {
                Task {
                    _ = await AVCaptureDevice.requestAccess(for: .video)
                    permission = AVCaptureDevice.authorizationStatus(for: .video)
                }
            }
        default:
            message("카메라를 쓸 수 없게 되어 있어요", icon: "camera.badge.ellipsis",
                    detail: "설정에서 카메라를 켜면 바코드를 읽을 수 있어요. 켜지 않아도 ISBN 숫자로 찾을 수 있어요.",
                    action: "설정 열기") {
                openURL(URL(string: UIApplication.openSettingsURLString)!)
            }
        }
    }

    private var camera: some View {
        // 다른 탭이나 책 화면을 보는 동안에는 카메라를 끈다.
        BarcodeCamera(isRunning: model.tab == .scan && path.isEmpty && !model.isEnteringISBN && scenePhase == .active) { open($0) }
            .ignoresSafeArea()
            .onReceive(Self.notifications(AVCaptureSession.wasInterruptedNotification)) {
                interruption = Self.interruptionText($0.userInfo)
            }
            .onReceive(Self.notifications(AVCaptureSession.interruptionEndedNotification)) { _ in interruption = nil }
            .onReceive(Self.notifications(AVCaptureSession.didStartRunningNotification)) { _ in interruption = nil }
            .overlay {
                RoundedRectangle(cornerRadius: 16)
                    .stroke(.white.opacity(0.85), lineWidth: 4)
                    .frame(maxWidth: 420)
                    .frame(height: 140)
                    .padding(.horizontal, 32)
                    .accessibilityHidden(true)
            }
            .overlay(alignment: .bottom) {
                VStack(spacing: 12) {
                    Text(interruption ?? "책 뒷면 ISBN 바코드를 비춰주세요").font(.headline).multilineTextAlignment(.center)
                    entryButton
                }
                .padding(20)
                .background(.regularMaterial, in: .rect(cornerRadius: 20))
                .padding()
            }
    }

    /// 카메라 알림은 아무 스레드에서나 온다.
    private static func notifications(_ name: Notification.Name) -> some Publisher<Notification, Never> {
        NotificationCenter.default.publisher(for: name).receive(on: DispatchQueue.main)
    }

    /// 카메라가 멈춘 까닭. 앱을 벗어나 멈춘 것처럼 안내할 필요가 없으면 `nil`이다.
    static func interruptionText(_ info: [AnyHashable: Any]?) -> String? {
        guard let value = info?[AVCaptureSessionInterruptionReasonKey] as? Int else { return nil }
        return switch AVCaptureSession.InterruptionReason(rawValue: value) {
        case .videoDeviceNotAvailableWithMultipleForegroundApps:
            "다른 앱과 나눠 보는 동안에는 카메라를 쓸 수 없어요. 전체 화면에서 열어 주세요."
        case .videoDeviceInUseByAnotherClient:
            "다른 앱이 카메라를 쓰고 있어요."
        case .videoDeviceNotAvailableDueToSystemPressure:
            "기기가 뜨거워 카메라를 잠시 쓸 수 없어요."
        default: nil
        }
    }

    private func message(
        _ title: String, icon: String, detail: String,
        action: String? = nil, offersEntry: Bool = true, perform: @escaping () -> Void = {}
    ) -> some View {
        ContentUnavailableView {
            Label(title, systemImage: icon)
        } description: {
            Text(detail)
        } actions: {
            if let action {
                Button(action, action: perform).buttonStyle(.borderedProminent).controlSize(.large)
            }
            if offersEntry { entryButton }
        }
    }

    private var entryButton: some View {
        Button { model.isEnteringISBN = true } label: { Text("ISBN 숫자로 찾기").tapArea() }
    }

    private func open(_ isbn: String) {
        guard path.isEmpty else { return }
        model.isEnteringISBN = false
        path = [Book(isbn: isbn)]
    }
}

private struct BookPage: View {
    let isbn: String
    @Environment(AppModel.self) private var model
    @State private var page: WebPage?

    var body: some View {
        Group {
            if let page { WebScreen(page: page) } else { Color.clear }
        }
        .onAppear {
            if page == nil { page = model.makePage("/book/\(isbn)?source=scan") }
        }
    }
}

private struct ISBNEntryView: View {
    let onSubmit: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var isInvalid = false
    @FocusState private var isFocused: Bool

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("예: 9791161571195", text: $text)
                        .keyboardType(.numbersAndPunctuation)
                        .autocorrectionDisabled()
                        .textInputAutocapitalization(.characters)
                        .submitLabel(.search)
                        .focused($isFocused)
                        .onSubmit(submit)
                        .accessibilityLabel("ISBN")
                } footer: {
                    if isInvalid {
                        Text("ISBN이 맞지 않아요. 978이나 979로 시작하는 13자리, 또는 10자리를 확인해 주세요.")
                            .foregroundStyle(.red)
                    } else {
                        Text("책 뒷면 바코드 위나 아래에 있는 숫자예요.")
                    }
                }
            }
            .navigationTitle("ISBN으로 찾기")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("취소") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button("찾기", action: submit).disabled(text.isEmpty) }
            }
            .onAppear { isFocused = true }
            .onChange(of: text) { isInvalid = false }
        }
        .presentationDetents([.medium, .large])
    }

    private func submit() {
        if let isbn = ISBN.normalize(text) { onSubmit(isbn) } else { isInvalid = true }
    }
}
