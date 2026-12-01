import CleverVpnKit
import NetworkExtension

/// NE 应用扩展的入口：kit 提供完整的 `CleverVpnPacketTunnelProvider`，这里只做子类接线。
/// iOS 不需要 `NEProvider.startSystemExtensionMode()`（那是 macOS 系统扩展的启动方式）。
final class PacketTunnelProvider: CleverVpnPacketTunnelProvider {}
