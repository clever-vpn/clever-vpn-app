using System.Text.Json;
using CleverVpn.Core.Bridge;
using Xunit;

namespace CleverVpn.Core.Tests;

public sealed class BridgeDispatcherTests
{
    private sealed class FakeBackend : IShellBackend
    {
        public CrmRequest? LastCrm;
        public string? OpenedUrl;
        public string? LastProtocol;
        public SplitResult? LastSplit;
        public int? LastLine;
        public int? LastTestLine;
        public IReadOnlyList<string>? LastProductIds;
        public (string ProductId, string AccountToken)? LastPurchase;
        public string? LastFinished;
        public ActivationResult Activation = new ActivationResult(false, null);
        public StorePurchaseResult Purchase = StorePurchaseResult.Cancelled();
        public IReadOnlyList<StorePendingPurchase> Pending = Array.Empty<StorePendingPurchase>();

        public event EventHandler? StateChanged;
        public event EventHandler<IReadOnlyList<LogLineInfo>>? LogsReceived;

        public Task<CapabilitiesResult> CapabilitiesAsync() => Task.FromResult(new CapabilitiesResult("6", "windows", null));
        public Task<AppInfoResult> AppInfoAsync() => Task.FromResult(new AppInfoResult("1.0.3", "501"));
        public Task<ActivationResult> ActivationAsync() => Task.FromResult(Activation);
        public Task ActivateAsync(string key) => Task.CompletedTask;
        public Task DeactivateAsync() => Task.CompletedTask;
        public Task<IReadOnlyList<LineInfo>> LinesAsync(bool refresh) =>
            Task.FromResult<IReadOnlyList<LineInfo>>(new[] { new LineInfo(1, "香港 01", 1, "HK", "flag", true, true, false) });
        public Task SetLineAsync(int id) { LastLine = id; return Task.CompletedTask; }
        public Task<LineTestResult> TestLineAsync(int lineId)
        {
            LastTestLine = lineId;
            return Task.FromResult(new LineTestResult(lineId, "ok", 50, 3, 10.0, 1));
        }
        public Task ConnectAsync() => Task.CompletedTask;
        public Task DisconnectAsync() => Task.CompletedTask;
        public Task<StateResult> StateAsync() =>
            Task.FromResult(new StateResult("disconnected", null, null, null, 0, 0, false));
        public Task<SettingsResult> SettingsAsync() =>
            Task.FromResult(new SettingsResult("auto", new SplitResult(
                new RegionRule(true, "CN"),
                new IpRule(false, Array.Empty<string>()),
                new DomainRule(false, Array.Empty<string>(), Array.Empty<string>(), Array.Empty<string>()))));
        public Task SetProtocolAsync(string protocol) { LastProtocol = protocol; return Task.CompletedTask; }
        public Task SetSplitAsync(SplitResult split) { LastSplit = split; return Task.CompletedTask; }
        public Task OpenAsync(string url) { OpenedUrl = url; return Task.CompletedTask; }
        public Task<CrmResult> CrmRequestAsync(CrmRequest request) { LastCrm = request; return Task.FromResult(new CrmResult(200, "{}")); }
        public Task<IReadOnlyList<LogLineInfo>> LogsAsync(int limit) =>
            Task.FromResult<IReadOnlyList<LogLineInfo>>(new[] { new LogLineInfo(1, "info", "mock") });

        public Task<IReadOnlyList<StoreProductInfo>> StoreProductsAsync(IReadOnlyList<string> productIds)
        {
            LastProductIds = productIds;
            return Task.FromResult<IReadOnlyList<StoreProductInfo>>(
                new[] { new StoreProductInfo("pro.monthly", "月付", "$4.99", "USD") });
        }

        public Task<StorePurchaseResult> StorePurchaseAsync(string productId, string accountToken)
        {
            LastPurchase = (productId, accountToken);
            return Task.FromResult(Purchase);
        }

        public Task StoreFinishAsync(string transactionId)
        {
            LastFinished = transactionId;
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<StorePendingPurchase>> StorePendingAsync() => Task.FromResult(Pending);

        public void Raise() => StateChanged?.Invoke(this, EventArgs.Empty);
    }

