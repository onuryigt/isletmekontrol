using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Only deployment administrators set Origin. The remote app owns authentication.
internal sealed class Policy
{
    public const string Key = @"SOFTWARE\IsletmeKontrol\KaraaliTest";
    public readonly string Origin;
    public readonly string Profile;
    private Policy(string origin)
    {
        Origin = origin;
        using (var hash = SHA256.Create())
            Profile = BitConverter.ToString(hash.ComputeHash(Encoding.ASCII.GetBytes(origin))).Replace("-", "");
    }

    public static Policy Parse(string input)
    {
        if (String.IsNullOrEmpty(input) || input.Length > 270 ||
            !Regex.IsMatch(input, @"\Ahttps://[a-zA-Z0-9.-]+(:[1-9][0-9]{0,4})?/?\z")) return null;
        Uri uri;
        if (!Uri.TryCreate(input, UriKind.Absolute, out uri) || uri.HostNameType != UriHostNameType.Dns ||
            uri.Host.Length > 253 || !Regex.IsMatch(uri.Host, @"\.[a-z]{2,}\z") ||
            uri.Host.EndsWith(".chatgpt.site", StringComparison.Ordinal) ||
            uri.Host.EndsWith(".invalid", StringComparison.Ordinal)) return null;
        foreach (var label in uri.Host.Split('.'))
            if (label.Length == 0 || label.Length > 63 || label.StartsWith("-") || label.EndsWith("-") ||
                label.StartsWith("xn--", StringComparison.Ordinal)) return null;
        return new Policy(uri.GetLeftPart(UriPartial.Authority));
    }

    private Uri SameSite(string address)
    {
        Uri url;
        if (String.IsNullOrEmpty(address) || address.IndexOf('\\') >= 0 ||
            !address.StartsWith(Origin + "/", StringComparison.OrdinalIgnoreCase) ||
            !Uri.TryCreate(address, UriKind.Absolute, out url) || url.UserInfo.Length != 0 ||
            url.GetLeftPart(UriPartial.Authority) != Origin) return null;
        return url;
    }

    public bool Screen(string address)
    {
        var url = SameSite(address);
        if (url == null) return false;
        switch (url.AbsolutePath.TrimEnd('/')) {
            case "/satis": case "/satis/paket": case "/satis/musteri-ekrani": case "/mutfak": case "/m/kurye": return true;
            default: return false;
        }
    }

    public bool CanNavigate(string address, string current, bool ready, bool navigating)
    {
        return Screen(address) && (!ready || navigating || address != current);
    }

    public bool Request(string address, string method)
    {
        if (method == "GET" && address != null && (address.StartsWith("data:image/", StringComparison.Ordinal)
            || address.StartsWith("blob:" + Origin + "/", StringComparison.Ordinal))) return true;
        var url = SameSite(address);
        if (url == null) return false;
        if (method == "GET" || method == "HEAD") return true;
        return url.AbsolutePath.StartsWith("/api/", StringComparison.Ordinal) &&
            (method == "POST" || method == "PUT" || method == "PATCH" || method == "DELETE" || method == "OPTIONS");
    }
}
