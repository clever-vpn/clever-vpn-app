using System.Text.Json;
using CleverVpn.Core;
using Xunit;

namespace CleverVpn.Core.Tests;

/// <summary>
/// `dist/manifest.json` 的桌面窗口字段（app-json §1.4）：缺省 420×800，坏值钳制。
/// 壳只读 manifest；这里钉住"缺省/显式/越界"三种输入。
/// </summary>
public sealed class ManifestReaderTests
{
    private static string WriteManifest(object? window)
    {
        var path = Path.Combine(Path.GetTempPath(), "manifest-" + Guid.NewGuid().ToString("N") + ".json");
        var obj = new Dictionary<string, object?>
        {
            ["name"] = "Acme",
            ["version"] = "v1.0.3",
            ["crm"] = new Dictionary<string, object?> { ["base"] = "https://crm.example", ["id"] = "crm-1" },
            ["bundle_id"] = new Dictionary<string, object?>(),
        };
        if (window is not null) obj["window"] = window;
        File.WriteAllText(path, JsonSerializer.Serialize(obj));
        return path;
    }

    private static AppManifest Load(object? window)
    {
        var path = WriteManifest(window);
        try
        {
            return ManifestReader.Load(path);
        }
        finally
        {
            File.Delete(path);
        }
    }

    [Fact]
    public void WindowDefaultsTo420x800()
    {
        var manifest = Load(null);
        Assert.Equal(420, manifest.WindowWidth);
        Assert.Equal(800, manifest.WindowHeight);
        Assert.Equal("Acme", manifest.Name);
        Assert.Equal("1.0.3", manifest.Version);
    }

    [Fact]
    public void WindowIsReadFromManifest()
    {
        var manifest = Load(new Dictionary<string, object?> { ["width"] = 600, ["height"] = 900 });
        Assert.Equal(600, manifest.WindowWidth);
        Assert.Equal(900, manifest.WindowHeight);
    }

    [Fact]
    public void WindowIsClampedForBadValues()
    {
        var manifest = Load(new Dictionary<string, object?> { ["width"] = 10, ["height"] = 99999 });
        Assert.Equal(320, manifest.WindowWidth);
        Assert.Equal(4096, manifest.WindowHeight);
    }
}
