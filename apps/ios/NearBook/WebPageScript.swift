import WebKit

/// 우리 웹 화면에만 넣는 짧은 스크립트.
///
/// - `/scan` 링크를 앱 스캐너로 보낸다. 웹의 앱 모드와 상관없이 계속 필요하다.
/// - 앱 막대와 겹치는 웹 머리글·바닥글을 숨기고 "홈 화면에 추가" 안내를 끈다.
///   웹의 앱 모드도 같은 일을 한다. 웹보다 앱이 먼저 나가도 막대가 두 번 보이지 않게 남겨 두며,
///   둘이 함께 숨겨도 문제가 없다. 앱 모드가 운영에 나간 뒤 지워도 된다.
///
/// 웹 구조가 바뀌면 머리글이 다시 보일 뿐 화면은 그대로 쓸 수 있다.
enum WebPageScript {
    static let scanMessage = "nearbookScan"

    static func make(host: String) -> WKUserScript {
        let source = """
        (() => {
          const host = location.hostname
          if (host !== '\(host)' && 'www.' + host !== '\(host)') return
          try { localStorage.setItem('pwa-install-dismissed', '1') } catch {}
          const sheet = new CSSStyleSheet()
          sheet.replaceSync('body > header, body > footer { display: none !important }')
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
          document.addEventListener('click', (event) => {
            const link = event.target instanceof Element && event.target.closest('a[href]')
            if (!link || link.origin !== location.origin || link.pathname !== '/scan') return
            event.preventDefault()
            event.stopImmediatePropagation()
            window.webkit.messageHandlers.\(scanMessage).postMessage(null)
          }, true)
        })()
        """
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }
}