    private static async Task<(JsonElement root, FakeBackend backend)> Call(string json)
    {
        var backend = new FakeBackend();
        var dispatcher = new BridgeDispatcher(backend);
        var response = await dispatcher.HandleAsync(json);
        return (JsonDocument.Parse(response).RootElement, backend);
    }

    private static string Req(string id, string method, object? args = null) =>
        JsonSerializer.Serialize(new { id, method, args });

    [Fact]
    public void Methods_is_the_22_method_whitelist()
    {
        Assert.Equal(22, BridgeDispatcher.Methods.Length);
        Assert.Equal(
            new[]
            {
                "capabilities", "activate", "deactivate", "lines", "setLine", "testLine", "connect",
                "disconnect", "state", "settings", "setProtocol", "setSplit", "open", "on",
                "crmRequest", "logs", "appInfo", "storeProducts", "storePurchase", "storeFinish",
                "storePending", "activation",
            },
            BridgeDispatcher.Methods);
    }

    [Fact]
    public async Task Activation_returns_current_key_snapshot()
    {
        var backend = new FakeBackend { Activation = new ActivationResult(true, "ACT-KEY-MUST-NOT-RENDER") };
        var dispatcher = new BridgeDispatcher(backend);
        using var doc = JsonDocument.Parse(await dispatcher.HandleAsync(Req("20", "activation")));
        var result = doc.RootElement.GetProperty("result");
        Assert.True(result.GetProperty("activated").GetBoolean());
        Assert.Equal("ACT-KEY-MUST-NOT-RENDER", result.GetProperty("key").GetString());
    }

    [Fact]
    public async Task Echoes_id_and_wraps_result()
    {
        var (root, _) = await Call(Req("17", "capabilities"));
        Assert.Equal("17", root.GetProperty("id").GetString());
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("6", root.GetProperty("result").GetProperty("bridge").GetString());
        Assert.Equal("windows", root.GetProperty("result").GetProperty("platform").GetString());
        Assert.Equal(JsonValueKind.Null, root.GetProperty("result").GetProperty("store").ValueKind);
    }

    [Fact]
    public async Task State_uses_camelCase_contract_fields()
    {
        var (root, _) = await Call(Req("1", "state"));
        var result = root.GetProperty("result");
        Assert.Equal("disconnected", result.GetProperty("status").GetString());
        Assert.True(result.TryGetProperty("bytesIn", out _));
        Assert.True(result.TryGetProperty("bytesOut", out _));
        Assert.True(result.TryGetProperty("activated", out _));
    }

    [Fact]
    public async Task AppInfo_returns_version_and_build()
    {
        var (root, _) = await Call(Req("18", "appInfo"));
        Assert.True(root.GetProperty("ok").GetBoolean());
        var result = root.GetProperty("result");
        Assert.Equal("1.0.3", result.GetProperty("version").GetString());
        Assert.Equal("501", result.GetProperty("build").GetString());
    }

    [Fact]
    public async Task Unknown_method_is_rejected_with_INTERNAL()
    {
        var (root, _) = await Call(Req("2", "readFile"));
        Assert.False(root.GetProperty("ok").GetBoolean());
        Assert.Equal("INTERNAL", root.GetProperty("error").GetProperty("code").GetString());
        Assert.Contains("未知方法", root.GetProperty("error").GetProperty("message").GetString());
    }

    [Fact]
    public async Task Activate_requires_key()
    {
        var (root, _) = await Call(Req("3", "activate", new { key = "" }));
        Assert.False(root.GetProperty("ok").GetBoolean());
        Assert.Equal("INTERNAL", root.GetProperty("error").GetProperty("code").GetString());
    }

    [Fact]
    public async Task SetLine_requires_integer_id()
    {
        var (root, _) = await Call(Req("4", "setLine", new { id = "2" }));
        Assert.False(root.GetProperty("ok").GetBoolean());
        Assert.Equal("INTERNAL", root.GetProperty("error").GetProperty("code").GetString());

        var (ok, backend) = await Call(Req("5", "setLine", new { id = 2 }));
        Assert.True(ok.GetProperty("ok").GetBoolean());
        Assert.Equal(2, backend.LastLine);
    }

