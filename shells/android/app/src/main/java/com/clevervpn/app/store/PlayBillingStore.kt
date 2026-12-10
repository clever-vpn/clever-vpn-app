package com.clevervpn.app.store

import android.app.Activity
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.PurchasesResponseListener
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.android.billingclient.api.queryProductDetails
import com.clevervpn.app.bridge.ShellErrorKind
import com.clevervpn.app.bridge.ShellException
import com.clevervpn.app.bridge.StorePendingPurchase
import com.clevervpn.app.bridge.StoreProductInfo
import com.clevervpn.app.bridge.StorePurchaseResult
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/**
 * Google Play 一次性商品（`INAPP`）的 BillingClient 封装。
 *
 * - 只负责取商品、拉起收银台、查未完成订单；**不** acknowledge/consume（由 CRM 服务端 consume）。
 * - `BillingClient` 绑定 Activity：`launchBillingFlow` 必须在 Activity 上拉起收银台。
 * - 连接失败 / 断开 / 商品不存在都抛 `ShellException`，不静默返回空。
 */
class PlayBillingStore(private val activity: Activity) {
    private val connectMutex = Mutex()
    private val purchaseMutex = Mutex()
    @Volatile private var purchaseWaiter: CompletableDeferred<Pair<BillingResult, List<Purchase>>>? = null

    private val client: BillingClient = BillingClient.newBuilder(activity)
        .setListener { result, purchases ->
            purchaseWaiter?.complete(result to (purchases ?: emptyList()))
        }
        .enablePendingPurchases(
            PendingPurchasesParams.newBuilder().enableOneTimeProducts().build(),
        )
        .build()

    suspend fun products(productIds: List<String>): List<StoreProductInfo> {
        if (productIds.isEmpty()) return emptyList()
        return queryProductDetails(productIds).map { it.toStoreProduct() }
    }

    suspend fun purchase(productId: String, accountToken: String): StorePurchaseResult {
        if (accountToken.isBlank()) {
            throw ShellException(ShellErrorKind.INTERNAL, "缺少 accountToken")
        }
        // Play 的 obfuscatedAccountId 上限是 64 字符；超了 Play 会拒单。
        if (accountToken.length > 64) {
            throw ShellException(ShellErrorKind.INTERNAL, "accountToken 过长（Google Play 上限 64 字符）")
        }

        return purchaseMutex.withLock {
            if (purchaseWaiter != null) {
                throw ShellException(ShellErrorKind.INTERNAL, "已有内购在进行中，请完成或取消后再试")
            }
            val details = queryProductDetails(listOf(productId)).firstOrNull()
                ?: throw ShellException(ShellErrorKind.INTERNAL, "Google Play 里没有商品 $productId")

            val waiter = CompletableDeferred<Pair<BillingResult, List<Purchase>>>()
            purchaseWaiter = waiter
            try {
                val params = BillingFlowParams.newBuilder()
                    .setProductDetailsParamsList(
                        listOf(
                            BillingFlowParams.ProductDetailsParams.newBuilder()
                                .setProductDetails(details)
                                .build(),
                        ),
                    )
                    .setObfuscatedAccountId(accountToken)
                    .build()

                val launched = client.launchBillingFlow(activity, params)
                if (launched.responseCode != BillingClient.BillingResponseCode.OK) {
                    throw billingError("无法启动 Google Play 支付", launched)
                }

                val (result, purchases) = withTimeoutOrNull(120_000) { waiter.await() }
                    ?: throw ShellException(ShellErrorKind.INTERNAL, "等待 Google Play 支付结果超时")

                when (result.responseCode) {
                    BillingClient.BillingResponseCode.OK -> {
                        val purchase = purchases.firstOrNull { it.products.contains(productId) }
                            ?: throw ShellException(ShellErrorKind.INTERNAL, "Google Play 没有返回对应商品的订单")
                        when (purchase.purchaseState) {
                            Purchase.PurchaseState.PURCHASED -> StorePurchaseResult.Purchased(
                                platform = StoreEnvironment.GOOGLE,
                                productId = purchase.products.firstOrNull() ?: productId,
                                receipt = purchase.purchaseToken,
                                transactionId = purchase.orderId ?: purchase.purchaseToken,
                            )
                            Purchase.PurchaseState.PENDING -> throw ShellException(
                                ShellErrorKind.INTERNAL,
                                "Google Play 支付待处理：完成后会在 storePending 里补交，无需重复购买",
                            )
                            else -> throw ShellException(
                                ShellErrorKind.INTERNAL,
                                "Google Play 订单状态异常（${purchase.purchaseState}）",
                            )
                        }
                    }
                    BillingClient.BillingResponseCode.USER_CANCELED -> StorePurchaseResult.Cancelled
                    else -> throw billingError("Google Play 支付失败", result)
                }
            } finally {
                purchaseWaiter = null
            }
        }
    }

