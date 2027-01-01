package com.clevervpn.app.bridge

import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private class FakeBackend : ShellBackend {
    var lastLine: Int? = null
    var lastTestLine: Int? = null
    var lastProtocol: String? = null
    var lastSplit: SplitInfo? = null
    var openedUrl: String? = null
    var lastCrm: CrmRequestInfo? = null
    var lastProductIds: List<String>? = null
    var lastPurchase: Pair<String, String>? = null
    var lastFinished: String? = null
    var purchaseResult: StorePurchaseResult = StorePurchaseResult.Cancelled
    var pendingPurchases: List<StorePendingPurchase> = emptyList()
    var activationSnapshot = JSONObject().put("activated", false).put("key", JSONObject.NULL)
    override var onLog: ((List<LogInfo>) -> Unit)? = null

    override suspend fun capabilities(): JSONObject = JSONObject()
        .put("bridge", "6").put("platform", "android").put("store", "google")

    override suspend fun appInfo(): JSONObject = JSONObject()
        .put("version", "1.0.3").put("build", "10003001")

    override suspend fun activation(): JSONObject = activationSnapshot

    override suspend fun activate(key: String) {}
    override suspend fun deactivate() {}

    override suspend fun lines(refresh: Boolean): List<LineInfo> = listOf(
        LineInfo(1, "香港 01", 1.0, "HK", "flag", true, true, false),
    )

    override suspend fun setLine(id: Int) { lastLine = id }
    override suspend fun testLine(lineId: Int): LineTestInfo {
        lastTestLine = lineId
        return LineTestInfo(lineId, "ok", 50, 3, 10.0, 1)
    }
    override suspend fun connect() {}
    override suspend fun disconnect() {}

    override suspend fun state(): StateInfo = StateInfo(
        status = "disconnected", errorCode = null, errorMessage = null, since = null,
        lineId = null, lineLabel = null, bytesIn = 0, bytesOut = 0, activated = false,
    )

    override suspend fun settings(): SettingsInfo = SettingsInfo("auto", SplitInfo.default())
    override suspend fun setProtocol(protocol: String) { lastProtocol = protocol }
    override suspend fun setSplit(split: SplitInfo) { lastSplit = split }
    override suspend fun open(url: String) { openedUrl = url }

    override suspend fun crmRequest(request: CrmRequestInfo): CrmResultInfo {
        lastCrm = request
        return CrmResultInfo(200, "{}")
    }

    override suspend fun logs(limit: Int): List<LogInfo> =
        listOf(LogInfo(time = 1, level = "info", message = "mock"))

    override suspend fun storeProducts(productIds: List<String>): List<StoreProductInfo> {
        lastProductIds = productIds
        return listOf(StoreProductInfo("pro.monthly", "月付", "US$4.99", "USD"))
    }

    override suspend fun storePurchase(productId: String, accountToken: String): StorePurchaseResult {
        lastPurchase = productId to accountToken
        return purchaseResult
    }

    override suspend fun storeFinish(transactionId: String) { lastFinished = transactionId }

    override suspend fun storePending(): List<StorePendingPurchase> = pendingPurchases
}

private class ThrowingBackend : ShellBackend by FakeBackend() {
    override suspend fun connect() {
        throw ShellException(ShellErrorKind.FROZEN, "account frozen")
    }
}

class BridgeDispatcherTest {
    private fun req(id: String, method: String, args: JSONObject? = null): String =
        JSONObject()
            .put("id", id)
            .put("method", method)
            .put("args", args ?: JSONObject.NULL)
            .toString()

    private fun call(backend: ShellBackend, json: String): JSONObject = runBlocking {
        JSONObject(BridgeDispatcher(backend).handle(json))
    }

    @Test
    fun methodsAreThe22ContractMethods() {
        assertEquals(22, BridgeDispatcher.METHODS.size)
        assertEquals(
            listOf(
                "capabilities", "activate", "deactivate", "lines", "setLine", "testLine", "connect",
                "disconnect", "state", "settings", "setProtocol", "setSplit", "open", "on",
                "crmRequest", "logs", "appInfo", "storeProducts", "storePurchase", "storeFinish",
                "storePending", "activation",
            ),
            BridgeDispatcher.METHODS,
        )
    }

    @Test
    fun echoesIdAndWrapsResult() {
        val root = call(FakeBackend(), req("17", "capabilities"))
        assertEquals("17", root.getString("id"))
        assertTrue(root.getBoolean("ok"))
        val result = root.getJSONObject("result")
        assertEquals("6", result.getString("bridge"))
        assertEquals("android", result.getString("platform"))
        assertEquals("google", result.getString("store"))
    }