    [Fact]
    public async Task Lines_passes_refresh_flag()
    {
        var (root, _) = await Call(Req("6", "lines", new { refresh = true }));
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal(1, root.GetProperty("result").GetProperty("lines").GetArrayLength());
        Assert.Equal("HK", root.GetProperty("result").GetProperty("lines")[0].GetProperty("icon").GetString());
    }

    [Fact]
    public async Task SetSplit_normalizes_empty_region_code()
    {
        var split = new
        {
            region = new { enable = true, code = "" },
            ip = new { enable = false, ip_cidr = Array.Empty<string>() },
            domain = new { enable = false, domain = Array.Empty<string>(), domain_suffix = Array.Empty<string>(), domain_regex = Array.Empty<string>() },
        };
        var (root, backend) = await Call(Req("7", "setSplit", new { split }));
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("CN", backend.LastSplit!.Region.Code);
    }

    [Fact]
    public async Task SetProtocol_only_accepts_the_six_values()
    {
        var (bad, _) = await Call(Req("8", "setProtocol", new { protocol = "wireguard" }));
        Assert.False(bad.GetProperty("ok").GetBoolean());

        var (ok, backend) = await Call(Req("9", "setProtocol", new { protocol = "tcpFast" }));
        Assert.True(ok.GetProperty("ok").GetBoolean());
        Assert.Equal("tcpFast", backend.LastProtocol);
    }

    [Fact]
    public async Task Open_only_accepts_https()
    {
        var (bad, _) = await Call(Req("10", "open", new { url = "http://example.com" }));
        Assert.False(bad.GetProperty("ok").GetBoolean());

        var (ok, backend) = await Call(Req("11", "open", new { url = "https://example.com/terms" }));
        Assert.True(ok.GetProperty("ok").GetBoolean());
        Assert.StartsWith("https://example.com/terms", backend.OpenedUrl);
    }

    [Fact]
    public async Task CrmRequest_rejects_absolute_url_and_foreign_headers()
    {
        var (absolute, _) = await Call(Req("12", "crmRequest", new { method = "GET", path = "https://evil.example/plans" }));
        Assert.False(absolute.GetProperty("ok").GetBoolean());

        var (header, _) = await Call(Req("13", "crmRequest", new { method = "GET", path = "/plans", headers = new { cookie = "x" } }));
        Assert.False(header.GetProperty("ok").GetBoolean());

        var (put, _) = await Call(Req("14", "crmRequest", new { method = "PUT", path = "/plans" }));
        Assert.False(put.GetProperty("ok").GetBoolean());
    }

    [Fact]
    public async Task CrmRequest_passes_through_and_clamps_timeout()
    {
        var (root, backend) = await Call(Req("15", "crmRequest", new
        {
            method = "GET",
            path = "/plans",
            headers = new { accept = "application/json" },
            timeoutMs = 1000,
        }));
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal(200, root.GetProperty("result").GetProperty("status").GetInt32());
        Assert.Equal(13_000, backend.LastCrm!.TimeoutMs);
    }

    [Fact]
    public async Task Backend_shell_error_maps_to_bridge_code()
    {
        var backend = new ThrowingBackend(ShellErrorKind.Frozen, "account frozen");
        var response = await new BridgeDispatcher(backend).HandleAsync(Req("16", "connect"));
        var root = JsonDocument.Parse(response).RootElement;
        Assert.False(root.GetProperty("ok").GetBoolean());
        Assert.Equal("FROZEN", root.GetProperty("error").GetProperty("code").GetString());
    }

    [Fact]
    public async Task StateEvent_is_shaped_as_event_payload()
    {
        var backend = new FakeBackend();
        var json = await new BridgeDispatcher(backend).StateEventJsonAsync();
        var root = JsonDocument.Parse(json).RootElement;
        Assert.Equal("state", root.GetProperty("event").GetString());
        Assert.Equal("disconnected", root.GetProperty("payload").GetProperty("status").GetString());
    }

    // ── 商店（bridge@6）────────────────────────────────────

