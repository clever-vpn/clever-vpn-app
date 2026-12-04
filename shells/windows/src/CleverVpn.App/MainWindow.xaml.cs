using System.Text.Json;
using CleverVpn.App.Bridge;
using CleverVpn.App.Kit;
using CleverVpn.Core;
using CleverVpn.Core.Bridge;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using H.NotifyIcon;
using System.Runtime.InteropServices;
using Windows.Graphics;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.Web.WebView2.Core;
using Windows.System;

namespace CleverVpn.App;

/// <summary>
/// 唯一的窗口：一个 WebView2 承载 `dist/web`，注入 bridge shim，并在 UI 线程上派发消息。
/// 窗口本身不做业务判断 —— 方法校验在 <see cref="BridgeDispatcher"/>，能力在 <see cref="KitBackend"/>。
/// </summary>
public sealed partial class MainWindow : Window
{
    // 页面按手机版式设计（app.css 的 --maxw: 480）：窗口取 420×800 DIP，
    // 内容刚好铺满一屏，不出现页面级滚动条。
    private const int DesignWidthDip = 420;
    private const int DesignHeightDip = 800;
    private const int MinWidthDip = 360;
    private const int MinHeightDip = 600;
    private const string VirtualHost = "appassets.example";

    private readonly AppManifest _manifest;
    private WebView2? _web;
    private KitBackend? _backend;
    private BridgeDispatcher? _dispatcher;
    private TaskbarIcon? _tray;
    private bool _allowClose;

    public MainWindow()
    {
        AppEnvironment.LogText("MainWindow", "ctor start");
        InitializeComponent();
        AppEnvironment.LogText("MainWindow", "InitializeComponent done");
        // 官方样例：在构造阶段设置 Source，让 WebView2 随窗口初始化；OnLoaded 只做配置/导航。
        Web.Source = new Uri("about:blank");
        AppEnvironment.LogText("MainWindow", "Web.Source init");
        _manifest = ManifestReader.Load(Path.Combine(AppContext.BaseDirectory, "manifest.json"));
        Title = _manifest.Name;
        AppEnvironment.LogText("MainWindow", "manifest loaded");
        // 隔离测试：Activate 之前不碰 AppWindow / 不创建托盘，验证是否影响内容加载。
        Root.Loaded += OnLoaded;
        Closed += OnClosed;
        Activated += (_, _) => AppEnvironment.LogText("MainWindow", "Activated");
    }

    [DllImport("user32.dll")]
    private static extern uint GetDpiForWindow(IntPtr hwnd);

    /// <summary>
    /// 让窗口贴合页面：客户区 = 设计尺寸（按当前 DPI 换算），窗口居中，
    /// 并设最小尺寸，避免拖小后版式被压坏。
    /// </summary>
    private void ApplyWindowLayout()
    {
        var hwnd = WinRT.Interop.WindowNative.GetWindowHandle(this);
        var dpi = GetDpiForWindow(hwnd);
        var scale = dpi > 0 ? dpi / 96.0 : 1.0;

        var appWindow = AppWindow;
        var work = DisplayArea.GetFromWindowId(appWindow.Id, DisplayAreaFallback.Primary).WorkArea;

        // 屏幕放不下时按工作区收缩（预留标题栏与任务栏）
        var maxClientW = Math.Max(MinWidthDip, (int)Math.Round(work.Width / scale) - 40);
        var maxClientH = Math.Max(MinHeightDip, (int)Math.Round(work.Height / scale) - 80);

        var clientW = (int)Math.Round(Math.Min(DesignWidthDip, maxClientW) * scale);
        var clientH = (int)Math.Round(Math.Min(DesignHeightDip, maxClientH) * scale);
        appWindow.ResizeClient(new SizeInt32(clientW, clientH));

        appWindow.Move(new PointInt32(
            work.X + Math.Max(0, (work.Width - appWindow.Size.Width) / 2),
            work.Y + Math.Max(0, (work.Height - appWindow.Size.Height) / 2)));

        if (appWindow.Presenter is OverlappedPresenter presenter)
        {
            presenter.PreferredMinimumWidth = (int)Math.Round(MinWidthDip * scale);
            presenter.PreferredMinimumHeight = (int)Math.Round(MinHeightDip * scale);
            // 若要求窗口尺寸严格固定（永远等于页面、不可拖拽缩放），取消下一行注释：
            // presenter.IsResizable = false;
        }
    }