    @Test
    fun activationReturnsCurrentKeySnapshot() {
        val backend = FakeBackend()
        backend.activationSnapshot = JSONObject().put("activated", true).put("key", "ACT-KEY-MUST-NOT-RENDER")
        val root = call(backend, req("20", "activation"))
        assertTrue(root.getBoolean("ok"))
        val result = root.getJSONObject("result")
        assertTrue(result.getBoolean("activated"))
        assertEquals("ACT-KEY-MUST-NOT-RENDER", result.getString("key"))
    }

    @Test
    fun appInfoReturnsVersionAndBuild() {
        val root = call(FakeBackend(), req("18", "appInfo"))
        assertTrue(root.getBoolean("ok"))
        val result = root.getJSONObject("result")
        assertEquals("1.0.3", result.getString("version"))
        assertEquals("10003001", result.getString("build"))
    }

    @Test
    fun unknownMethodIsRejected() {
        val root = call(FakeBackend(), req("2", "readFile"))
        assertFalse(root.getBoolean("ok"))
        assertEquals("INTERNAL", root.getJSONObject("error").getString("code"))
    }

    @Test
    fun activateRequiresKey() {
        val root = call(FakeBackend(), req("3", "activate", JSONObject().put("key", "")))
        assertFalse(root.getBoolean("ok"))
    }

    @Test
    fun setLineRequiresInteger() {
        val bad = call(FakeBackend(), req("4", "setLine", JSONObject().put("id", "2")))
        assertFalse(bad.getBoolean("ok"))
        val backend = FakeBackend()
        val ok = call(backend, req("5", "setLine", JSONObject().put("id", 2)))
        assertTrue(ok.getBoolean("ok"))
        assertEquals(2, backend.lastLine)
    }

    @Test
    fun linesPassesRefresh() {
        val root = call(FakeBackend(), req("6", "lines", JSONObject().put("refresh", true)))
        val lines = root.getJSONObject("result").getJSONArray("lines")
        assertEquals(1, lines.length())
        assertEquals("HK", lines.getJSONObject(0).getString("icon"))
    }

    @Test
    fun setSplitNormalizesEmptyRegion() {
        val split = JSONObject()
            .put("region", JSONObject().put("enable", true).put("code", ""))
            .put("ip", JSONObject().put("enable", false).put("ip_cidr", JSONObject.NULL))
            .put("domain", JSONObject().put("enable", false).put("domain", JSONObject.NULL)
                .put("domain_suffix", JSONObject.NULL).put("domain_regex", JSONObject.NULL))
        val backend = FakeBackend()
        val root = call(backend, req("7", "setSplit", JSONObject().put("split", split)))
        assertTrue(root.getBoolean("ok"))
        assertEquals("CN", backend.lastSplit?.regionCode)
    }

    @Test
    fun setProtocolOnlySixValues() {
        val bad = call(FakeBackend(), req("8", "setProtocol", JSONObject().put("protocol", "wireguard")))
        assertFalse(bad.getBoolean("ok"))
        val backend = FakeBackend()
        val ok = call(backend, req("9", "setProtocol", JSONObject().put("protocol", "tcpFast")))
        assertTrue(ok.getBoolean("ok"))
        assertEquals("tcpFast", backend.lastProtocol)
    }

    @Test
    fun openOnlyHttps() {
        val bad = call(FakeBackend(), req("10", "open", JSONObject().put("url", "http://example.com")))
        assertFalse(bad.getBoolean("ok"))
        val backend = FakeBackend()
        val ok = call(backend, req("11", "open", JSONObject().put("url", "https://example.com/terms")))
        assertTrue(ok.getBoolean("ok"))
        assertEquals("https://example.com/terms", backend.openedUrl)
    }

    @Test
    fun crmRejectsAbsoluteUrlAndForeignHeaders() {
        assertFalse(call(FakeBackend(), req("12", "crmRequest", JSONObject()
            .put("method", "GET").put("path", "https://evil.example/plans"))).getBoolean("ok"))
        assertFalse(call(FakeBackend(), req("13", "crmRequest", JSONObject()
            .put("method", "GET").put("path", "/plans")
            .put("headers", JSONObject().put("cookie", "x")))).getBoolean("ok"))
        assertFalse(call(FakeBackend(), req("14", "crmRequest", JSONObject()
            .put("method", "PUT").put("path", "/plans"))).getBoolean("ok"))
    }

    @Test
    fun crmClampsTimeoutAndPassesThrough() {
        val backend = FakeBackend()
        val root = call(backend, req("15", "crmRequest", JSONObject()
            .put("method", "GET").put("path", "/plans")
            .put("headers", JSONObject().put("accept", "application/json"))
            .put("timeoutMs", 1000)))
        assertTrue(root.getBoolean("ok"))
        assertEquals(200, root.getJSONObject("result").getInt("status"))
        assertEquals(13_000, backend.lastCrm!!.timeoutMs)
    }

