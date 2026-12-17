using System;
using System.IO;

internal static class Policy
{
    // A reserved host. Only embedded or signature-verified UI resources are served.
    public const string Home = "https://kasa.invalid/";
    public const string Setup = Home + "?kurulum=1";
    public const string Headers =
        "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
        "Referrer-Policy: no-referrer\r\n" +
        "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob:; font-src 'self' data:; base-uri 'none'; form-action 'none'; " +
        "frame-ancestors 'none'; connect-src 'none'; worker-src 'none'\r\n";

    public static string Resource(string url, string method, bool document)
    {
        if (method != "GET" || url == null || !url.StartsWith(Home, StringComparison.Ordinal))
            return null;
        string path = url.Substring(Home.Length).Split('?', '#')[0];
        switch (path)
        {
            case "":
            case "satis":
            case "satis/paket":
            case "m/kurye":
                return "index.html";
        }
        if (document || path.Contains("..") || path.Contains("%") || path.Contains("\\"))
            return null;
        if (path == "demo-menu.webp" || path.StartsWith("icons/", StringComparison.Ordinal) ||
            path.StartsWith("assets/", StringComparison.Ordinal))
            return path;
        return null;
    }

    public static string Mime(string path)
    {
        switch (Path.GetExtension(path))
        {
            case ".html": return "text/html; charset=utf-8";
            case ".js": return "text/javascript; charset=utf-8";
            case ".css": return "text/css; charset=utf-8";
            case ".woff2": return "font/woff2";
            case ".woff": return "font/woff";
            case ".webp": return "image/webp";
            case ".png": return "image/png";
            case ".svg": return "image/svg+xml";
            default: return null;
        }
    }
}
