using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

// Only deployment administrators set Origin. The remote app owns authentication.
internal sealed class Policy
{
    public const string Key = @"SOFTWARE\IsletmeKontrol\Kasa";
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

    public static int CustomerMonitor(int count, int cashier)
    {
        return count == 2 && (cashier == 0 || cashier == 1) ? 1 - cashier : -1;
    }

    public bool DisplayWindow(string source, string address, bool userInitiated)
    {
        var from = SameSite(source);
        if (!userInitiated || from == null ||
            (from.AbsolutePath != "/satis" && from.AbsolutePath != "/satis/paket")) return false;
        var prefix = Origin + "/satis/musteri-ekrani#";
        return address != null && address.StartsWith(prefix, StringComparison.Ordinal) &&
            Regex.IsMatch(address.Substring(prefix.Length),
                @"\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z");
    }

    public bool DisplayRoute(string address)
    {
        var url = SameSite(address);
        return url != null && url.AbsolutePath.TrimEnd('/') == "/satis/musteri-ekrani";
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

    // --- local hub (docs/pos-cevrimdisi.md §23.3). The page's own address set above does not
    // change: only the till's carrier (HubShell) talks to the local network, and only here.

    public const int HubPortDefault = 47820;
    public const int HubDiscoveryPortDefault = 47821;

    /// <summary>`HubPort` (REG_DWORD, set by an administrator) or the fixed port. Out-of-range values are ignored.</summary>
    public static int HubPort(object registryValue)
    {
        return registryValue is int && (int)registryValue >= 1024 && (int)registryValue <= 65535 && (int)registryValue != HubDiscoveryPortDefault
            ? (int)registryValue : HubPortDefault;
    }

    /// <summary>
    /// The only addresses the carrier connects to: private IPv4 (10/8, 172.16/12, 192.168/16),
    /// written plainly (same rule as the cloud's isPrivateIpv4).
    /// </summary>
    public static bool HubAddress(string text)
    {
        if (String.IsNullOrEmpty(text) || text.Length > 15) return false;
        var parts = text.Split('.');
        if (parts.Length != 4) return false;
        var bytes = new int[4];
        for (var i = 0; i < 4; i++) {
            var part = parts[i];
            if (part.Length == 0 || part.Length > 3 || (part.Length > 1 && part[0] == '0')) return false;
            foreach (var c in part) if (c < '0' || c > '9') return false;
            bytes[i] = int.Parse(part, System.Globalization.CultureInfo.InvariantCulture);
            if (bytes[i] > 255) return false;
        }
        return bytes[0] == 10 || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31) || (bytes[0] == 192 && bytes[1] == 168);
    }

    public const string FirewallRule = "IsletmeKontrol Kasa";

    /// <summary>
    /// netsh arguments that allow incoming hub traffic to this program only, on private and
    /// domain networks only (never public): TCP for requests, UDP for discovery.
    /// </summary>
    public static string[] FirewallAdd(string program, int port)
    {
        if (String.IsNullOrEmpty(program) || program.IndexOf('"') >= 0) throw new ArgumentException("Program yolu geçersiz.");
        return new[] {
            "advfirewall firewall add rule name=\"" + FirewallRule + " (TCP)\" dir=in action=allow program=\"" + program +
                "\" protocol=TCP localport=" + port + " profile=private,domain enable=yes",
            "advfirewall firewall add rule name=\"" + FirewallRule + " (UDP)\" dir=in action=allow program=\"" + program +
                "\" protocol=UDP localport=" + HubDiscoveryPortDefault + " profile=private,domain enable=yes",
        };
    }

    /// <summary>netsh arguments that remove the rules (an absent rule is not an error for the caller).</summary>
    public static string[] FirewallRemove()
    {
        return new[] {
            "advfirewall firewall delete rule name=\"" + FirewallRule + " (TCP)\"",
            "advfirewall firewall delete rule name=\"" + FirewallRule + " (UDP)\"",
        };
    }
}
