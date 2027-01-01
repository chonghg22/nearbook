import Network
import XCTest

/// 시험 안에서 여는 작은 웹 서버
func serve(_ body: String, port: NWEndpoint.Port) throws -> NWListener {
    let listener = try NWListener(using: .tcp, on: port)
    listener.newConnectionHandler = { connection in
        connection.start(queue: .global())
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65536) { _, _, _, _ in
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
