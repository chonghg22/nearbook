import AVFoundation
import SwiftUI
import UIKit

/// EAN-13 바코드만 읽는 카메라 화면. 영상은 화면에만 보이고 저장하지 않는다.
struct BarcodeCamera: UIViewRepresentable {
    let isRunning: Bool
    let onFound: (String) -> Void

    func makeUIView(context: Context) -> CameraView { CameraView() }

    func updateUIView(_ view: CameraView, context: Context) {
        view.onFound = onFound
        view.setRunning(isRunning)
    }

    static func dismantleUIView(_ view: CameraView, coordinator: ()) {
        view.setRunning(false)
    }
}

final class CameraView: UIView, AVCaptureMetadataOutputObjectsDelegate {
    var onFound: (String) -> Void = { _ in }

    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

    private var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    private let camera = CaptureSession()
    private var wantsRunning = false
    private var rotation: AVCaptureDevice.RotationCoordinator?
    private var rotationObservation: NSKeyValueObservation?

    init() {
        super.init(frame: .zero)
        backgroundColor = .black
        previewLayer.videoGravity = .resizeAspectFill
        previewLayer.session = camera.session
        guard let device = AVCaptureDevice.default(for: .video) else { return }
        camera.configure(delegate: self)
        let rotation = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: previewLayer)
        self.rotation = rotation
        // iPad는 어느 방향으로든 들 수 있다.
        rotationObservation = rotation.observe(\.videoRotationAngleForHorizonLevelPreview, options: [.initial, .new]) {
            [weak self] coordinator, _ in
            let angle = coordinator.videoRotationAngleForHorizonLevelPreview
            Task { @MainActor in
                guard let connection = self?.previewLayer.connection, connection.isVideoRotationAngleSupported(angle) else { return }
                connection.videoRotationAngle = angle
            }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func setRunning(_ running: Bool) {
        guard running != wantsRunning else { return }
        wantsRunning = running
        camera.setRunning(running)
    }

    nonisolated func metadataOutput(
        _ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection
    ) {
        let values = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
        // configure에서 메인 큐로 받도록 정했다.
        MainActor.assumeIsolated {
            guard wantsRunning, let isbn = values.compactMap(ISBN.normalize).first else { return }
            UINotificationFeedbackGenerator().notificationOccurred(.success)
            setRunning(false)
            onFound(isbn)
        }
    }
}

/// 세션 시작과 정지는 오래 걸려서 전용 큐에서만 한다.
private nonisolated final class CaptureSession: @unchecked Sendable {
    let session = AVCaptureSession()
    private let queue = DispatchQueue(label: "nearbook.camera")

    func configure(delegate: AVCaptureMetadataOutputObjectsDelegate & Sendable) {
        queue.async { [self] in
            session.beginConfiguration()
            defer { session.commitConfiguration() }
            guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return }
            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            guard session.canAddOutput(output) else { return }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(delegate, queue: .main)
            if output.availableMetadataObjectTypes.contains(.ean13) { output.metadataObjectTypes = [.ean13] }
        }
    }

    func setRunning(_ running: Bool) {
        queue.async { [self] in
            if running { session.startRunning() } else { session.stopRunning() }
        }
    }
}
