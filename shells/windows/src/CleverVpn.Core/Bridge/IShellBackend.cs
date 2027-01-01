namespace CleverVpn.Core.Bridge;

/// <summary>
/// 壳的能力面（kit 的真实实现是 App 里的 `KitBackend`；单测用假的实现）。
/// dispatcher 只依赖这个接口，所以方法参数校验 / 错误信封可以脱离 kit 测。
/// </summary>
public interface IShellBackend
{
    Task<CapabilitiesResult> CapabilitiesAsync();
    Task<AppInfoResult> AppInfoAsync();

    /// <summary>当前激活快照（只读 kit 状态，不触发 cf-api）。</summary>
    Task<ActivationResult> ActivationAsync();

    Task ActivateAsync(string key);
    Task DeactivateAsync();

    Task<IReadOnlyList<LineInfo>> LinesAsync(bool refresh);
    Task SetLineAsync(int id);
    Task<LineTestResult> TestLineAsync(int lineId);

    Task ConnectAsync();
    Task DisconnectAsync();

    Task<StateResult> StateAsync();

    Task<SettingsResult> SettingsAsync();
    Task SetProtocolAsync(string protocol);
    Task SetSplitAsync(SplitResult split);

    Task OpenAsync(string url);

    /// <summary>`base` 由壳持有（dist/manifest.json 的 crm.base），页面不能指定。</summary>
    Task<CrmResult> CrmRequestAsync(CrmRequest request);

    /// <summary>
    /// 商店内购（bridge@6）。没有商店渠道的壳返回空列表 / 抛错，但四个方法都必须在 bridge 上存在。
    /// </summary>
    Task<IReadOnlyList<StoreProductInfo>> StoreProductsAsync(IReadOnlyList<string> productIds);
    Task<StorePurchaseResult> StorePurchaseAsync(string productId, string accountToken);
    Task StoreFinishAsync(string transactionId);
    Task<IReadOnlyList<StorePendingPurchase>> StorePendingAsync();

    /// <summary>任何状态变化时触发；App 负责把它翻成 bridge 的 state 事件。</summary>
    event EventHandler? StateChanged;

    Task<IReadOnlyList<LogLineInfo>> LogsAsync(int limit);

    /// <summary>kit 产生新日志时触发；App 负责在 UI 线程投递 log 事件。</summary>
    event EventHandler<IReadOnlyList<LogLineInfo>>? LogsReceived;
}
