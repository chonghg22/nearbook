import Network
import XCTest

/// 로컬 웹과 가짜 API. 3100번이나 4101번을 다른 일에 쓰고 있으면 바꿀 수 있다.
let localWeb = ProcessInfo.processInfo.environment["NEARBOOK_TEST_WEB"] ?? "http://127.0.0.1:3100"
let localAPI = ProcessInfo.processInfo.environment["NEARBOOK_TEST_API"] ?? "http://127.0.0.1:4101"

/// 시험 안에서 여는 작은 웹 서버
func serve(_ body: String, port: NWEndpoint.Port) throws -> NWListener {
    try serve(port: port) { _ in body }
}

/// 요청 주소마다 다르게 답한다. `nil`이면 답하지 않고 연결을 끊는다.
func serve(port: NWEndpoint.Port, _ answer: @escaping @Sendable (String) -> String?) throws -> NWListener {
    let listener = try NWListener(using: .tcp, on: port)
    listener.newConnectionHandler = { connection in
        connection.start(queue: .global())
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { data, _, _, _ in
            let line = String(decoding: data ?? Data(), as: UTF8.self).components(separatedBy: " ")
            guard let body = answer(line.count > 1 ? line[1] : "/") else { return connection.cancel() }
            let head = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n"
            connection.send(content: Data((head + body).utf8), isComplete: true, completion: .contentProcessed { _ in connection.cancel() })
        }
    }
    listener.start(queue: .global())
    return listener
}

/// `docs/ios-app-api.md`의 약속대로 앱을 부르는 화면
var bridgePage: String {
    """
    <!doctype html><meta name=viewport content="width=device-width"><style>button{font-size:20px;margin:6px}</style>
    <script>
    const call = (body) => window.webkit.messageHandlers.nearbook.postMessage(body)
    const show = (name, text) => { const p = document.createElement('p'); p.textContent = name + '=' + text; document.body.append(p) }
    const ask = async (name, body) => {
      try { show(name, JSON.stringify(await call(body))) } catch (error) { show(name, error.message) }
    }
    window.addEventListener('message', (event) => show('frame', event.data))
    const frame = () => {
      const child = document.createElement('iframe')
      child.srcdoc = `<script>window.webkit.messageHandlers.nearbook.postMessage({type:'push-status'})
        .then(() => parent.postMessage('answered','*'), (e) => parent.postMessage(e.message,'*'))<\\/script>`
      document.body.append(child)
    }
    </script>
    <p><script>document.write('path=' + location.pathname + location.search)</script></p>
    <button onclick="ask('status',{type:'push-status'})">status</button>
    <button onclick="ask('enable',{type:'push-enable'})">enable</button>
    <button onclick="ask('apple',{type:'apple-sign-in',nonce:'ab'.repeat(32)})">apple</button>
    <button onclick="ask('badnonce',{type:'apple-sign-in',nonce:'x'})">badnonce</button>
    <button onclick="ask('unknown',{type:'x'})">unknown</button>
    <button onclick="frame()">frame</button>
    <button onclick="ask('settings',{type:'open-settings'})">settings</button>
    """
}
