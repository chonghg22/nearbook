import WebKit

/// 우리 웹 화면에만 넣는 짧은 스크립트.
///
/// 웹이 앱을 구분하게 되면(`AppConfig.userAgentToken`) 이 파일은 지운다. 그때까지는 여기서
/// - 앱 막대와 겹치는 웹 머리글·바닥글을 숨기고
/// - "홈 화면에 추가" 안내를 끄고
/// - `/scan` 링크를 앱 스캐너로 보낸다.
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