    /** 未 consume 的订单（服务端 consume 后就不在这里了），页面据此补交。 */
    suspend fun pending(): List<StorePendingPurchase> {
        ensureConnected()
        val params = QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.INAPP)
            .build()
        val result = suspendCancellableCoroutine<Pair<BillingResult, List<Purchase>>> { continuation ->
            client.queryPurchasesAsync(
                params,
                object : PurchasesResponseListener {
                    override fun onQueryPurchasesResponse(
                        billingResult: BillingResult,
                        purchases: List<Purchase>,
                    ) {
                        if (continuation.isActive) continuation.resume(billingResult to purchases)
                    }
                },
            )
        }
        if (result.first.responseCode != BillingClient.BillingResponseCode.OK) {
            throw billingError("查询 Google Play 未完成订单失败", result.first)
        }
        return result.second
            .filter { it.purchaseState == Purchase.PurchaseState.PURCHASED }
            .mapNotNull { purchase ->
                val productId = purchase.products.firstOrNull() ?: return@mapNotNull null
                StorePendingPurchase(
                    platform = StoreEnvironment.GOOGLE,
                    productId = productId,
                    receipt = purchase.purchaseToken,
                    transactionId = purchase.orderId ?: purchase.purchaseToken,
                )
            }
    }

    fun close() {
        client.endConnection()
    }

    private suspend fun queryProductDetails(productIds: List<String>): List<ProductDetails> {
        ensureConnected()
        val params = QueryProductDetailsParams.newBuilder()
            .setProductList(
                productIds.distinct().map { id ->
                    QueryProductDetailsParams.Product.newBuilder()
                        .setProductId(id)
                        .setProductType(BillingClient.ProductType.INAPP)
                        .build()
                },
            )
            .build()
        // billing-ktx 的挂起扩展：等价于 queryProductDetailsAsync + 回调转 suspend。
        val result = client.queryProductDetails(params)
        if (result.billingResult.responseCode != BillingClient.BillingResponseCode.OK) {
            throw billingError("查询 Google Play 商品失败", result.billingResult)
        }
        val byId = (result.productDetailsList ?: emptyList()).associateBy { it.productId }
        return productIds.mapNotNull { byId[it] }
    }

    private suspend fun ensureConnected() = connectMutex.withLock {
        if (client.isReady) return@withLock
        val connected = CompletableDeferred<BillingResult>()
        client.startConnection(
            object : BillingClientStateListener {
                override fun onBillingSetupFinished(billingResult: BillingResult) {
                    if (!connected.isCompleted) connected.complete(billingResult)
                }

                override fun onBillingServiceDisconnected() {
                    // 下一次 ensureConnected 会重新 startConnection；这里不主动高频重连。
                }
            },
        )
        val result = withTimeoutOrNull(15_000) { connected.await() }
            ?: throw ShellException(ShellErrorKind.INTERNAL, "连接 Google Play 计费超时")
        if (result.responseCode != BillingClient.BillingResponseCode.OK) {
            throw billingError("Google Play 计费不可用", result)
        }
    }

    private fun ProductDetails.toStoreProduct(): StoreProductInfo {
        val offer = oneTimePurchaseOfferDetails
        return StoreProductInfo(
            id = productId,
            title = name,
            displayPrice = offer?.formattedPrice ?: "",
            currency = offer?.priceCurrencyCode ?: "",
        )
    }

    private fun billingError(action: String, result: BillingResult): ShellException {
        val detail = result.debugMessage.takeIf { it.isNotBlank() }?.let { "（$it）" } ?: ""
        return ShellException(
            ShellErrorKind.INTERNAL,
            "$action：${responseCodeName(result.responseCode)}$detail。请稍后重试或联系客服",
        )
    }

    private fun responseCodeName(code: Int): String = when (code) {
        BillingClient.BillingResponseCode.SERVICE_DISCONNECTED -> "计费服务已断开"
        BillingClient.BillingResponseCode.SERVICE_UNAVAILABLE -> "计费服务不可用"
        BillingClient.BillingResponseCode.BILLING_UNAVAILABLE -> "当前设备/账号不支持 Google Play 计费"
        BillingClient.BillingResponseCode.ITEM_UNAVAILABLE -> "商品不可用"
        BillingClient.BillingResponseCode.DEVELOPER_ERROR -> "Google Play 配置错误"
        BillingClient.BillingResponseCode.NETWORK_ERROR -> "网络错误"
        BillingClient.BillingResponseCode.ITEM_ALREADY_OWNED -> "该账号已拥有此商品"
        BillingClient.BillingResponseCode.FEATURE_NOT_SUPPORTED -> "Google Play 不支持该功能"
        else -> "错误码 $code"
    }
}
