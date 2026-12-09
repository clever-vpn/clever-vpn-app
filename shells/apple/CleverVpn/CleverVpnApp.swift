import SwiftUI
#if os(macOS)
    import AppKit
#endif
import CleverVpnShellCore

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

    /// 桌面初始窗口：manifest.json.window（app-json §1.4；缺省 420×800），按可见区钳制。
    /// iOS 不用这个值（满屏）。
    private static let windowSize: CGSize = {
        let path = Bundle.main.url(forResource: "manifest", withExtension: "json")?.path ?? ""
        let manifest = try? AppManifest.load(path: path)
        var width = CGFloat(manifest?.windowWidth ?? 420)
        var height = CGFloat(manifest?.windowHeight ?? 800)
        #if os(macOS)
            if let visible = NSScreen.main?.visibleFrame {
                width = min(width, max(360, visible.width - 40))
                height = min(height, max(400, visible.height - 80))
            }
        #endif
        return CGSize(width: width, height: height)
    }()

    var body: some Scene {
        #if os(macOS)
            WindowGroup {
                content.frame(
                    minWidth: min(360, Self.windowSize.width), idealWidth: Self.windowSize.width,
                    minHeight: min(600, Self.windowSize.height), idealHeight: Self.windowSize.height
                )
            }
            .defaultSize(width: Self.windowSize.width, height: Self.windowSize.height)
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
