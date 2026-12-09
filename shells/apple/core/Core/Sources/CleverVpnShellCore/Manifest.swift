import Foundation

/// `dist/manifest.json`（壳唯一要读的构建产物）：页面不能指定 crm.base。
public struct AppManifest {
    public let name: String
    public let version: String
    public let crmBase: String
    public let crmId: String
    public let bundleIds: [String: String]
    /// 桌面初始窗口（app-json §1.4）；iOS 忽略
    public let windowWidth: Int
    public let windowHeight: Int

    public static func load(path: String) throws -> AppManifest {
        let data = try Data(contentsOf: URL(fileURLWithPath: path))
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw ShellError.internalError("manifest.json 不是对象")
        }
        let crm = root["crm"] as? [String: Any] ?? [:]
        let bundle = root["bundle_id"] as? [String: String] ?? [:]
        let window = root["window"] as? [String: Any] ?? [:]
        let rawWidth = (window["width"] as? NSNumber)?.intValue ?? 420
        let rawHeight = (window["height"] as? NSNumber)?.intValue ?? 800
        var version = root["version"] as? String ?? "dev"
        if version.hasPrefix("v") { version.removeFirst() }
        return AppManifest(
            name: root["name"] as? String ?? "Clever VPN",
            version: version,
            crmBase: crm["base"] as? String ?? "",
            crmId: crm["id"] as? String ?? "",
            bundleIds: bundle,
            windowWidth: min(max(rawWidth, 320), 4096),
            windowHeight: min(max(rawHeight, 320), 4096)
        )
    }
}