    private bool _started;
    private bool _chromeInitialized;

    private void EnsureWindowChrome()
    {
        if (_chromeInitialized) return;
        _chromeInitialized = true;
        try
        {
            ApplyWindowLayout();
            AppEnvironment.LogText("MainWindow", $"layout done; appWindow={AppWindow.Size.Width}x{AppWindow.Size.Height}");
        }
        catch (Exception ex)
        {
            AppEnvironment.LogText("MainWindow", "ApplyWindowLayout failed: " + ex.Message);
        }
        // 托盘延后到 WebView2 core ready 之后创建（H.NotifyIcon 在 packaged 下会干扰 WebView2 初始化）。
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        if (_started) return;
        _started = true;
        AppEnvironment.LogText("MainWindow", "OnLoaded");
        EnsureWindowChrome();
        await StartAsync();
    }

    public void EnsureLoadedFallback()
    {
        AppEnvironment.LogText("MainWindow",
            $"fallback IsLoaded={Root.IsLoaded} content={Content?.GetType().Name} parent={Root.Parent?.GetType().Name} size={Root.ActualWidth}x{Root.ActualHeight}");
        if (_started) return;
        if (Root.IsLoaded)
        {
            _started = true;
            AppEnvironment.LogText("MainWindow", "fallback starting WebView");
            EnsureWindowChrome();
            _ = StartAsync();
        }
    }

    private async Task StartAsync()
    {
        try
        {
            Loading.Text = "正在启动闭源核心…";
            _backend = await KitBackend.CreateAsync(_manifest);
            _dispatcher = new BridgeDispatcher(_backend);
            _backend.StateChanged += OnBackendStateChanged;
        }
        catch (Exception ex)
        {
            ShowStartupError("核心初始化失败", ex, retry: null);
            return;
        }

        await InitWebViewWithRetryAsync();
        // 诊断：完全不创建托盘，验证进程是否存活。
    }

    private async Task InitWebViewWithRetryAsync()
    {
        try
        {
            await InitWebViewAsync();
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("WebView2.Init", ex);
            // UDF 半初始化是最常见的失败：清掉 EBWebView 再试一次
            if (TryResetWebViewData())
            {
                try
                {
                    await InitWebViewAsync();
                    return;
                }
                catch (Exception retryEx)
                {
                    ShowStartupError("WebView2 初始化失败（已清理用户数据重试）", retryEx,
                        () => _ = InitWebViewWithRetryAsync());
                    return;
                }
            }

            ShowStartupError("WebView2 初始化失败", ex, () => _ = InitWebViewWithRetryAsync());
        }
    }