    [Fact]
    public async Task StoreProducts_validates_and_passes_ids()
    {
        var (missing, _) = await Call(Req("20", "storeProducts"));
        Assert.False(missing.GetProperty("ok").GetBoolean());

        var (empty, _) = await Call(Req("21", "storeProducts", new { productIds = Array.Empty<string>() }));
        Assert.False(empty.GetProperty("ok").GetBoolean());

        var (wrongType, _) = await Call(Req("22", "storeProducts", new { productIds = new[] { 1 } }));
        Assert.False(wrongType.GetProperty("ok").GetBoolean());

        var (root, backend) = await Call(Req("23", "storeProducts", new { productIds = new[] { "pro.monthly", "pro.monthly" } }));
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Single(backend.LastProductIds!);
        Assert.Equal("pro.monthly", backend.LastProductIds![0]);
        var product = root.GetProperty("result").GetProperty("products")[0];
        Assert.Equal("pro.monthly", product.GetProperty("id").GetString());
        Assert.Equal("月付", product.GetProperty("title").GetString());
        Assert.Equal("$4.99", product.GetProperty("displayPrice").GetString());
        Assert.Equal("USD", product.GetProperty("currency").GetString());
    }

    [Fact]
    public async Task StorePurchase_passes_args_and_encodes_purchased()
    {
        var backend = new FakeBackend
        {
            Purchase = StorePurchaseResult.Purchased("apple", "pro.monthly", "jws", "2000000123"),
        };
        var response = await new BridgeDispatcher(backend).HandleAsync(
            Req("24", "storePurchase", new { productId = "pro.monthly", accountToken = "token-1" }));
        var root = JsonDocument.Parse(response).RootElement;
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("pro.monthly", backend.LastPurchase?.ProductId);
        Assert.Equal("token-1", backend.LastPurchase?.AccountToken);
        var result = root.GetProperty("result");
        Assert.Equal("purchased", result.GetProperty("status").GetString());
        Assert.Equal("apple", result.GetProperty("platform").GetString());
        Assert.Equal("jws", result.GetProperty("receipt").GetString());
        Assert.Equal("2000000123", result.GetProperty("transactionId").GetString());
    }

    [Fact]
    public async Task StorePurchase_cancelled_has_only_status()
    {
        var (root, _) = await Call(Req("25", "storePurchase", new { productId = "pro.monthly", accountToken = "token-1" }));
        var result = root.GetProperty("result");
        Assert.Equal("cancelled", result.GetProperty("status").GetString());
        Assert.False(result.TryGetProperty("platform", out _));
        Assert.False(result.TryGetProperty("receipt", out _));
    }

    [Fact]
    public async Task StorePurchase_requires_product_and_account_token()
    {
        var (noProduct, _) = await Call(Req("26", "storePurchase", new { accountToken = "token-1" }));
        Assert.False(noProduct.GetProperty("ok").GetBoolean());

        var (noToken, _) = await Call(Req("27", "storePurchase", new { productId = "pro.monthly" }));
        Assert.False(noToken.GetProperty("ok").GetBoolean());
    }

    [Fact]
    public async Task StoreFinish_passes_transaction_id()
    {
        var (missing, _) = await Call(Req("28", "storeFinish"));
        Assert.False(missing.GetProperty("ok").GetBoolean());

        var (root, backend) = await Call(Req("29", "storeFinish", new { transactionId = "2000000123" }));
        Assert.True(root.GetProperty("ok").GetBoolean());
        Assert.Equal("2000000123", backend.LastFinished);
    }

    [Fact]
    public async Task StorePending_returns_purchases()
    {
        var backend = new FakeBackend
        {
            Pending = new[] { new StorePendingPurchase("apple", "pro.monthly", "jws", "1") },
        };
        var response = await new BridgeDispatcher(backend).HandleAsync(Req("30", "storePending"));
        var root = JsonDocument.Parse(response).RootElement;
        var purchase = root.GetProperty("result").GetProperty("purchases")[0];
        Assert.Equal("apple", purchase.GetProperty("platform").GetString());
        Assert.Equal("pro.monthly", purchase.GetProperty("productId").GetString());
        Assert.Equal("jws", purchase.GetProperty("receipt").GetString());
        Assert.Equal("1", purchase.GetProperty("transactionId").GetString());
    }

    private sealed class ThrowingBackend : FakeBackendBase
    {
        private readonly ShellErrorKind _kind;
        private readonly string _message;

        public ThrowingBackend(ShellErrorKind kind, string message)
        {
            _kind = kind;
            _message = message;
        }

        public override Task ConnectAsync() => throw new ShellException(_kind, _message);
    }

