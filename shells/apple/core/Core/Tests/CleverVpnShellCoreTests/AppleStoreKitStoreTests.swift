import XCTest
@testable import CleverVpnShellCore

@MainActor
final class AppleStoreKitStoreTests: XCTestCase {
    func testPurchaseRejectsNonUUIDAccountToken() async {
        let store = AppleStoreKitStore()
        do {
            _ = try await store.purchase(productId: "pro.monthly", accountToken: "not-a-uuid")
            XCTFail("非 UUID accountToken 必须被拒绝")
        } catch let error as ShellError {
            XCTAssertEqual(error.kind.code, "INTERNAL")
            XCTAssertTrue(error.message.contains("accountToken"))
        } catch {
            XCTFail("应抛 ShellError，实际：\(error)")
        }
    }
}
