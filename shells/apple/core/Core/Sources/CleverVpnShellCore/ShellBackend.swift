import Foundation

/// 壳的能力面。App 里的 `KitBackend` 用 CleverVpnKit 实现；单测用假的实现。
@MainActor
public protocol ShellBackend: AnyObject {
    func capabilities() async -> [String: Any]
    func appInfo() async -> [String: Any]
    /// 当前激活快照（{activated, key}）；只读 kit 状态，不触发 cf-api。
    func activation() async -> [String: Any]
    func activate(key: String) async throws
    func deactivate() async throws
    func lines(refresh: Bool) async throws -> [LineInfo]
    func setLine(id: Int) async throws
    func testLine(lineId: Int) async throws -> LineTestInfo
    func connect() async throws
    func disconnect() async throws
    func state() async throws -> StateResult
    func settings() async throws -> SettingsResult
    func setProtocol(_ protocolName: String) async throws
    func setSplit(_ split: SplitResult) async throws
    func open(url: String) async throws
    func crmRequest(_ request: CrmRequestInfo) async throws -> CrmResultInfo

    /// 商店内购（bridge@6）。没有商店渠道的壳返回空列表 / 抛错，四个方法都必须存在。
    func storeProducts(productIds: [String]) async throws -> [StoreProductInfo]
    func storePurchase(productId: String, accountToken: String) async throws -> StorePurchaseOutcome
    func storeFinish(transactionId: String) async throws
    func storePending() async throws -> [StorePendingPurchase]

    /// 最近的 kit 日志快照（新的在前/后由壳决定，页面只按 time 排序）。
    func logs(limit: Int) async -> [LogLineInfo]

    /// kit 产生新日志时回调；App 负责在 UI 线程投递 `log` 事件。
    var onLog: (([LogLineInfo]) -> Void)? { get set }
}
