using System.Reflection;
using System.Runtime.InteropServices;

namespace CleverVpn.App;

/// <summary>
/// 打包（MSIX/商店）与非打包（MSI 直发）的差异都收在这里，和原 Windows app 的实现对齐：
///   · 包身份：<see cref="IsPackaged"/>（MSIX 里 Package.Current 可用）
///   · 数据目录：打包版放 ApplicationData，直发版放 %LOCALAPPDATA%\CleverVpnData
///   · 版本号：打包版用包版本，直发版用程序集版本
///   · 非打包版要显式设 AUMID，AppInstance/通知/任务栏才认得它
/// </summary>
public static class AppEnvironment
{
    public const string AppUserModelId = "net.clever-vpn.window-app";
    private const string LogDirName = "CleverVpn";

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string appUserModelId);

    public static bool IsPackaged()
    {
        try
        {
            // 只有打包应用里 Package.Current.Id 不为 null
            return Windows.ApplicationModel.Package.Current.Id is not null;
        }
        catch
        {
            return false;
        }
    }

    public static string AppVersion
    {
        get
        {
            if (IsPackaged())
            {
                var v = Windows.ApplicationModel.Package.Current.Id.Version;
                return $"{v.Major}.{v.Minor}.{v.Build}.{v.Revision}";
            }

            var assembly = Assembly.GetExecutingAssembly().GetName().Version;
            return assembly?.ToString() ?? "0.0.0.0";
        }
    }

    public static string DataDir => IsPackaged()
        ? Path.Combine(Windows.Storage.ApplicationData.Current.LocalFolder.Path, "CleverVpnData")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CleverVpnData");

    /// <summary>
    /// WebView2 的用户数据目录。**必须**放到可写位置：非打包版默认会写在 exe 旁边
    /// （Program Files，普通用户只读），导致 CoreWebView2 初始化失败。
    /// </summary>
    // packaged 的 WebView2 UDF 必须位于包内 LocalState；unpackaged 用真实 LocalAppData。
    public static string WebViewDataDir => IsPackaged()
        ? Path.Combine(DataDir, "WebView2")
        : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "CleverVpnData", "WebView2");

    /// <summary>启动/崩溃错误固定放这里（打包与非打包一致），用户与 CI 都按这个路径找。</summary>
    public static string StartupLogPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), LogDirName, "startup.log");

    /// <summary>诊断信息（WebView2 版本/UDF 等）单独放，不能混进 startup.log，否则冒烟会把信息当失败。</summary>
    public static string DiagnosticsLogPath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), LogDirName, "webview2.log");

    /// <summary>必须在创建任何 WebView2 之前调用：环境变量 + 目录一起准备好。</summary>
    public static void PrepareWebView2()
    {
        // packaged 应用交给 WebView2 用包默认目录；强制 WEBVIEW2_USER_DATA_FOLDER
        // 在 packaged 下会导致 EnsureCoreWebView2Async 初始化失败。
        if (IsPackaged()) return;
        Directory.CreateDirectory(WebViewDataDir);
        Environment.SetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER", WebViewDataDir);
    }

    public static void SetAppUserModelId()
    {
        if (IsPackaged()) return;
        try
        {
            SetCurrentProcessExplicitAppUserModelID(AppUserModelId);
        }
        catch
        {
            // 设不上不影响主流程；只是通知/单实例会退化
        }
    }

    public static void LogText(string source, string text)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(DiagnosticsLogPath)!);
            File.AppendAllText(DiagnosticsLogPath, $"[{DateTimeOffset.Now:O}] [{source}] {text}\n");
        }
        catch
        {
            // 日志失败不能盖住原始错误
        }
    }

    public static void Log(string source, Exception? ex)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(StartupLogPath)!);
            File.AppendAllText(StartupLogPath,
                $"[{DateTimeOffset.Now:O}] [{source}] {ex?.GetType().Name}: {ex?.Message}\n{ex}\n");
        }
        catch
        {
            // 日志失败不能盖住原始错误
        }
    }
}
