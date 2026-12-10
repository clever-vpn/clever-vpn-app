import Foundation
import StoreKit

/// StoreKit 2 实现：取本地化商品、发起购买、查未完成交易、结束交易。
///
/// 这里**不校验也不记账**：`receipt` 是 StoreKit 的 JWS，交给 CRM 服务端验证；
/// 客户端只负责把交易从 `unfinished` 里取出来、在服务端确认后 `finish()`。
@MainActor
public final class AppleStoreKitStore {
    /// `Transaction.updates` 收到、但还没被 `storeFinish` 的交易（掉单/续订/Ask to Buy 批准）。
    private var pendingUpdates: [String: StorePendingPurchase] = [:]
    private var knownTransactions: [String: Transaction] = [:]
    private var updatesTask: Task<Void, Never>?

    public init() {}

    /// 监听 `Transaction.updates`：新交易只落进 pending，不在这里 finish，
    /// 避免抢在服务端记账之前把交易结束掉。
    public func start() {
        guard updatesTask == nil else { return }
        updatesTask = Task { [weak self] in
            for await result in Transaction.updates {
                guard let self else { return }
                guard case .verified(let transaction) = result else { continue }
                self.remember(transaction, receipt: result.jwsRepresentation)
            }
        }
    }

    public func products(for productIds: [String]) async throws -> [StoreProductInfo] {
        guard !productIds.isEmpty else { return [] }
        let products: [Product]
        do {
            products = try await Product.products(for: Set(productIds))
        } catch {
            throw ShellError.internalError("读取 App Store 商品失败：\(error.localizedDescription)")
        }
        // 按调用方给的顺序返回；商店没返回的 id 直接略过。
        let byID = Dictionary(uniqueKeysWithValues: products.map { ($0.id, $0) })
        return productIds.compactMap { byID[$0] }.map { product in
            StoreProductInfo(
                id: product.id,
                title: product.displayName,
                displayPrice: product.displayPrice,
                currency: product.priceFormatStyle.currencyCode
            )
        }
    }

    public func purchase(productId: String, accountToken: String) async throws -> StorePurchaseOutcome {
        // appAccountToken 必须是 UUID；CRM 下发的 accountToken 不是 UUID 时直接拒绝，
        // 不能悄悄换一个值，否则服务端对不上账。
        guard let token = UUID(uuidString: accountToken) else {
            throw ShellError.internalError("accountToken 必须是 UUID（App Store appAccountToken 的要求）")
        }
        let available: [Product]
        do {
            available = try await Product.products(for: [productId])
        } catch {
            throw ShellError.internalError("读取 App Store 商品失败：\(error.localizedDescription)")
        }
        guard let product = available.first(where: { $0.id == productId }) else {
            throw ShellError.internalError("App Store 里没有商品 \(productId)")
        }

        let result: Product.PurchaseResult
        do {
            result = try await product.purchase(options: [.appAccountToken(token)])
        } catch {
            throw ShellError.internalError("发起 App Store 支付失败：\(error.localizedDescription)")
        }

        switch result {
        case .success(let verification):
            switch verification {
            case .verified(let transaction):
                let receipt = verification.jwsRepresentation
                remember(transaction, receipt: receipt)
                return .purchased(
                    platform: .apple,
                    productId: transaction.productID,
                    receipt: receipt,
                    transactionId: String(transaction.id)
                )
            case .unverified(_, let error):
                throw ShellError.internalError("交易未通过 App Store 校验：\(error.localizedDescription)")
            }
        case .userCancelled:
            return .cancelled
        case .pending:
            throw ShellError.internalError("购买待批准：批准后会在 storePending 里补交，无需重复购买")
        @unknown default:
            throw ShellError.internalError("未知的 App Store 购买结果")
        }
    }

    public func finish(transactionId: String) async throws {
        guard let transaction = await findTransaction(id: transactionId) else {
            throw ShellError.internalError("找不到交易 \(transactionId)：可能已结束或不属于本 App")
        }
        await transaction.finish()
        knownTransactions.removeValue(forKey: transactionId)
        pendingUpdates.removeValue(forKey: transactionId)
    }

    public func pending() async -> [StorePendingPurchase] {
        start()
        // 以 StoreKit 的 unfinished 为准，再并上 updates 监听里刚收到、尚未反映进来的交易。
        var purchases = pendingUpdates
        for await result in Transaction.unfinished {
            guard case .verified(let transaction) = result else { continue }
            let id = String(transaction.id)
            purchases[id] = StorePendingPurchase(
                platform: .apple,
                productId: transaction.productID,
                receipt: result.jwsRepresentation,
                transactionId: id
            )
        }
        return Array(purchases.values)
    }

    // MARK: - 内部

    private func remember(_ transaction: Transaction, receipt: String) {
        let id = String(transaction.id)
        knownTransactions[id] = transaction
        pendingUpdates[id] = StorePendingPurchase(
            platform: .apple,
            productId: transaction.productID,
            receipt: receipt,
            transactionId: id
        )
    }

    private func findTransaction(id: String) async -> Transaction? {
        if let known = knownTransactions[id] { return known }
        for await result in Transaction.unfinished {
            if case .verified(let transaction) = result, String(transaction.id) == id {
                return transaction
            }
        }
        // 已经 finish 过的交易只可能从 all 里找到（storeFinish 因此是幂等的）。
        for await result in Transaction.all {
            if case .verified(let transaction) = result, String(transaction.id) == id {
                return transaction
            }
        }
        return nil
    }
}