    private async Task InitWebViewAsync()
    {
        var version = "unknown";
        try
        {
            version = CoreWebView2Environment.GetAvailableBrowserVersionString() ?? "unknown";
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("WebView2.Version", ex);
        }

        // 用户数据目录必须可写：直发版装在 Program Files，默认位置会初始化失败
        var udf = AppEnvironment.WebViewDataDir;
        Directory.CreateDirectory(udf);
        var probe = Path.Combine(udf, ".write-probe");
        File.WriteAllText(probe, DateTimeOffset.Now.ToString("O"));
        File.Delete(probe);
        AppEnvironment.LogText("WebView2", $"runtime={version}; udf={udf}");

        // 对齐官方样例：使用 XAML 中声明的 WebView2，而不是代码 new 后塞进树。
        _web = Web;
        _web.Visibility = Visibility.Visible;
        AppEnvironment.LogText("WebView2", "xaml webview ready");

        // 官方样例方式：设置 Source 触发初始化，不手动调用 EnsureCoreWebView2Async
        // （packaged + 单工程 MSIX 下 Ensure 会在环境创建后直接退出）。 
        if (_web.CoreWebView2 is null)
        {
            var tcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            void OnInit(WebView2 sender, CoreWebView2InitializedEventArgs args)
            {
                sender.CoreWebView2Initialized -= OnInit;
                if (args.Exception is not null) tcs.TrySetException(args.Exception);
                else tcs.TrySetResult(true);
            }
            _web.CoreWebView2Initialized += OnInit;
            _web.Source = new Uri("about:blank");
            await tcs.Task;
        }

        var core = _web.CoreWebView2;
        if (core is null)
        {
            throw new InvalidOperationException(
                $"CoreWebView2 为空（WebView2 运行时 {version}，用户数据目录 {udf}）");
        }
        AppEnvironment.LogText("WebView2", $"core ready; runtime={version}");

        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.IsStatusBarEnabled = false;

        var webDir = Path.Combine(AppContext.BaseDirectory, "web");
        core.SetVirtualHostNameToFolderMapping(VirtualHost, webDir, CoreWebView2HostResourceAccessKind.DenyCors);

        await core.AddScriptToExecuteOnDocumentCreatedAsync(JavascriptShim.Source);

        // 内部导航锁：页面之间只允许相对路径；外部链接一律交给系统浏览器。
        core.NavigationStarting += (_, args) =>
        {
            var internalUri = args.Uri.StartsWith($"https://{VirtualHost}/", StringComparison.OrdinalIgnoreCase)
                              || string.Equals(args.Uri, "about:blank", StringComparison.OrdinalIgnoreCase);
            if (!internalUri)
            {
                args.Cancel = true;
            }
        };
        core.NewWindowRequested += (s, args) =>
        {
            args.Handled = true;
            if (Uri.TryCreate(args.Uri, UriKind.Absolute, out var uri) && uri.Scheme == Uri.UriSchemeHttps)
            {
                _ = Launcher.LaunchUriAsync(uri);
            }
        };
        core.WebMessageReceived += OnWebMessageReceived;

        // 托盘必须在 WebView2 页面加载完成后再创建；在 packaged 单工程 MSIX 下，
        // 构造阶段或 WebView2 初始化阶段创建 H.NotifyIcon 会导致窗口/进程退出。
        core.NavigationCompleted += (_, _) => EnsureTray();
        core.Navigate($"https://{VirtualHost}/index.html");
    }

    private bool TryResetWebViewData()
    {
        try
        {
            var eb = Path.Combine(AppEnvironment.WebViewDataDir, "EBWebView");
            if (Directory.Exists(eb)) Directory.Delete(eb, recursive: true);
            return true;
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("WebView2.ResetData", ex);
            return false;
        }
    }

    private void ShowStartupError(string title, Exception ex, Action? retry)
    {
        AppEnvironment.Log(title, ex);
        Root.Children.Clear();
        var panel = new StackPanel { Margin = new Thickness(16), Spacing = 12 };
        panel.Children.Add(new TextBlock
        {
            Text = title,
            FontWeight = FontWeights.SemiBold,
            TextWrapping = TextWrapping.Wrap,
        });
        panel.Children.Add(new TextBlock
        {
            Text = ex.Message,
            TextWrapping = TextWrapping.Wrap,
            IsTextSelectionEnabled = true,
        });
        if (retry is not null)
        {
            var button = new Button { Content = "重试" };
            button.Click += (_, _) => retry();
            panel.Children.Add(button);
        }
        panel.Children.Add(new TextBox
        {
            Text = ex.ToString(),
            IsReadOnly = true,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            FontSize = 12,
            Height = 220,
        });
        Root.Children.Add(new ScrollViewer { Content = panel });
    }

