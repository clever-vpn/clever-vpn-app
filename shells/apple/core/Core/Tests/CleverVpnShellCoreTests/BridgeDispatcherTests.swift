import XCTest
@testable import CleverVpnShellCore

private final class FakeBackend: ShellBackend {
    var lastKey: String?
    var openedURL: String?
    var lastProtocol: String?
    var lastSplit: SplitResult?
    var lastLine: Int?
    var lastTestLine: Int?
    var lastCrm: CrmRequestInfo?
    var onLog: (([LogLineInfo]) -> Void)?
    var storeValue: Any = NSNull()
    var lastProductIds: [String]?
    var lastPurchase: (productId: String, accountToken: String)?
    var lastFinishedTransaction: String?
    var purchaseOutcome: StorePurchaseOutcome = .cancelled
    var pendingPurchases: [StorePendingPurchase] = []
    var activationResult: [String: Any] = ["activated": false, "key": NSNull()]

    func capabilities() async -> [String: Any] { ["bridge": "6", "platform": "macos", "store": storeValue] }
    func appInfo() async -> [String: Any] { ["version": "1.0.3", "build": "501"] }
    func activation() async -> [String: Any] { activationResult }
    func activate(key: String) async throws { lastKey = key }
    func deactivate() async throws {}
    func lines(refresh: Bool) async throws -> [LineInfo] {
        [LineInfo(id: 1, label: "香港 01", factor: 1, icon: "HK", iconKind: "flag", isDefault: true, hasRelay: true, hasUpstream: false)]
    }
    func setLine(id: Int) async throws { lastLine = id }
    func testLine(lineId: Int) async throws -> LineTestInfo {
        lastTestLine = lineId
        return LineTestInfo(line: lineId, status: "ok", latencyMs: 50, jitterMs: 3, downloadMbps: 10.0, testedAt: 1)
    }
    func connect() async throws {}
    func disconnect() async throws {}
    func state() async throws -> StateResult {
        StateResult(status: "disconnected", errorCode: nil, errorMessage: nil, since: nil, line: nil, bytesIn: 0, bytesOut: 0, activated: false)
    }
    func settings() async throws -> SettingsResult {
        SettingsResult(protocolName: "auto", split: .defaultSplit())
    }
    func setProtocol(_ protocolName: String) async throws { lastProtocol = protocolName }
    func setSplit(_ split: SplitResult) async throws { lastSplit = split }
    func open(url: String) async throws { openedURL = url }
    func crmRequest(_ request: CrmRequestInfo) async throws -> CrmResultInfo {
        lastCrm = request
        return CrmResultInfo(status: 200, body: "{}")
    }
    func logs(limit: Int) async -> [LogLineInfo] {
        [LogLineInfo(time: 1, level: "info", message: "mock")]
    }
    func storeProducts(productIds: [String]) async throws -> [StoreProductInfo] {
        lastProductIds = productIds
        return [StoreProductInfo(id: "pro.monthly", title: "月付", displayPrice: "$4.99", currency: "USD")]
    }
    func storePurchase(productId: String, accountToken: String) async throws -> StorePurchaseOutcome {
        lastPurchase = (productId, accountToken)
        return purchaseOutcome
    }
    func storeFinish(transactionId: String) async throws { lastFinishedTransaction = transactionId }
    func storePending() async throws -> [StorePendingPurchase] { pendingPurchases }
}

