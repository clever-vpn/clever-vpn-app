import SwiftUI

/// iOS 与 macOS App Store 版共用；macOS 直发版（CleverVpnEx）也编译这份源码，
/// 只是 `DIRECT` 编译条件会打开"安装 system extension"那一段。
@main
struct CleverVpnApp: App {
    #if os(macOS)
        @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    #endif

    private var content: some View {
        WebViewContainer()
    }

    var body: some Scene {
        #if os(macOS)
            WindowGroup {
                content.frame(minWidth: 420, idealWidth: 420, minHeight: 800, idealHeight: 800)
            }
            .defaultSize(width: 420, height: 800)
            .windowResizability(.contentMinSize)
        #else
            // 页面自己用 env(safe-area-inset-*) 处理刘海/底部手势区（viewport-fit=cover）
            WindowGroup {
                content.ignoresSafeArea()
            }
        #endif
    }
}

#if os(macOS)
    final class AppDelegate: NSObject, NSApplicationDelegate {
        func applicationDidFinishLaunching(_ notification: Notification) {
            #if DIRECT
                // 直发版：系统扩展的激活由 App 发起（首次会弹系统设置授权）。
                // MAS / iOS 没有 system extension，这一段不编译。
                KitBackend.installExtensionIfNeeded()
            #endif
        }

        func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
            true
        }
    }
#endif
