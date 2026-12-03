using System.Runtime.InteropServices;
using Clever_Vpn_Windows_Kit.Client;
using Microsoft.UI.Xaml;
using Microsoft.Windows.AppLifecycle;

namespace CleverVpn.App;

public partial class App : Application
{
    private Window? _window;

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBoxW(IntPtr hWnd, string text, string caption, uint type);

    public App()
    {
        InitializeComponent();
        AppEnvironment.SetAppUserModelId();
        AppEnvironment.PrepareWebView2();
        AppEnvironment.LogText("App", "ctor done");
        AppDomain.CurrentDomain.ProcessExit += (_, _) => AppEnvironment.LogText("App", "ProcessExit");

        UnhandledException += (_, e) =>
        {
            AppEnvironment.Log("UI", e.Exception);
            e.Handled = true;
        };
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
            AppEnvironment.Log("AppDomain", e.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            AppEnvironment.Log("TaskScheduler", e.Exception);
            e.SetObserved();
        };
    }

    protected override async void OnLaunched(LaunchActivatedEventArgs args)
    {
        var uiQueue = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        AppEnvironment.LogText("App", $"OnLaunched start thread={Environment.CurrentManagedThreadId} uiQueue={uiQueue is not null}");
        // 单实例：第二次启动把激活转给已有窗口（需要先设 AUMID，非打包版才有效）。
        try
        {
            var instance = AppInstance.FindOrRegisterForKey("CleverVpn");
            if (!instance.IsCurrent)
            {
                await instance.RedirectActivationToAsync(AppInstance.GetCurrent().GetActivatedEventArgs());
                Environment.Exit(0);
                return;
            }

            instance.Activated += (_, _) => (_window as MainWindow)?.ShowFromTray();
        }
        catch (Exception ex)
        {
            AppEnvironment.Log("SingleInstance", ex);
        }

        AppEnvironment.LogText("App", "single-instance ok");
        // 和原 Windows app 一致：先初始化 kit（安装/校验 broker 服务），失败直接退出。
        AppEnvironment.LogText("App", "Client.Init begin");
        // kit 用这个版本拼 broker 服务描述；必须传 kit 版本（2.x），不能用 App 版本（0.0.0.0）。
        var kitVersion = typeof(Client).Assembly.GetName().Version;
        var serviceVersion = kitVersion is null
            ? AppEnvironment.AppVersion
            : $"{kitVersion.Major}.{kitVersion.Minor}.{kitVersion.Build}";
        AppEnvironment.LogText("App", "Client.Init version=" + serviceVersion);
        var initError = await Client.Init(AppEnvironment.DataDir, serviceVersion);
        AppEnvironment.LogText("App", "Client.Init done: " + (initError is null ? "ok" : initError.Message));
        if (initError is not null)
        {
            AppEnvironment.Log("Client.Init", new InvalidOperationException(initError.Message));
            MessageBoxW(IntPtr.Zero,
                $"安装/初始化 VPN 服务失败，应用将退出。\n\n{initError.Message}",
                "Clever VPN", 0x00000010 /* MB_ICONERROR */);
            Environment.Exit(-1);
            return;
        }

        void ShowWindow()
        {
            AppEnvironment.LogText("App", $"ShowWindow thread={Environment.CurrentManagedThreadId} access={uiQueue?.HasThreadAccess}");
            AppEnvironment.LogText("App", "MainWindow ctor begin");
            _window = new MainWindow();
            AppEnvironment.LogText("App", "MainWindow ctor done");
            _window.Activate();
            AppEnvironment.LogText("App", "Activate done; visible=" + _window.AppWindow.IsVisible);
            (_window as MainWindow)?.EnsureLoadedFallback();
            if (!_window.AppWindow.IsVisible)
            {
                _window.AppWindow.Show();
                AppEnvironment.LogText("App", "AppWindow.Show done; visible=" + _window.AppWindow.IsVisible);
            }
        }
        if (uiQueue is not null && !uiQueue.HasThreadAccess)
        {
            AppEnvironment.LogText("App", "marshalling ShowWindow to UI thread");
            uiQueue.TryEnqueue(ShowWindow);
        }
        else
        {
            ShowWindow();
        }
    }
}
