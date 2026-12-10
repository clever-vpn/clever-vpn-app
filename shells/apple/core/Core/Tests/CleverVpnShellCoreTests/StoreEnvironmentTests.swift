import XCTest
@testable import CleverVpnShellCore

final class StoreEnvironmentTests: XCTestCase {
    private var tempDir: URL!

    override func setUpWithError() throws {
        tempDir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        if let tempDir { try? FileManager.default.removeItem(at: tempDir) }
    }

    func testIOSIsAlwaysApple() {
        XCTAssertEqual(
            StoreEnvironment.detectAppleChannel(isIOS: true, isDirectBuild: false, receiptURL: nil),
            .apple
        )
        // iOS 的产品线永远不会带 DIRECT；即使误传，iOS 分支也先返回 apple。
        XCTAssertEqual(
            StoreEnvironment.detectAppleChannel(isIOS: true, isDirectBuild: true, receiptURL: nil),
            .apple
        )
    }

    func testDirectBuildIsNeverAStore() throws {
        let receipt = try writeReceipt()
        XCTAssertNil(StoreEnvironment.detectAppleChannel(isIOS: false, isDirectBuild: true, receiptURL: receipt))
    }

    func testMacAppStoreNeedsAnExistingMASReceipt() throws {
        let receipt = try writeReceipt()
        XCTAssertEqual(
            StoreEnvironment.detectAppleChannel(isIOS: false, isDirectBuild: false, receiptURL: receipt),
            .apple
        )

        try FileManager.default.removeItem(at: receipt)
        XCTAssertNil(
            StoreEnvironment.detectAppleChannel(isIOS: false, isDirectBuild: false, receiptURL: receipt),
            "本地 unsigned MAS 只有路径、没有 receipt 文件，不能冒充商店"
        )
        XCTAssertNil(StoreEnvironment.detectAppleChannel(isIOS: false, isDirectBuild: false, receiptURL: nil))
    }

    func testReceiptOutsideMASPathIsIgnored() throws {
        let file = tempDir.appendingPathComponent("receipt")
        try Data("receipt".utf8).write(to: file)
        XCTAssertNil(StoreEnvironment.detectAppleChannel(isIOS: false, isDirectBuild: false, receiptURL: file))
    }

    private func writeReceipt() throws -> URL {
        let receipt = tempDir.appendingPathComponent("Contents/_MASReceipt/receipt")
        try FileManager.default.createDirectory(
            at: receipt.deletingLastPathComponent(),
            withIntermediateDirectories: true
        )
        try Data("receipt".utf8).write(to: receipt)
        return receipt
    }
}
