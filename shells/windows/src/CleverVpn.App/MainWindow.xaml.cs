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

    private readonly AppManifest _manifest;
    private WebView2? _web;
    private KitBackend? _backend;
    private BridgeDispatcher? _dispatcher;
    private TaskbarIcon? _tray;
    private bool _allowClose;

    public MainWindow()
    {
        InitializeComponent();
        _manifest = ManifestReader.Load(Path.Combine(AppContext.BaseDirectory, "manifest.json"));
        Title = _manifest.Name;
        try
        {
            ApplyWindowLayout();
        }
        catch (Exception ex)
        {
            // 尺寸调整失败不该挡住启动：退回系统默认窗口大小。
            System.Diagnostics.Debug.WriteLine($"ApplyWindowLayout failed: {ex}");
        }
        Root.Loaded += OnLoaded;
        Closed += OnClosed;
        CreateTray();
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

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            Loading.Text = "正在启动闭源核心…";
            _backend = await KitBackend.CreateAsync(_manifest);
            _dispatcher = new BridgeDispatcher(_backend);
            _backend.StateChanged += OnBackendStateChanged;

            _web = new WebView2();
            _web.CoreWebView2Initialized += (_, e) =>
            {
                if (e.Exception is not null) AppEnvironment.Log("WebView2", e.Exception);
            };
            Root.Children.Clear();
            Root.Children.Add(_web);

            // 用户数据目录由 AppEnvironment.PrepareWebView2() 设的
            // WEBVIEW2_USER_DATA_FOLDER 指定（Program Files 只读，默认位置会初始化失败）
            await _web.EnsureCoreWebView2Async();

            var core = _web.CoreWebView2 ?? throw new InvalidOperationException(
                $"WebView2 初始化失败：CoreWebView2 为空（用户数据目录 {AppEnvironment.WebViewDataDir}）");
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;

            var webDir = Path.Combine(AppContext.BaseDirectory, "web");
            core.SetVirtualHostNameToFolderMapping(
                "appassets.local",
                webDir,
                CoreWebView2HostResourceAccessKind.DenyCors);

            await core.AddScriptToExecuteOnDocumentCreatedAsync(JavascriptShim.Source);

            // 内部导航锁：页面之间只允许相对路径；外部链接一律交给系统浏览器。
            core.NavigationStarting += (_, args) =>
            {
                var internalUri = args.Uri.StartsWith("https://appassets.local/", StringComparison.OrdinalIgnoreCase)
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

            core.Navigate("https://appassets.local/index.html");
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("MainWindow.OnLoaded", ex);

            Root.Children.Clear();
            Root.Children.Add(new TextBox
            {
                Text = $"启动失败：{ex.Message}\n\n{ex}",
                IsReadOnly = true,
                AcceptsReturn = true,
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(16),
                FontSize = 12,
            });
        }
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

            var menu = new MenuFlyout();
            var showHide = new MenuFlyoutItem { Text = "显示/隐藏窗口" };
            showHide.Click += (_, _) => ToggleWindow();
            var exit = new MenuFlyoutItem { Text = "退出" };
            exit.Click += (_, _) => ExitFromTray();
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
