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
        foreach (var path in new[] { "", "satis", "satis/paket", "m/kurye", "?mod=1#/satis" })
            Check(Policy.Resource(Policy.Home + path, "GET", true) == "index.html", path);
        foreach (var path in new[] { "https://example.org/", "http://kasa.invalid/", "https://kasa.invalid.example.org/",
            "https://kasa.invalid@other.invalid/", "file:///example", "mailto:help@example.org", "javascript:void(0)",
            Policy.Home + "api", Policy.Home + "kasa-sw.js", Policy.Home + "assets/../private", Policy.Home + "assets/%2e%2e/private" })
            Check(Policy.Resource(path, "GET", false) == null, path);
        Check(Policy.Resource(Policy.Home, "POST", true) == null, "POST");
        Check(Policy.Resource(Policy.Home + "assets/a.js", "GET", true) == null, "asset navigation");
        Check(Policy.Headers.Contains("connect-src 'none'") && Policy.Headers.Contains("worker-src 'none'"), "CSP");

        var assembly = Assembly.Load(File.ReadAllBytes(args[0]));
        var files = assembly.GetManifestResourceNames();
        bool qr = false, html = false;
        foreach (var name in files) {
            string url = Policy.Home + (name == "index.html" ? "" : name);
            Check(Policy.Resource(url, "GET", false) == name && Policy.Mime(name) != null, name);
            using (var stream = assembly.GetManifestResourceStream(name)) {
                Check(stream != null && stream.Length > 0 && stream.CanSeek, name);
                if (name.EndsWith(".js"))
                    qr |= new StreamReader(stream).ReadToEnd().Contains("kasa.invalid");
                if (name == "index.html")
                    html = new StreamReader(stream).ReadToEnd().Contains("Gerçek veri girme");
            }
        }
        Check(html && qr, "Missing demo banner or offline QR fallback");
        Console.WriteLine("Policy OK. Verified {0} embedded resources and offline QR fallback.", files.Length);
    }
}