private final class ThrowingBackend: ShellBackend {
    var onLog: (([LogLineInfo]) -> Void)?
    func logs(limit: Int) async -> [LogLineInfo] { [] }
    func capabilities() async -> [String: Any] { [:] }
    func appInfo() async -> [String: Any] { [:] }
    func activation() async -> [String: Any] { ["activated": false, "key": NSNull()] }
    func activate(key: String) async throws {}
    func deactivate() async throws {}
    func lines(refresh: Bool) async throws -> [LineInfo] { [] }
    func setLine(id: Int) async throws {}
    func testLine(lineId: Int) async throws -> LineTestInfo {
        LineTestInfo(line: lineId, status: "ok", latencyMs: nil, jitterMs: nil, downloadMbps: nil, testedAt: 0)
    }
    func connect() async throws { throw ShellError(.frozen, "account frozen") }
    func disconnect() async throws {}
    func state() async throws -> StateResult { StateResult(status: "disconnected", errorCode: nil, errorMessage: nil, since: nil, line: nil, bytesIn: 0, bytesOut: 0, activated: false) }
    func settings() async throws -> SettingsResult { SettingsResult(protocolName: "auto", split: .defaultSplit()) }
    func setProtocol(_ protocolName: String) async throws {}
    func setSplit(_ split: SplitResult) async throws {}
    func open(url: String) async throws {}
    func crmRequest(_ request: CrmRequestInfo) async throws -> CrmResultInfo { CrmResultInfo(status: 200, body: "{}") }
    func storeProducts(productIds: [String]) async throws -> [StoreProductInfo] { [] }
    func storePurchase(productId: String, accountToken: String) async throws -> StorePurchaseOutcome { .cancelled }
    func storeFinish(transactionId: String) async throws {}
    func storePending() async throws -> [StorePendingPurchase] { [] }
}

private func call(_ backend: ShellBackend, _ json: String) async throws -> [String: Any] {
    let response = await BridgeDispatcher(backend: backend).handle(json)
    return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
}

private func req(_ id: String, _ method: String, _ args: [String: Any]? = nil) -> String {
    let object: [String: Any] = ["id": id, "method": method, "args": args ?? NSNull()]
    let data = try! JSONSerialization.data(withJSONObject: object)
    return String(data: data, encoding: .utf8)!
}

@MainActor
final class BridgeDispatcherTests: XCTestCase {
    func testMethodsAreThe22ContractMethods() {
        XCTAssertEqual(BridgeDispatcher.methods.count, 22)
        XCTAssertEqual(BridgeDispatcher.methods, [
            "capabilities", "activate", "deactivate", "lines", "setLine", "testLine", "connect",
            "disconnect", "state", "settings", "setProtocol", "setSplit", "open", "on",
            "crmRequest", "logs", "appInfo", "storeProducts", "storePurchase", "storeFinish",
            "storePending", "activation",
        ])
    }

