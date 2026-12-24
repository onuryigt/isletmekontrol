using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

static class BridgeTests
{
    private static int count;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Bridge check failed: " + what);
        count++;
    }

    static void Until(Func<bool> done, string what)
    {
        for (var i = 0; i < 400 && !done(); i++) Thread.Sleep(10);
        Check(done(), what);
    }

    static string Hex(byte[] bytes) { return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant(); }

    sealed class FakePorts : IPrinterPorts
    {
        public readonly List<string> Sent = new List<string>();
        public Func<string, Exception> Fail = _ => null;
        public IList<string> Installed() { return new List<string> { "POS-80", "Microsoft Print to PDF" }; }
        private Task Send(string where, byte[] bytes)
        {
            var error = Fail(where);
            if (error != null) throw error;
            lock (Sent) Sent.Add(where + " " + Hex(bytes));
            return Task.FromResult(0);
        }
        public Task Network(string host, int port, byte[] bytes, CancellationToken stop) { return Send("ag " + host + ":" + port, bytes); }
        public Task Queue(string printer, byte[] bytes, string title, CancellationToken stop) { return Send("usb " + printer, bytes); }
        public int Count { get { lock (Sent) return Sent.Count; } }
        public readonly Dictionary<string, string> Macs = new Dictionary<string, string>();
        public readonly HashSet<string> Down = new HashSet<string>();
        public List<string> Nets = new List<string> { "192.168.1" };
        public Task<bool> Reachable(string host, int port, CancellationToken stop) { return Task.FromResult(!Down.Contains(host) && Macs.ContainsKey(host)); }
        public string Mac(string host) { string mac; return Macs.TryGetValue(host, out mac) ? mac : null; }
        public IList<string> Networks() { return Nets; }
        public Task<List<string>> Discover(CancellationToken stop) { return Task.FromResult(Macs.Keys.Where(h => !Down.Contains(h)).OrderBy(h => h).ToList()); }
    }

    sealed class FakeLink : IBridgeLink
    {
        public readonly List<string> Calls = new List<string>();
        public string Jobs = "[]";
        public Action<string, string> Push;
        public const string PrinterList =
            "[{\"id\":\"p1\",\"name\":\"Kasa\",\"connection\":\"NETWORK\",\"host\":\"192.168.1.50\",\"port\":9100,\"columns\":32}," +
            "{\"id\":\"p2\",\"name\":\"Mutfak\",\"connection\":\"USB\",\"usbName\":\"pos-80\"}," +
            "{\"id\":\"p3\",\"name\":\"Bar\",\"connection\":\"USB\",\"usbName\":\"Yok\"}]";

        public Task<BridgeReply> Send(string method, string path, object body, int timeoutMs, CancellationToken stop)
        {
            lock (Calls) Calls.Add(method + " " + path + " " + (body == null ? "" : Json.Write(body)));
            var reply = "{\"ok\":true}";
            if (path == "/hello") reply = "{\"bridgeId\":\"b\",\"printers\":" + PrinterList + "}";
            if (path == "/jobs") reply = "{\"jobs\":" + Jobs + "}";
            return Task.FromResult(new BridgeReply { Status = 200, Body = Json.Parse(reply) });
        }

        public async Task Stream(Action open, Action<string, string> message, CancellationToken stop)
        {
            Push = message;
            open();
            await Task.Delay(Timeout.Infinite, stop);
        }

        public List<string> Matching(string part) { lock (Calls) return Calls.Where(c => c.Contains(part)).ToList(); }
    }

    static string Job(string id, string printer, int attempt)
    {
        return "{\"id\":\"" + id + "\",\"attempt\":" + attempt + ",\"copies\":1,\"printer\":{\"id\":\"" + printer + "\"},\"content\":\"Merhaba\"}";
    }

    public static int Run()
    {
        // --- JSON
        var parsed = Json.Parse("{\"a\":[1,2.5,true,null,\"x\\n\\u00e7\"],\"b\":{}}");
        Check(Json.Write(parsed) == "{\"a\":[1,2.5,true,null,\"x\\nç\"],\"b\":{}}", "json round trip");
        foreach (var bad in new[] { "", "{", "[1,]", "{\"a\":1}x", "nul" }) {
            var threw = false;
            try { Json.Parse(bad); } catch (FormatException) { threw = true; }
            Check(threw, "json rejects " + bad);
        }

        // --- ESC/POS: byte-identical to apps/kasa-ajani/src/yazdirma/escpos.js
        var document = Json.Parse("{\"columns\":42,\"lines\":[" +
            "{\"kind\":\"text\",\"text\":\"DENEME SAYFASI\",\"align\":\"center\",\"bold\":true,\"size\":2}," +
            "{\"kind\":\"text\",\"text\":\"Türkçe: ğĞ üÜ şŞ ıİ öÖ çÇ ₺ “x” …\"}," +
            "{\"kind\":\"divider\",\"char\":\"=\"}," +
            "{\"kind\":\"text\",\"text\":\"Sağa dayalı uzun bir satır kelimelere bölünmeli ve taşmamalı aynen böyle\",\"align\":\"right\",\"invert\":true}," +
            "{\"kind\":\"text\",\"text\":\"Küçük yazı tipi B ile daha çok karakter sığar buraya bakalım nasıl\",\"font\":\"B\"}," +
            "{\"kind\":\"text\",\"text\":\"Üç kat\",\"size\":3}," +
            "{\"kind\":\"feed\"}," +
            "{\"kind\":\"qr\",\"value\":\"https://ornek.com/deneme\",\"text\":\"QR kod\"}," +
            "{\"kind\":\"barcode\",\"value\":\"8690000000012\"}," +
            "{\"kind\":\"barcode\",\"value\":\"ABC-123{x}\"}," +
            "{\"kind\":\"image\",\"raster\":{\"stride\":2,\"height\":3,\"bits\":\"/wCqVQGA\"}}," +
            "{\"kind\":\"image\",\"raster\":{\"stride\":2,\"height\":3,\"bits\":\"AAAA\"}}," +
            "{\"kind\":\"cut\"}," +
            "{\"kind\":\"text\",\"text\":\"son\"}" +
            "],\"cut\":true,\"openDrawer\":true,\"beep\":true}");
        var imageErrors = 0;
        var bytes = EscPos.Document(document, null, 2, () => imageErrors++);
        using (var sha = SHA256.Create())
            Check(bytes.Length == 1139 && Hex(sha.ComputeHash(bytes)) == "3b55476b9e1249bcc271c525a5b90724dc6bb64081f3b0fe4f909ced9117993b", "escpos digest " + bytes.Length);
        Check(imageErrors == 1, "invalid logo reported once");
        Check(Hex(EscPos.Document(Json.Parse("{\"lines\":[{\"text\":\"a\"}],\"cut\":false}"), 32, 1, null)) ==
            "1b401b740d1b61001b45001d21001d4200610a1d42001d21001b45001b61001b6402", "escpos plain line");
        Check(string.Join("|", EscPos.Wrap("aaa bbbbbbbbbbbb  cc\n\ndd", 5)) == "aaa|bbbbb|bbbbb|bb cc||dd", "wrap");
        Check(string.Join("|", EscPos.Wrap("  Latte      135,00\n               x", 19)) == "  Latte      135,00|               x", "wrap keeps columns");
        Check(string.Join("|", EscPos.Wrap("GENEL TOPLAM        880,00", 22)) == "GENEL TOPLAM    880,00", "wrap narrows the gap");
        Check(string.Join("|", EscPos.Wrap("Uzun ürün adı   1.880,00", 12)) == "Uzun ürün|adı 1.880,00", "wrap splits words last");
        Check(Hex(EscPos.Text("ğİ€\u0001x\ty")) == "a798d5782079", "cp857");
        // Rows are measured as printed: "₺" takes two columns, CR none, an emoji one.
        Func<string, string> printed = text => {
            var row = EscPos.Document(new Dictionary<string, object> { { "lines", new List<object> { new Dictionary<string, object> { { "text", text } } } }, { "cut", false } }, 32, 1, null);
            var ascii = Encoding.ASCII.GetString(row);
            var from = ascii.IndexOf("\u001dB\0", StringComparison.Ordinal) + 3;
            return ascii.Substring(from, ascii.IndexOf("\u001dB\0", from, StringComparison.Ordinal) - from);
        };
        Check(printed("GENEL TOPLAM" + "₺880,00".PadLeft(20)) == "GENEL TOPLAM" + "TL880,00".PadLeft(20) + "\n", "lira sign keeps the row on one line");
        Check(printed("Latte" + "135,00".PadLeft(27) + "\r") == "Latte" + "135,00".PadLeft(27) + "\n", "CR takes no column");
        Check(printed("Cay \ud83d\ude00" + "15,00".PadLeft(27)) == "Cay ?" + "15,00".PadLeft(27) + "\n", "emoji takes one column");
        Check(Hex(EscPos.Text("\ude00\ud83d\ude00\ud83d")) == "3f3f3f", "split emoji");
        var clock = System.Diagnostics.Stopwatch.StartNew();
        Check(string.Join("|", EscPos.Wrap("Latte" + new string(' ', 60000) + "135,00", 20)) == "Latte         135,00" && clock.ElapsedMilliseconds < 1500, "wide gap is quick");

        Check(EscPos.Status(new byte[] { 0x12, 0x12 }, 2) == null && EscPos.Status(new byte[] { 0x16, 0x12 }, 2).Code == "COVER_OPEN" &&
            EscPos.Status(new byte[] { 0x32, 0x12 }, 2).Code == "PAPER_OUT" && EscPos.Status(new byte[] { 0x12, 0x72 }, 2).Code == "PAPER_OUT" &&
            EscPos.Status(new byte[] { 0xff, 0xff }, 2) == null && EscPos.Status(new byte[] { 0x16, 0 }, 1) == null, "printer status");
        var rows = new List<string>();
        var drawn = EscPos.Document(document, null, 1, null, (text, columns, align, bold, size, invert) => {
            rows.Add(columns + ":" + align + ":" + (bold ? "b" : "") + size + (invert ? "i" : "") + ":" + text);
            return new byte[] { 0xee };
        });
        Check(rows[0] == "42:center:b2:DENEME SAYFASI" && rows[1].StartsWith("42:left:1:Türkçe") && rows[2] == "42:left:1:" + new string('=', 42) &&
            rows.Contains("56:left:1:Küçük yazı tipi B ile daha çok karakter sığar buraya") && rows.Contains("42:center:1:QR kod") &&
            rows[rows.Count - 1] == "42:left:1:son", "drawn rows " + string.Join(" / ", rows));
        Check(Hex(drawn).IndexOf(Hex(EscPos.Text("DENEME")), StringComparison.Ordinal) < 0 && Hex(drawn).Contains("1d286b"), "drawn document keeps native QR, sends no text");

        // --- Bridge
        var folder = Path.Combine(Path.GetTempPath(), "kasa-kopru-" + Guid.NewGuid().ToString("N"));
        try {
            var link = new FakeLink { Jobs = "[" + Job("j0", "p1", 1) + "]" };
            var ports = new FakePorts();
            ports.Macs["192.168.1.50"] = "AA-AA-AA-AA-AA-01";
            var bells = 0;
            var bridge = new Bridge(link, ports, folder, null, () => bells++) { MinBackoffMs = 10 };
            bridge.HubReport = () => new Dictionary<string, object> { { "addresses", new List<object> { "192.168.1.20" } }, { "port", 47820 }, { "epoch", null } };
            var stop = new CancellationTokenSource();
            var running = bridge.Run(stop.Token);
            Until(() => bridge.Connected, "connects");
            var hellos = link.Matching("POST /hello");
            Check(hellos.Count == 2 && hellos[0].Contains("\"print\":[]") && hellos[1].Contains("\"id\":\"p1\"") &&
                hellos[1].Contains("\"id\":\"p2\"") && !hellos[1].Contains("\"id\":\"p3\""), "hello reports reachable printers");
            Check(hellos.All(h => h.Contains("\"hub\":{\"addresses\":[\"192.168.1.20\"],\"port\":47820,\"epoch\":null}")), "hello reports the hub capability");
            Check(bridge.Printers.Single(p => p.Id == "p2").UsbName == "POS-80" && bridge.Printers.Single(p => p.Id == "p3").Problem != null, "usb printer matched by name");

            // A job waiting in the panel is pulled and printed once.
            Until(() => link.Matching("/jobs/j0/ack").Count == 2, "pulled job acknowledged");
            Check(link.Matching("/jobs/j0/ack")[0].Contains("RECEIVED") && link.Matching("/jobs/j0/ack")[1].Contains("PRINTED"), "received then printed");
            Check(ports.Count == 1 && ports.Sent[0].StartsWith("ag 192.168.1.50:9100 1b401b740d"), "network bytes sent");

            // The same job offered again is not printed again.
            link.Push("job", Job("j0", "p1", 1));
            Until(() => link.Matching("/jobs/j0/ack").Count == 3, "repeat acknowledged");
            Check(ports.Count == 1 && link.Matching("/jobs/j0/ack")[2].Contains("PRINTED"), "no second copy");

            // USB printer goes to the Windows queue under its installed name.
            link.Push("job", Job("j1", "p2", 1));
            Until(() => link.Matching("/jobs/j1/ack").Count == 2, "usb job acknowledged");
            Check(ports.Sent[1].StartsWith("usb POS-80 "), "queue bytes sent");

            // A printer this PC cannot reach fails with a clear code.
            link.Push("job", Job("j2", "p3", 1));
            Until(() => link.Matching("/jobs/j2/ack").Count == 2, "missing printer acknowledged");
            Check(link.Matching("/jobs/j2/ack")[1].Contains("NO_PRINTER") && ports.Count == 2, "missing printer not printed");

            // Printer offline: nothing was printed, so the next attempt prints.
            ports.Fail = where => new PrintException("OFFLINE", "kapalı");
            link.Push("job", Job("j3", "p1", 1));
            Until(() => link.Matching("/jobs/j3/ack").Count == 2, "offline acknowledged");
            Check(link.Matching("/jobs/j3/ack")[1].Contains("\"errorCode\":\"OFFLINE\""), "offline code");
            link.Push("job", Job("j3", "p1", 1));
            Until(() => link.Matching("/jobs/j3/ack").Count == 3, "same failed attempt repeated");
            ports.Fail = _ => null;
            link.Push("job", Job("j3", "p1", 2));
            Until(() => link.Matching("/jobs/j3/ack").Count == 5, "retry acknowledged");
            Check(link.Matching("/jobs/j3/ack")[4].Contains("PRINTED") && link.Matching("/jobs/j3/ack")[4].Contains("\"attempt\":2") && ports.Count == 3, "retry printed");

            // Connection lost while sending: delivery is unknown and stays so.
            ports.Fail = where => new IOException("koptu");
            link.Push("job", Job("j4", "p1", 1));
            Until(() => link.Matching("/jobs/j4/ack").Count == 2, "broken delivery acknowledged");
            Check(link.Matching("/jobs/j4/ack")[1].Contains("DELIVERY_UNKNOWN"), "delivery unknown");
            ports.Fail = _ => null;
            link.Push("job", Job("j4", "p1", 2));
            Until(() => link.Matching("/jobs/j4/ack").Count == 3, "unknown delivery not retried");
            Check(link.Matching("/jobs/j4/ack")[2].Contains("DELIVERY_UNKNOWN") && ports.Count == 3, "no copy after unknown delivery");

            // The modem gave the printer a new address: the till finds it by its hardware address and prints there.
            Until(() => File.Exists(Path.Combine(folder, "yazici-adres.txt")), "printer hardware address remembered");
            ports.Macs.Remove("192.168.1.50");
            ports.Macs["192.168.1.77"] = "AA-AA-AA-AA-AA-01";
            ports.Macs["192.168.1.60"] = "BB-BB-BB-BB-BB-02";
            ports.Fail = where => where.StartsWith("ag 192.168.1.50:") ? new PrintException("OFFLINE", "yok") : null;
            link.Push("job", Job("j6", "p1", 1));
            Until(() => link.Matching("/jobs/j6/ack").Count == 2, "moved printer acknowledged");
            Check(link.Matching("/jobs/j6/ack")[1].Contains("PRINTED") && ports.Sent[ports.Count - 1].StartsWith("ag 192.168.1.77:9100 "), "printed at the new address");
            var moved = bridge.Printers.Single(p => p.Id == "p1");
            Check(moved.Moved == "192.168.1.77" && moved.Offline == null && moved.State.Contains("192.168.1.77"), "new address shown");
            // Gone altogether: the reason is spelled out and nothing is printed.
            ports.Fail = where => new PrintException("OFFLINE", "yok");
            ports.Down.Add("192.168.1.77");
            link.Push("job", Job("j7", "p1", 1));
            Until(() => link.Matching("/jobs/j7/ack").Count == 2, "missing printer diagnosed");
            Check(link.Matching("/jobs/j7/ack")[1].Contains("OFFLINE") && link.Matching("/jobs/j7/ack")[1].Contains("yanıt vermiyor"), "diagnosis: " + link.Matching("/jobs/j7/ack")[1]);
            ports.Nets = new List<string> { "10.0.0" };
            link.Push("job", Job("j7", "p1", 2));
            Until(() => link.Matching("/jobs/j7/ack").Count == 4, "other network diagnosed");
            Check(link.Matching("/jobs/j7/ack")[3].Contains("bu ağda değil"), "diagnosis names the network");
            ports.Nets = new List<string>();
            link.Push("job", Job("j7", "p1", 3));
            Until(() => link.Matching("/jobs/j7/ack").Count == 6, "no network diagnosed");
            Check(link.Matching("/jobs/j7/ack")[5].Contains("ağa bağlı değil"), "diagnosis: no network");
            ports.Nets = new List<string> { "192.168.1" };
            ports.Macs["192.168.1.50"] = "CC-CC-CC-CC-CC-03";
            ports.Down.Add("192.168.1.50");
            link.Push("job", Job("j7", "p1", 4));
            Until(() => link.Matching("/jobs/j7/ack").Count == 8, "address conflict diagnosed");
            Check(link.Matching("/jobs/j7/ack")[7].Contains("başka bir cihaz"), "diagnosis: another device");
            ports.Macs["192.168.1.50"] = "AA-AA-AA-AA-AA-01";
            ports.Down.Clear();
            ports.Macs.Remove("192.168.1.77");
            ports.Fail = _ => null;
            link.Push("job", Job("j7", "p1", 5));
            Until(() => link.Matching("/jobs/j7/ack").Count == 10, "printer back");
            Check(link.Matching("/jobs/j7/ack")[9].Contains("PRINTED") && bridge.Printers.Single(p => p.Id == "p1").State == "Hazır", "back to normal");
            var sentBefore = ports.Count;

            // Receipt modes: bills are drawn, kitchen tickets stay text, unless the operator chooses.
            Check(PrintModes.Drawn(PrintModes.Auto, "BILL") && PrintModes.Drawn(PrintModes.Auto, "TEST") && !PrintModes.Drawn(PrintModes.Auto, "KITCHEN") &&
                !PrintModes.Drawn(PrintModes.Auto, "VOID") && PrintModes.Drawn(PrintModes.Image, "KITCHEN") && !PrintModes.Drawn(PrintModes.Text, "BILL"), "receipt modes");
            var modes = new PrintModes(folder);
            modes.Set("p1", PrintModes.Image);
            Check(new PrintModes(folder).Get("p1") == PrintModes.Image && modes.Get("p2") == PrintModes.Auto, "mode remembered");
            modes.Set("p1", PrintModes.Auto);
            Check(new PrintModes(folder).Get("p1") == PrintModes.Auto, "mode reset");

            // Commands always get an answer.
            link.Push("command", "{\"id\":\"c1\",\"type\":\"DRAWER_OPEN\",\"payload\":{}}");
            Until(() => link.Matching("/commands/c1/result").Count == 1, "drawer answered");
            Check(link.Matching("/commands/c1/result")[0].Contains("\"ok\":true") && ports.Sent[sentBefore].EndsWith(" 1b700019fa"), "drawer pulse sent");
            link.Push("command", "{\"id\":\"c2\",\"type\":\"BELL\",\"payload\":{}}");
            Until(() => link.Matching("/commands/c2/result").Count == 1 && bells == 1, "bell rang");
            link.Push("command", "{\"id\":\"c3\",\"type\":\"SCALE_READ\"}");
            Until(() => link.Matching("/commands/c3/result").Count == 1, "unknown command answered");
            Check(link.Matching("/commands/c3/result")[0].Contains("UNSUPPORTED"), "unsupported code");
            link.Push("job", "{bozuk");
            stop.Cancel();
            running.Wait(2000);

            // After a restart the disk log still prevents a second copy.
            var link2 = new FakeLink { Jobs = "[" + Job("j0", "p1", 1) + "," + Job("j4", "p1", 3) + "," + Job("j5", "p1", 1) + "]" };
            var ports2 = new FakePorts();
            var bridge2 = new Bridge(link2, ports2, folder, null, null) { MinBackoffMs = 10 };
            var stop2 = new CancellationTokenSource();
            var running2 = bridge2.Run(stop2.Token);
            Until(() => link2.Matching("/jobs/j5/ack").Count == 2 && link2.Matching("/jobs/j0/ack").Count == 1 && link2.Matching("/jobs/j4/ack").Count == 1, "restart acknowledgements");
            Check(link2.Matching("/jobs/j0/ack")[0].Contains("PRINTED") && link2.Matching("/jobs/j4/ack")[0].Contains("DELIVERY_UNKNOWN") && ports2.Count == 1, "restart prints only the new job");
            stop2.Cancel();
            running2.Wait(2000);

            // Unreadable history stops printing instead of risking a copy.
            File.Delete(Path.Combine(folder, "basildi.txt"));
            Directory.CreateDirectory(Path.Combine(folder, "basildi.txt"));
            // Receipts the sale screen builds while the server is unreachable.
            var localPorts = new FakePorts();
            var local = new Bridge(new FakeLink(), localPorts, Path.Combine(folder, "yerel"), null, null);
            var localJob = Json.Parse("{\"id\":\"op1:p9:KITCHEN\",\"kind\":\"KITCHEN\",\"copies\":2,\"printer\":{\"id\":\"p9\",\"name\":\"Mutfak\",\"connection\":\"NETWORK\",\"host\":\"10.0.0.9\",\"port\":9100,\"columns\":42},\"document\":{\"columns\":42,\"lines\":[{\"text\":\"2 x Çay\"}],\"cut\":true}}");
            var first = local.PrintLocal(localJob).Result;
            Check((bool)first["ok"] && localPorts.Count == 1 && localPorts.Sent[0].StartsWith("ag 10.0.0.9:9100 ") && localPorts.Sent[0].Contains(Hex(EscPos.Text("2 x Çay"))), "local receipt printed on the printer the job carries");
            Check((bool)local.PrintLocal(localJob).Result["ok"] && localPorts.Count == 1, "local receipt is not printed twice");
            var again = new Bridge(new FakeLink(), localPorts, Path.Combine(folder, "yerel"), null, null);
            Check((bool)again.PrintLocal(localJob).Result["ok"] && localPorts.Count == 1, "local receipt stays printed after a restart");
            var drawer = local.PrintLocal(Json.Parse("{\"id\":\"op1:DRAWER\",\"kind\":\"DRAWER\",\"printer\":{\"id\":\"u1\",\"name\":\"POS-80\",\"connection\":\"USB\",\"usbName\":\"pos-80\"}}")).Result;
            Check((bool)drawer["ok"] && localPorts.Sent[1] == "usb POS-80 " + Hex(EscPos.Drawer()), "local drawer pulse goes to the USB printer");
            localPorts.Fail = _ => new PrintException("PAPER_OUT", "Kağıt bitti.");
            var paper = Json.Parse("{\"id\":\"op2:u1:RECEIPT\",\"kind\":\"RECEIPT\",\"printer\":{\"id\":\"u1\",\"name\":\"POS-80\",\"connection\":\"USB\",\"usbName\":\"POS-80\"},\"document\":{\"lines\":[{\"text\":\"x\"}]}}");
            var failedLocal = local.PrintLocal(paper).Result;
            Check(!(bool)failedLocal["ok"] && (string)failedLocal["code"] == "PAPER_OUT", "local receipt reports why it failed");
            localPorts.Fail = _ => null;
            Check((bool)local.PrintLocal(paper).Result["ok"] && localPorts.Count == 3, "a receipt that certainly did not print can be tried again");
            localPorts.Fail = _ => new IOException("yarım");
            var half = Json.Parse("{\"id\":\"op3:u1:RECEIPT\",\"kind\":\"RECEIPT\",\"printer\":{\"id\":\"u1\",\"name\":\"POS-80\",\"connection\":\"USB\",\"usbName\":\"POS-80\"},\"document\":{\"lines\":[{\"text\":\"x\"}]}}");
            Check((string)local.PrintLocal(half).Result["code"] == "DELIVERY_UNKNOWN", "an interrupted local receipt is reported as unknown");
            localPorts.Fail = _ => null;
            Check((string)local.PrintLocal(half).Result["code"] == "DELIVERY_UNKNOWN" && localPorts.Count == 3, "an interrupted local receipt is never sent again");
            Check((string)local.PrintLocal(Json.Parse("{\"id\":\"op4:x:RECEIPT\",\"printer\":{\"id\":\"x\",\"connection\":\"USB\",\"usbName\":\"Yok\"},\"document\":{\"lines\":[]}}")).Result["code"] == "NO_PRINTER", "local receipt for a missing printer is refused");

            var blocked = new Bridge(new FakeLink(), new FakePorts(), folder, null, null);
            Check(blocked.Blocked, "unreadable history blocks printing");
        } finally {
            try { Directory.Delete(folder, true); } catch (Exception) { }
        }
        return count;
    }

    /// <summary>Windows only: draws the test receipt as images and saves a picture of it.</summary>
    public static void Drawn(string folder)
    {
        foreach (var columns in new[] { 48, 42, 32 }) {
            var page = EscPos.TestPage("Deneme", columns, new DateTime(2026, 12, 19, 21, 0, 0));
            var bytes = EscPos.Document(page, columns, 1, null, Raster.Row);
            var text = EscPos.Document(page, columns, 1, null);
            Check(Hex(bytes).IndexOf(Hex(EscPos.Text("Türkçe")), StringComparison.Ordinal) < 0, "drawn receipt sends no characters");
            using (var picture = Raster.Preview(bytes, Raster.Dots(columns))) {
                var dark = 0;
                for (var y = 0; y < picture.Height; y += 2)
                    for (var x = 0; x < picture.Width; x += 2)
                        if (picture.GetPixel(x, y).R == 0) dark++;
                var share = dark * 400.0 / (picture.Width * picture.Height);
                Check(picture.Height > 200 && share > 3 && share < 45, "drawn receipt has ink: " + picture.Height + " rows, " + share.ToString("0.0") + "% dark");
                System.IO.Directory.CreateDirectory(folder);
                picture.Save(Path.Combine(folder, "deneme-" + columns + ".png"), System.Drawing.Imaging.ImageFormat.Png);
            }
            Console.WriteLine("Tamam: " + columns + " sütun, " + bytes.Length + " bayt resim (metin olarak " + text.Length + " bayt).");
        }
    }

    /// <summary>Real Windows check: raw bytes through a print queue whose port is a file.</summary>
    public static void Queue(string printer, string file)
    {
        var ports = new WindowsPorts();
        var installed = ports.Installed();
        Check(installed.Contains(printer), "printer listed: " + string.Join(", ", installed));
        var link = new FakeLink();
        var bridge = new Bridge(link, ports, Path.Combine(Path.GetTempPath(), "kasa-kuyruk-" + Guid.NewGuid().ToString("N")), Console.WriteLine, null);
        var target = new PanelPrinter { Id = "t", Name = "Deneme", Connection = "USB", UsbName = printer, Columns = 42 };
        bridge.Test(target).Wait(20000);
        var expected = EscPos.Document(EscPos.TestPage("Deneme", 42, DateTime.Now), 42, 1, null);
        byte[] got = new byte[0];
        for (var i = 0; i < 60 && got.Length != expected.Length; i++) {
            Thread.Sleep(500);
            try { if (File.Exists(file)) got = File.ReadAllBytes(file); } catch (IOException) { }
        }
        // The timestamp line may differ by a second; compare everything else.
        Check(got.Length == expected.Length, "queue delivered " + got.Length + " of " + expected.Length + " bytes");
        var same = 0;
        for (var i = 0; i < got.Length; i++) if (got[i] == expected[i]) same++;
        Check(got.Length - same <= 2, "queue bytes unchanged (" + (got.Length - same) + " differ)");
        Check(Hex(got).Contains(Hex(EscPos.Text("ğĞ üÜ şŞ ıİ öÖ çÇ"))), "Turkish letters intact");
        var missing = false;
        try { ports.Queue("Olmayan Yazici 123", new byte[] { 1 }, "x", CancellationToken.None).Wait(); }
        catch (AggregateException e) { missing = e.InnerException is PrintException && ((PrintException)e.InnerException).Code == "NO_PRINTER"; }
        Check(missing, "missing printer reports NO_PRINTER");
        Console.WriteLine("Tamam: " + got.Length + " bayt \"" + printer + "\" kuyruğundan değişmeden geçti.");
    }
}
