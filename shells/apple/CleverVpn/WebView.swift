import CleverVpnShellCore
import SwiftUI
import WebKit
#if os(iOS)
    import UIKit
#else
    import AppKit
#endif

// 一个 WKWebView 容器，两个平台各一个 representable；控制器的公共逻辑只有一份。

#if os(iOS)
    struct WebViewContainer: UIViewControllerRepresentable {
        func makeUIViewController(context: Context) -> WebViewController {
            WebViewController()
        }

        func updateUIViewController(_ controller: WebViewController, context: Context) {}
    }
#else
    struct WebViewContainer: NSViewControllerRepresentable {
        func makeNSViewController(context: Context) -> WebViewController {
            WebViewController()
        }

        func updateNSViewController(_ controller: WebViewController, context: Context) {}
    }
#endif

#if os(iOS)
    typealias PlatformViewController = UIViewController
#else
    typealias PlatformViewController = NSViewController
#endif

final class WebViewController: PlatformViewController, WKScriptMessageHandler, WKNavigationDelegate {
    private var webView: WKWebView!
    private var dispatcher: BridgeDispatcher?
    private var backend: KitBackend?

    override func loadView() {
        let webRoot = Bundle.main.resourceURL?.appendingPathComponent("web") ?? Bundle.main.bundleURL
        let configuration = WKWebViewConfiguration()
        configuration.setURLSchemeHandler(LocalWebSchemeHandler(root: webRoot), forURLScheme: "clevervpn")
        configuration.userContentController.addUserScript(
            WKUserScript(source: BridgeShim.source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )
        #if os(iOS)
            configuration.userContentController.addUserScript(
                WKUserScript(source: Self.safeAreaScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        #endif
        configuration.userContentController.add(self, name: "bridge")
        webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = self
        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        do {
            let manifestPath = Bundle.main.url(forResource: "manifest", withExtension: "json")?.path ?? ""
            let manifest = try AppManifest.load(path: manifestPath)
            let backend = KitBackend(manifest: manifest)
            self.backend = backend
            self.dispatcher = BridgeDispatcher(backend: backend)
            backend.onStateChanged = { [weak self] in self?.pushState() }
            backend.onLog = { [weak self] lines in self?.pushLogs(lines) }
            webView.load(URLRequest(url: URL(string: "clevervpn://local/index.html")!))
        } catch {
            presentStartupError(error)
        }
    }

    private func pushState() {
        Task { @MainActor in
            guard let dispatcher, let webView else { return }
            guard let json = try? await dispatcher.stateEventJson() else { return }
            webView.evaluateJavaScript("window.__bridgeReceive(\(json))", completionHandler: nil)
        }
    }

    private func pushLogs(_ lines: [LogLineInfo]) {
        guard !lines.isEmpty else { return }
        Task { @MainActor in
            guard let dispatcher, let webView else { return }
            for line in lines {
                guard let json = dispatcher.logEventJson(line) else { continue }
                webView.evaluateJavaScript("window.__bridgeReceive(\(json))", completionHandler: nil)
            }
        }
    }

    private func presentStartupError(_ error: Error) {
        #if os(iOS)
            let alert = UIAlertController(title: "启动失败", message: error.localizedDescription, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default))
            DispatchQueue.main.async { [weak self] in
                self?.present(alert, animated: true)
            }
        #else
            let alert = NSAlert()
            alert.messageText = "启动失败"
            alert.informativeText = error.localizedDescription
            alert.runModal()
        #endif
    }

    private func openExternal(_ url: URL) {
        #if os(iOS)
            UIApplication.shared.open(url)
        #else
            NSWorkspace.shared.open(url)
        #endif
    }

    // MARK: - WKScriptMessageHandler

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let data = try? JSONSerialization.data(withJSONObject: body),
              let raw = String(data: data, encoding: .utf8),
              let dispatcher else { return }

        Task { @MainActor in
            let response = await dispatcher.handle(raw)
            webView.evaluateJavaScript("window.__bridgeReceive(\(response))", completionHandler: nil)
        }
    }

    // MARK: - 安全区（iOS）：壳负责量，页面负责画

    #if os(iOS)
        /// 把状态栏/刘海高度写进 `--safe-top`，页面顶栏据此留位（[app.css](../../../app/web/app.css) 的 `.topbar`）。
        /// 不能只靠 `env(safe-area-inset-top)`：WebKit 首帧会把它报成 0（页面先压在状态栏上再跳），
        /// 某些宿主则一直报 0 —— 而那条区域归系统所有，控件落在里面就点不动。
        private static func currentSafeAreaTop() -> CGFloat {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            return max(0, scenes.first?.windows.first?.safeAreaInsets.top ?? 0)
        }

        private static var safeAreaScript: String {
            "if (document.documentElement) document.documentElement.style.setProperty('--safe-top','\(currentSafeAreaTop())px');"
        }

        /// 状态栏高度会变（热点 / 通话 / 灵动岛），变化后同步一次。
        private func refreshSafeArea() {
            guard webView != nil else { return }
            let top = max(0, view.window?.safeAreaInsets.top ?? Self.currentSafeAreaTop())
            webView.evaluateJavaScript(
                "document.documentElement.style.setProperty('--safe-top','\(top)px')", completionHandler: nil
            )
        }

        override func viewSafeAreaInsetsDidChange() {
            super.viewSafeAreaInsetsDidChange()
            refreshSafeArea()
        }
    #endif

    // MARK: - WKNavigationDelegate（内部导航锁）

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        #if os(iOS)
            refreshSafeArea()
        #endif
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.cancel)
            return
        }
        if url.scheme == "clevervpn" || url.scheme == "about" {
            decisionHandler(.allow)
            return
        }
        if url.scheme == "https" || url.scheme == "http" {
            openExternal(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, url.scheme == "https" {
            openExternal(url)
        }
        return nil
    }
}
