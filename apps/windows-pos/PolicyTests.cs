using System;
using System.IO;
using System.Reflection;

internal static class PolicyTests
{
    static void Check(bool ok, string name)
    {
        if (!ok) throw new Exception(name);
    }

    static void Main(string[] args)
    {
        Check(Policy.Setup == "https://kasa.invalid/?kurulum=1" &&
            Policy.Resource(Policy.Setup, "GET", true) == "index.html", "Setup");
        foreach (var path in new[] { "", "satis", "satis/paket", "m/kurye", "?mod=1#/satis", "#/satis", "#/satis/paket", "?kurulum=1" })
            Check(Policy.Resource(Policy.Home + path, "GET", true) == "index.html", path);
        foreach (var path in new[] { "https://example.org/", "http://kasa.invalid/", "https://kasa.invalid.example.org/",
            "https://kasa.invalid@other.invalid/", "file:///example", "mailto:help@example.org", "javascript:void(0)",
            Policy.Home + "api", Policy.Home + "kasa-sw.js", Policy.Home + "assets/../private", Policy.Home + "assets/%2e%2e/private" })
            Check(Policy.Resource(path, "GET", false) == null, path);
        Check(Policy.Resource(Policy.Home, "POST", true) == null, "POST");
        Check(Policy.Resource(Policy.Home + "assets/a.js", "GET", true) == null, "asset navigation");
        Check(Policy.Headers.Contains("connect-src 'none'") && Policy.Headers.Contains("worker-src 'none'"), "CSP");

        if (args.Length == 3) UiTests.Test(args[1], args[2]);
        var assembly = Assembly.Load(File.ReadAllBytes(args[0]));
        var files = assembly.GetManifestResourceNames();
        bool qr = false, html = false, setup = false;
        foreach (var name in files) {
            string url = Policy.Home + (name == "index.html" ? "" : name);
            Check(Policy.Resource(url, "GET", false) == name && Policy.Mime(name) != null, name);
            using (var stream = assembly.GetManifestResourceStream(name)) {
                Check(stream != null && stream.Length > 0 && stream.CanSeek, name);
                if (name.EndsWith(".js")) {
                    var js = new StreamReader(stream).ReadToEnd();
                    qr |= js.Contains("kasa.invalid");
                    setup |= js.Contains("kurulum") && js.Contains("GoPOS") && js.Contains("KDV");
                }
                if (name == "index.html")
                    html = new StreamReader(stream).ReadToEnd().Contains("Gerçek veri girme");
            }
        }
        Check(html && qr && setup, "Missing setup, demo banner or offline QR fallback");
        Console.WriteLine("Policy OK. Verified {0} embedded resources, setup content and offline QR fallback.", files.Length);
    }
}
