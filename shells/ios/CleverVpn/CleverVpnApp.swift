import SwiftUI

@main
struct CleverVpnApp: App {
    var body: some Scene {
        WindowGroup {
            // 页面自己用 env(safe-area-inset-*) 处理刘海/底部手势区（viewport-fit=cover）
            WebViewContainer()
                .ignoresSafeArea()
        }
    }
}