    private abstract class FakeBackendBase : IShellBackend
    {
        public event EventHandler? StateChanged;
        public event EventHandler<IReadOnlyList<LogLineInfo>>? LogsReceived;
        protected void Raise() => StateChanged?.Invoke(this, EventArgs.Empty);
        public virtual Task<CapabilitiesResult> CapabilitiesAsync() => Task.FromResult(new CapabilitiesResult("6", "windows", null));
        public virtual Task<AppInfoResult> AppInfoAsync() => Task.FromResult(new AppInfoResult("1.0.3", "501"));
        public virtual Task<ActivationResult> ActivationAsync() => Task.FromResult(new ActivationResult(false, null));
        public virtual Task ActivateAsync(string key) => Task.CompletedTask;
        public virtual Task DeactivateAsync() => Task.CompletedTask;
        public virtual Task<IReadOnlyList<LineInfo>> LinesAsync(bool refresh) => Task.FromResult<IReadOnlyList<LineInfo>>(Array.Empty<LineInfo>());
        public virtual Task SetLineAsync(int id) => Task.CompletedTask;
        public virtual Task<LineTestResult> TestLineAsync(int lineId) => Task.FromResult(new LineTestResult(lineId, "ok", 1, 1, 1.0, 1));
        public virtual Task ConnectAsync() => Task.CompletedTask;
        public virtual Task DisconnectAsync() => Task.CompletedTask;
        public virtual Task<StateResult> StateAsync() => Task.FromResult(new StateResult("disconnected", null, null, null, 0, 0, false));
        public virtual Task<SettingsResult> SettingsAsync() => throw new NotSupportedException();
        public virtual Task SetProtocolAsync(string protocol) => Task.CompletedTask;
        public virtual Task SetSplitAsync(SplitResult split) => Task.CompletedTask;
        public virtual Task OpenAsync(string url) => Task.CompletedTask;
        public virtual Task<CrmResult> CrmRequestAsync(CrmRequest request) => Task.FromResult(new CrmResult(200, "{}"));
        public virtual Task<IReadOnlyList<LogLineInfo>> LogsAsync(int limit) => Task.FromResult<IReadOnlyList<LogLineInfo>>(Array.Empty<LogLineInfo>());
        public virtual Task<IReadOnlyList<StoreProductInfo>> StoreProductsAsync(IReadOnlyList<string> productIds) =>
            Task.FromResult<IReadOnlyList<StoreProductInfo>>(Array.Empty<StoreProductInfo>());
        public virtual Task<StorePurchaseResult> StorePurchaseAsync(string productId, string accountToken) =>
            Task.FromResult(StorePurchaseResult.Cancelled());
        public virtual Task StoreFinishAsync(string transactionId) => Task.CompletedTask;
        public virtual Task<IReadOnlyList<StorePendingPurchase>> StorePendingAsync() =>
            Task.FromResult<IReadOnlyList<StorePendingPurchase>>(Array.Empty<StorePendingPurchase>());
    }
}

public sealed class KitErrorCodesTests
{
    [Theory]
    [InlineData(2, ShellErrorKind.Frozen)]
    [InlineData(6, ShellErrorKind.Expired)]
    [InlineData(10, ShellErrorKind.Network)]
    [InlineData(11, ShellErrorKind.Network)]
    [InlineData(12, ShellErrorKind.Network)]
    [InlineData(0, ShellErrorKind.Internal)]
    [InlineData(3, ShellErrorKind.Internal)]
    public void Maps_kit_api_codes_to_shell_kinds(int code, ShellErrorKind expected)
    {
        Assert.Equal(expected, KitErrorCodes.FromApiCode(code));
    }

    [Fact]
    public void Bridge_codes_are_the_five_contract_values()
    {
        Assert.Equal("EXPIRED", BridgeErrors.Code(ShellErrorKind.Expired));
        Assert.Equal("FROZEN", BridgeErrors.Code(ShellErrorKind.Frozen));
        Assert.Equal("DEVICE_LIMIT", BridgeErrors.Code(ShellErrorKind.DeviceLimit));
        Assert.Equal("NETWORK", BridgeErrors.Code(ShellErrorKind.Network));
        Assert.Equal("INTERNAL", BridgeErrors.Code(ShellErrorKind.Internal));
    }
}