    private async void OnWebMessageReceived(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (_dispatcher is null || _web?.CoreWebView2 is null) return;
        try
        {
            var response = await _dispatcher.HandleAsync(args.WebMessageAsJson);
            _web.CoreWebView2.PostWebMessageAsJson(response);
        }
        catch (Exception ex)
        {
            // handler 自己出错时也要回一个合法信封（否则页面的 Promise 永远悬着）。
            _web.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(
                new { id = (string?)null, ok = false, error = new BridgeErrorBody("INTERNAL", ex.Message) },
                BridgeJson.Options));
        }
    }

    private void OnBackendStateChanged(object? sender, EventArgs e)
    {
        var dispatcher = _dispatcher;
        var webView = _web;
        if (dispatcher is null || webView is null) return;

        // kit 的事件可能在后台线程；WebView 的投递必须在 UI 线程。
        webView.DispatcherQueue.TryEnqueue(async () =>
        {
            try
            {
                var json = await dispatcher.StateEventJsonAsync();
                webView.CoreWebView2?.PostWebMessageAsJson(json);
            }
            catch
            {
                // 窗口已关：不再投递。
            }
        });
    }

    private void OnClosed(object sender, WindowEventArgs args)
    {
        AppEnvironment.LogText("MainWindow", "Closed event; allowClose=" + _allowClose);
        if (!_allowClose)
        {
            // 和原 app 一致：点 X 只是收进托盘，不退出。
            args.Handled = true;
            AppWindow.Hide();
            return;
        }

        if (_backend is not null) _backend.StateChanged -= OnBackendStateChanged;
        _tray?.Dispose();
        _web?.Close();
    }

    private bool _trayInitialized;

    private void EnsureTray()
    {
        if (_trayInitialized) return;
        _trayInitialized = true;
        try
        {
            CreateTray();
            AppEnvironment.LogText("MainWindow", "tray created after navigation");
        }
        catch (Exception ex)
        {
            AppEnvironment.LogText("MainWindow", "CreateTray failed: " + ex.Message);
        }
    }

    private void CreateTray()
    {
        try
        {
            _tray = new TaskbarIcon
            {
                ToolTipText = _manifest.Name,
                NoLeftClickDelay = true,
            };

            var iconPath = Path.Combine(AppContext.BaseDirectory, "app.ico");
            if (File.Exists(iconPath))
            {
                _tray.IconSource = new BitmapImage(new Uri(iconPath));
            }

            // H.NotifyIcon 默认 ContextMenuMode=PopupMenu 会把 MenuFlyout 转成 Win32 菜单，
            // 激活时只执行 Command、不触发 Click；所以这里必须用 Command。
            var menu = new MenuFlyout();
            var showHide = new MenuFlyoutItem
            {
                Text = "显示/隐藏窗口",
                Command = new DelegateCommand(() => DispatcherQueue.TryEnqueue(ToggleWindow)),
            };
            var exit = new MenuFlyoutItem
            {
                Text = "退出",
                Command = new DelegateCommand(() => DispatcherQueue.TryEnqueue(ExitFromTray)),
            };
            menu.Items.Add(showHide);
            menu.Items.Add(exit);
            _tray.ContextFlyout = menu;

            _tray.LeftClickCommand = new DelegateCommand(ToggleWindow);
            _tray.ForceCreate();
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("Tray", ex);
        }
    }

    private void ToggleWindow()
    {
        if (AppWindow.IsVisible)
        {
            AppWindow.Hide();
        }
        else
        {
            ShowFromTray();
        }
    }

    public void ShowFromTray()
    {
        AppWindow.Show();
        Activate();
    }

    private void ExitFromTray()
    {
        _allowClose = true;
        _tray?.Dispose();
        Close();
        Application.Current.Exit();
    }

    private sealed class DelegateCommand(Action action) : System.Windows.Input.ICommand
    {
        public event EventHandler? CanExecuteChanged { add { } remove { } }
        public bool CanExecute(object? parameter) => true;
        public void Execute(object? parameter) => action();
    }

}
