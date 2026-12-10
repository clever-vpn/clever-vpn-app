import Foundation

/// 壳识别出的商店渠道（与 bridge `capabilities.store` 同值）。
public enum StoreChannel: String, Sendable {
    case apple
    case google
}

/// `storeProducts` 返回的一个商品。价格用商店给的本地化字符串，壳不自己换算。
public struct StoreProductInfo: Sendable {
    public var id: String
    public var title: String
    public var displayPrice: String
    public var currency: String

    public init(id: String, title: String, displayPrice: String, currency: String) {
        self.id = id
        self.title = title
        self.displayPrice = displayPrice
        self.currency = currency
    }

    public var json: [String: Any] {
        ["id": id, "title": title, "displayPrice": displayPrice, "currency": currency]
    }
}

/// `storePurchase` 的两种结果：已付款（带待服务端记账的凭据）或用户取消。
public enum StorePurchaseOutcome: Sendable {
    case purchased(platform: StoreChannel, productId: String, receipt: String, transactionId: String)
    case cancelled

    public var json: [String: Any] {
        switch self {
        case let .purchased(platform, productId, receipt, transactionId):
            return [
                "status": "purchased",
                "platform": platform.rawValue,
                "productId": productId,
                "receipt": receipt,
                "transactionId": transactionId,
            ]
        case .cancelled:
            return ["status": "cancelled"]
        }
    }
}

/// `storePending` 的一个元素：商店侧已付款、但还没交给 CRM 记账的交易。
public struct StorePendingPurchase: Sendable {
    public var platform: StoreChannel
    public var productId: String
    public var receipt: String
    public var transactionId: String

    public init(platform: StoreChannel, productId: String, receipt: String, transactionId: String) {
        self.platform = platform
        self.productId = productId
        self.receipt = receipt
        self.transactionId = transactionId
    }

    public var json: [String: Any] {
        [
            "platform": platform.rawValue,
            "productId": productId,
            "receipt": receipt,
            "transactionId": transactionId,
        ]
    }
}

/// 生产环境的商店识别：按**安装/分发来源**判断，不看构建标记猜。
public enum StoreEnvironment {
    /// iOS 一律 apple（App Store 与 TestFlight 都是 App Store Connect 分发）。
    /// macOS 直发（`DIRECT`）永远 nil；MAS 只有 `Bundle.main.appStoreReceiptURL`
    /// 指向的 `_MASReceipt/receipt` 真的存在才是 apple —— 本地 unsigned MAS 不冒充商店。
    public static func detectAppleChannel(
        isIOS: Bool,
        isDirectBuild: Bool,
        receiptURL: URL?
    ) -> StoreChannel? {
        if isIOS { return .apple }
        if isDirectBuild { return nil }
        guard let receiptURL,
              receiptURL.lastPathComponent == "receipt",
              receiptURL.path.contains("/_MASReceipt/") else { return nil }
        return FileManager.default.fileExists(atPath: receiptURL.path) ? .apple : nil
    }
}
