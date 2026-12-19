using System;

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
        Console.WriteLine("Passed {0} branch policy checks.", count);
        Console.WriteLine("Passed {0} bridge checks.", BridgeTests.Run());
    }
}
