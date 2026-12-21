using System;
using System.Linq;

static class Tests
{
    private static int count;
    static void Check(bool condition)
    {
        if (!condition) throw new Exception("Policy check failed: " + (count + 1));
        count++;
    }

    public static void Main(string[] args)
    {
        if (args.Length == 3 && args[0] == "--kuyruk") { BridgeTests.Queue(args[1], args[2]); return; }
        if (args.Length == 2 && args[0] == "--resim") { BridgeTests.Drawn(args[1]); return; }
        if (args.Length == 3 && args[0] == "--release") { ReleaseTests.VerifyPackage(args[1], args[2]); return; }
        ReleaseTests.Run();
        var fresh = Policy.Configured(null);
        Check(fresh.Origin == "https://kasa.justgida.com" && fresh.IsLive && fresh.Caption.StartsWith("Canlı"));
        Check(fresh.Screen(fresh.Origin + "/satis"));
        Check(!fresh.Screen(Policy.Test + "/satis") && !fresh.Request(Policy.Test + "/api/pos/terminal", "GET"));
        Check(Policy.Configured(Policy.Test).Caption.StartsWith("Test") && !Policy.Configured(Policy.Test).IsLive);
        Check(Policy.Configured(Policy.Test).Profile != fresh.Profile);
        Check(Policy.Configured("https://KASA.justgida.com/").Profile == fresh.Profile);
        Check(Policy.Configured("") == null && Policy.Configured(0) == null && Policy.Configured("http://broken") == null);
        Check(Policy.Configured("https://third.example").Origin == "https://third.example");
        const string root = "https://branch.test";
        var site = Policy.Parse(root);
        Check(site.Origin == root);
        Check(site.Profile == Policy.Parse("https://BRANCH.test:443/").Profile);
        Check(site.Profile != Policy.Parse(root + ":8443").Profile);
        foreach (var bad in new[] { null, "", "http://branch.test", "https://localhost", "https://127.0.0.1",
            "https://user@branch.test", "https://täst.com", "https://a..com", "https://a-.com",
            "https://demo.chatgpt.site", "https://x.invalid", root + ":0", root + ":65536", root + "/satis",
            root + "?", root + "#", root + "\n", root + ".", root + "/../" }) Check(Policy.Parse(bad) == null);
        foreach (var path in new[] { "/satis", "/satis?ekran=masalar", "/satis/paket", "/satis/musteri-ekrani", "/m/kurye", "/mutfak/" })
            Check(site.Screen(root + path));
        foreach (var bad in new[] { "https://branch.test.other/satis", "https://user@branch.test/satis",
            "https://branch.test:444/satis", "file:///satis", "javascript:void(0)", root + "\\@a.test/satis",
            "http://branch.test/satis", "https://a.test/api" }) {
            Check(!site.Screen(bad));
            Check(!site.Request(bad, "GET"));
        }
        foreach (var path in new[] { "/api/pos/terminal", "/panel", "/assets/test.js", "/sw.js", "/" }) {
            Check(!site.Screen(root + path));
            Check(site.Request(root + path, "GET"));
        }
        Check(site.Request(root + "/api/pos/pair", "POST"));
        Check(!site.Request(root + "/satis", "POST"));
        Check(!site.Request(root + "/api/pos", "TRACE"));
        var sale = root + "/satis";
        Check(site.CanNavigate(sale, null, false, true));
        Check(!site.CanNavigate(sale, sale, true, false));
        Check(site.CanNavigate(sale, sale, true, true));
        Check(site.CanNavigate(sale, sale, false, true));
        Check(site.CanNavigate(root + "/satis/paket", sale, true, false));
        Check(!site.CanNavigate("https://external.test/satis", sale, true, true));
        // Local hub: the page's own address set does not grow; only the till's carrier reaches the local network.
        foreach (var local in new[] { "http://192.168.1.20:47820/v1/komut", "https://192.168.1.20:47820/v1/durum", "http://10.0.0.5/v1/merhaba", "ws://192.168.1.20:47820/" }) {
            Check(!site.Request(local, "GET"));
            Check(!site.Request(local, "POST"));
            Check(!site.Screen(local));
        }
        Check(Policy.HubPort(null) == 47820 && Policy.HubPort(47900) == 47900 && Policy.HubPort(80) == 47820 && Policy.HubPort(70000) == 47820 &&
            Policy.HubPort("47900") == 47820 && Policy.HubPort(47821) == 47820);
        var rules = Policy.FirewallAdd(@"C:\Program Files\KasaSube\KasaSube.exe", 47900);
        Check(rules.Length == 2 && rules[0].Contains("protocol=TCP localport=47900") && rules[1].Contains("protocol=UDP localport=47821") &&
            rules.All(r => r.Contains("dir=in action=allow") && r.Contains("program=\"C:\\Program Files\\KasaSube\\KasaSube.exe\"") &&
                r.Contains("profile=private,domain") && !r.Contains("public")));
        Check(Policy.FirewallRemove().Length == 2 && Policy.FirewallRemove().All(r => r.StartsWith("advfirewall firewall delete rule name=\"IsletmeKontrol Kasa")));
        var refused = false;
        try { Policy.FirewallAdd("C:\\a\" dir=out", 47820); } catch (ArgumentException) { refused = true; }
        Check(refused);
        Console.WriteLine("Passed {0} branch policy checks.", count);
        Console.WriteLine("Passed {0} bridge checks.", BridgeTests.Run());
        Console.WriteLine("Passed {0} fiscal checks.", FiscalTests.Run());
    }
}