    func testActivationReturnsCurrentKeySnapshot() async throws {
        let backend = FakeBackend()
        backend.activationResult = ["activated": true, "key": "ACT-KEY-MUST-NOT-RENDER"]
        let root = try await call(backend, req("20", "activation"))
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["activated"] as? Bool, true)
        XCTAssertEqual(result["key"] as? String, "ACT-KEY-MUST-NOT-RENDER")
    }

    func testEchoesIdAndWrapsResult() async throws {
        let root = try await call(FakeBackend(), req("17", "capabilities"))
        XCTAssertEqual(root["id"] as? String, "17")
        XCTAssertEqual(root["ok"] as? Bool, true)
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["bridge"] as? String, "6")
        XCTAssertEqual(result["platform"] as? String, "macos")
        XCTAssertTrue(result["store"] is NSNull)
    }

    func testCapabilitiesReportsStoreChannel() async throws {
        let backend = FakeBackend()
        backend.storeValue = "apple"
        let root = try await call(backend, req("19", "capabilities"))
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["store"] as? String, "apple")
    }

    func testUnknownMethodIsRejected() async throws {
        let root = try await call(FakeBackend(), req("2", "readFile"))
        XCTAssertEqual(root["ok"] as? Bool, false)
        let error = try XCTUnwrap(root["error"] as? [String: Any])
        XCTAssertEqual(error["code"] as? String, "INTERNAL")
    }

    func testActivateRequiresKey() async throws {
        let root = try await call(FakeBackend(), req("3", "activate", ["key": ""]))
        XCTAssertEqual(root["ok"] as? Bool, false)
    }

    func testSetLineRequiresInteger() async throws {
        let bad = try await call(FakeBackend(), req("4", "setLine", ["id": "2"]))
        XCTAssertEqual(bad["ok"] as? Bool, false)
        let backend = FakeBackend()
        let ok = try await call(backend, req("5", "setLine", ["id": 2]))
        XCTAssertEqual(ok["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastLine, 2)
    }

    func testLinesPassesRefresh() async throws {
        let root = try await call(FakeBackend(), req("6", "lines", ["refresh": true]))
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        let lines = try XCTUnwrap(result["lines"] as? [[String: Any]])
        XCTAssertEqual(lines.count, 1)
        XCTAssertEqual(lines[0]["icon"] as? String, "HK")
    }

    func testSetSplitNormalizesEmptyRegion() async throws {
        let backend = FakeBackend()
        let split: [String: Any] = [
            "region": ["enable": true, "code": ""],
            "ip": ["enable": false, "ip_cidr": [String]()],
            "domain": ["enable": false, "domain": [String](), "domain_suffix": [String](), "domain_regex": [String]()],
        ]
        let root = try await call(backend, req("7", "setSplit", ["split": split]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastSplit?.regionCode, "cn")
    }

    func testSetProtocolOnlySixValues() async throws {
        let bad = try await call(FakeBackend(), req("8", "setProtocol", ["protocol": "wireguard"]))
        XCTAssertEqual(bad["ok"] as? Bool, false)
        let backend = FakeBackend()
        let ok = try await call(backend, req("9", "setProtocol", ["protocol": "tcpFast"]))
        XCTAssertEqual(ok["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastProtocol, "tcpFast")
    }

    func testOpenOnlyHttps() async throws {
        let bad = try await call(FakeBackend(), req("10", "open", ["url": "http://example.com"]))
        XCTAssertEqual(bad["ok"] as? Bool, false)
        let backend = FakeBackend()
        let ok = try await call(backend, req("11", "open", ["url": "https://example.com/terms"]))
        XCTAssertEqual(ok["ok"] as? Bool, true)
        XCTAssertEqual(backend.openedURL, "https://example.com/terms")
    }

    func testCrmRejectsAbsoluteURLAndForeignHeaders() async throws {
        let absolute = try await call(FakeBackend(), req("12", "crmRequest", ["method": "GET", "path": "https://evil.example/plans"]))
        XCTAssertEqual(absolute["ok"] as? Bool, false)
        let header = try await call(FakeBackend(), req("13", "crmRequest", ["method": "GET", "path": "/plans", "headers": ["cookie": "x"]]))
        XCTAssertEqual(header["ok"] as? Bool, false)
        let put = try await call(FakeBackend(), req("14", "crmRequest", ["method": "PUT", "path": "/plans"]))
        XCTAssertEqual(put["ok"] as? Bool, false)
    }

    func testCrmClampsTimeoutAndPassesThrough() async throws {
        let backend = FakeBackend()
        let root = try await call(backend, req("15", "crmRequest", [
            "method": "GET", "path": "/plans", "headers": ["accept": "application/json"], "timeoutMs": 1000,
        ]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual((root["result"] as? [String: Any])?["status"] as? Int, 200)
        XCTAssertEqual(backend.lastCrm?.timeoutMs, 13_000)
    }

    func testBackendErrorMapsToBridgeCode() async throws {
        let root = try await call(ThrowingBackend(), req("16", "connect"))
        XCTAssertEqual(root["ok"] as? Bool, false)
        XCTAssertEqual((root["error"] as? [String: Any])?["code"] as? String, "FROZEN")
    }

    func testStateEventShape() async throws {
        let json = try await BridgeDispatcher(backend: FakeBackend()).stateEventJson()
        let root = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any])
        XCTAssertEqual(root["event"] as? String, "state")
        XCTAssertEqual((root["payload"] as? [String: Any])?["status"] as? String, "disconnected")
    }

    // MARK: - 商店（bridge@6）

    func testStoreProductsValidatesAndPassesIds() async throws {
        let missing = try await call(FakeBackend(), req("20", "storeProducts"))
        XCTAssertEqual(missing["ok"] as? Bool, false)
        let empty = try await call(FakeBackend(), req("21", "storeProducts", ["productIds": [String]()]))
        XCTAssertEqual(empty["ok"] as? Bool, false)
        let wrongType = try await call(FakeBackend(), req("22", "storeProducts", ["productIds": [1]]))
        XCTAssertEqual(wrongType["ok"] as? Bool, false)

        let backend = FakeBackend()
        let root = try await call(backend, req("23", "storeProducts", ["productIds": ["pro.monthly", "pro.monthly"]]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastProductIds, ["pro.monthly"])
        let products = try XCTUnwrap((root["result"] as? [String: Any])?["products"] as? [[String: Any]])
        XCTAssertEqual(products.count, 1)
        XCTAssertEqual(products[0]["displayPrice"] as? String, "$4.99")
        XCTAssertEqual(products[0]["currency"] as? String, "USD")
        XCTAssertEqual(products[0]["title"] as? String, "月付")
    }

    func testStorePurchasePassesArgsAndEncodesPurchased() async throws {
        let backend = FakeBackend()
        backend.purchaseOutcome = .purchased(
            platform: .apple,
            productId: "pro.monthly",
            receipt: "jws",
            transactionId: "2000000123"
        )
        let root = try await call(backend, req("24", "storePurchase", [
            "productId": "pro.monthly", "accountToken": "6F9619FF-8B86-D011-B42D-00C04FC964FF",
        ]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastPurchase?.productId, "pro.monthly")
        XCTAssertEqual(backend.lastPurchase?.accountToken, "6F9619FF-8B86-D011-B42D-00C04FC964FF")
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["status"] as? String, "purchased")
        XCTAssertEqual(result["platform"] as? String, "apple")
        XCTAssertEqual(result["receipt"] as? String, "jws")
        XCTAssertEqual(result["transactionId"] as? String, "2000000123")
    }

    func testStorePurchaseCancelledHasOnlyStatus() async throws {
        let root = try await call(FakeBackend(), req("25", "storePurchase", [
            "productId": "pro.monthly", "accountToken": "token",
        ]))
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["status"] as? String, "cancelled")
        XCTAssertNil(result["platform"])
        XCTAssertNil(result["receipt"])
    }

    func testStorePurchaseRequiresProductAndAccountToken() async throws {
        let noProduct = try await call(FakeBackend(), req("26", "storePurchase", ["accountToken": "token"]))
        XCTAssertEqual(noProduct["ok"] as? Bool, false)
        let noToken = try await call(FakeBackend(), req("27", "storePurchase", ["productId": "pro.monthly"]))
        XCTAssertEqual(noToken["ok"] as? Bool, false)
    }

    func testStoreFinishPassesTransactionId() async throws {
        let missing = try await call(FakeBackend(), req("28", "storeFinish"))
        XCTAssertEqual(missing["ok"] as? Bool, false)
        let backend = FakeBackend()
        let root = try await call(backend, req("29", "storeFinish", ["transactionId": "2000000123"]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastFinishedTransaction, "2000000123")
    }

    func testStorePendingReturnsPurchases() async throws {
        let backend = FakeBackend()
        backend.pendingPurchases = [
            StorePendingPurchase(platform: .apple, productId: "pro.monthly", receipt: "jws", transactionId: "1"),
        ]
        let root = try await call(backend, req("30", "storePending"))
        let purchases = try XCTUnwrap((root["result"] as? [String: Any])?["purchases"] as? [[String: Any]])
        XCTAssertEqual(purchases.count, 1)
        XCTAssertEqual(purchases[0]["platform"] as? String, "apple")
        XCTAssertEqual(purchases[0]["productId"] as? String, "pro.monthly")
        XCTAssertEqual(purchases[0]["receipt"] as? String, "jws")
        XCTAssertEqual(purchases[0]["transactionId"] as? String, "1")
    }

    func testLinePassesLineIdAndResult() async throws {
        let backend = FakeBackend()
        let root = try await call(backend, req("31", "testLine", ["lineId": 7]))
        XCTAssertEqual(root["ok"] as? Bool, true)
        XCTAssertEqual(backend.lastTestLine, 7)
        let result = try XCTUnwrap(root["result"] as? [String: Any])
        XCTAssertEqual(result["status"] as? String, "ok")
        XCTAssertEqual(result["latencyMs"] as? Int, 50)
    }
}