    @Test
    fun backendErrorMapsToBridgeCode() {
        val root = call(ThrowingBackend(), req("16", "connect"))
        assertFalse(root.getBoolean("ok"))
        assertEquals("FROZEN", root.getJSONObject("error").getString("code"))
    }

    @Test
    fun stateEventShape() = runBlocking {
        val json = BridgeDispatcher(FakeBackend()).stateEventJson()
        val root = JSONObject(json)
        assertEquals("state", root.getString("event"))
        assertEquals("disconnected", root.getJSONObject("payload").getString("status"))
    }

    // ── 商店（bridge@6）────────────────────────────────────

    @Test
    fun storeProductsValidatesAndPassesIds() {
        assertFalse(call(FakeBackend(), req("20", "storeProducts")).getBoolean("ok"))
        assertFalse(call(FakeBackend(), req("21", "storeProducts",
            JSONObject().put("productIds", JSONArray()))).getBoolean("ok"))
        assertFalse(call(FakeBackend(), req("22", "storeProducts",
            JSONObject().put("productIds", JSONArray().put(1)))).getBoolean("ok"))

        val backend = FakeBackend()
        val root = call(backend, req("23", "storeProducts",
            JSONObject().put("productIds", JSONArray().put("pro.monthly").put("pro.monthly"))))
        assertTrue(root.getBoolean("ok"))
        assertEquals(listOf("pro.monthly"), backend.lastProductIds)
        val product = root.getJSONObject("result").getJSONArray("products").getJSONObject(0)
        assertEquals("pro.monthly", product.getString("id"))
        assertEquals("月付", product.getString("title"))
        assertEquals("US$4.99", product.getString("displayPrice"))
        assertEquals("USD", product.getString("currency"))
    }

    @Test
    fun storePurchasePassesArgsAndEncodesPurchased() {
        val backend = FakeBackend()
        backend.purchaseResult = StorePurchaseResult.Purchased(
            platform = "google",
            productId = "pro.monthly",
            receipt = "purchase-token",
            transactionId = "GPA.1234",
        )
        val root = call(backend, req("24", "storePurchase", JSONObject()
            .put("productId", "pro.monthly").put("accountToken", "account-1")))
        assertTrue(root.getBoolean("ok"))
        assertEquals("pro.monthly" to "account-1", backend.lastPurchase)
        val result = root.getJSONObject("result")
        assertEquals("purchased", result.getString("status"))
        assertEquals("google", result.getString("platform"))
        assertEquals("purchase-token", result.getString("receipt"))
        assertEquals("GPA.1234", result.getString("transactionId"))
    }

    @Test
    fun storePurchaseCancelledHasOnlyStatus() {
        val root = call(FakeBackend(), req("25", "storePurchase", JSONObject()
            .put("productId", "pro.monthly").put("accountToken", "account-1")))
        val result = root.getJSONObject("result")
        assertEquals("cancelled", result.getString("status"))
        assertFalse(result.has("platform"))
        assertFalse(result.has("receipt"))
    }

    @Test
    fun storePurchaseRequiresProductAndAccountToken() {
        assertFalse(call(FakeBackend(), req("26", "storePurchase",
            JSONObject().put("accountToken", "account-1"))).getBoolean("ok"))
        assertFalse(call(FakeBackend(), req("27", "storePurchase",
            JSONObject().put("productId", "pro.monthly"))).getBoolean("ok"))
    }

    @Test
    fun storeFinishPassesTransactionId() {
        assertFalse(call(FakeBackend(), req("28", "storeFinish")).getBoolean("ok"))
        val backend = FakeBackend()
        val root = call(backend, req("29", "storeFinish",
            JSONObject().put("transactionId", "GPA.1234")))
        assertTrue(root.getBoolean("ok"))
        assertEquals("GPA.1234", backend.lastFinished)
    }

    @Test
    fun storePendingReturnsPurchases() {
        val backend = FakeBackend()
        backend.pendingPurchases = listOf(
            StorePendingPurchase("google", "pro.monthly", "purchase-token", "GPA.1234"),
        )
        val root = call(backend, req("30", "storePending"))
        val purchase = root.getJSONObject("result").getJSONArray("purchases").getJSONObject(0)
        assertEquals("google", purchase.getString("platform"))
        assertEquals("pro.monthly", purchase.getString("productId"))
        assertEquals("purchase-token", purchase.getString("receipt"))
        assertEquals("GPA.1234", purchase.getString("transactionId"))
    }

    @Test
    fun testLinePassesLineIdAndResult() {
        val backend = FakeBackend()
        val root = call(backend, req("31", "testLine", JSONObject().put("lineId", 7)))
        assertTrue(root.getBoolean("ok"))
        assertEquals(7, backend.lastTestLine)
        val result = root.getJSONObject("result")
        assertEquals("ok", result.getString("status"))
        assertEquals(50, result.getInt("latencyMs"))
        assertEquals(3, result.getInt("jitterMs"))
    }
}
