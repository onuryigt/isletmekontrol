using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;

// Fiscal device layer and receipt workflow against the fake device (docs/pos-yazarkasa.md §6).
static class FiscalTests
{
    private static int count;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Fiscal check failed: " + what);
        count++;
    }

    static string Folder()
    {
        var path = Path.Combine(Path.GetTempPath(), "mali-sina-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(path);
        return path;
    }

    /// <summary>An order as the panel sends it: lines of [name, kuruş] at %10, department 1, paid in cash.</summary>
    static object Raw(string id, params object[] lines)
    {
        var items = new List<object>();
        double total = 0;
        for (var i = 0; i < lines.Length; i += 2) {
            var amount = Convert.ToDouble(lines[i + 1]);
            total += amount;
            items.Add(new Dictionary<string, object> { { "name", lines[i] }, { "quantity", 1000.0 }, { "unitPrice", amount }, { "amount", amount },
                { "vatRate", 10.0 }, { "department", 1.0 } });
        }
        return Json.Parse(Json.Write(new Dictionary<string, object> { { "number", id }, { "deviceId", "d1" }, { "payload", new Dictionary<string, object> {
            { "orderId", id }, { "amount", total }, { "lines", items }, { "discounts", new List<object>() },
            { "payments", new List<object> { new Dictionary<string, object> { { "type", "CASH" }, { "amount", total } } } } } } }));
    }

    static FiscalOrder Order(string id, params object[] lines) { return FiscalOrder.From(Raw(id, lines)); }

    static FiscalOrder Edit(string id, Action<Dictionary<string, object>> change, params object[] lines)
    {
        var raw = Json.Object(Raw(id, lines));
        change(Json.Object(raw["payload"]));
        return FiscalOrder.From(Json.Parse(Json.Write(raw)));
    }

    sealed class Rig
    {
        public readonly string Folder = FiscalTests.Folder();
        public readonly FakeFiscalDevice Device = new FakeFiscalDevice();
        public readonly List<string> Log = new List<string>();
        public FiscalWorker Worker;
        public Rig() { Restart(); }
        public string Path { get { return System.IO.Path.Combine(Folder, "d1.jsonl"); } }
        /// <summary>The till starts again: a new worker over the same journal and the same device.</summary>
        public FiscalWorker Restart() { return Worker = new FiscalWorker(Device, new FiscalJournal(Path), line => { lock (Log) Log.Add(line); }); }
        public FiscalEntry Entry(string id) { return Worker.Journal.Get(id); }
    }

    public static int Run()
    {
        Faults();
        Orders();
        Success();
        Idempotent();
        Sequence();
        Uncertain();
        TotalMismatch();
        Paper();
        Connection();
        HalfOpen();
        Reports();
        Journal();
        Skeletons();
        Host();
        return count;
    }

    static void Faults()
    {
        var table = new Dictionary<string, FiscalFault> { { "E-KAGIT", FiscalFault.PaperOut }, { "E-KAPAK", FiscalFault.CoverOpen }, { "E-MH", FiscalFault.FiscalMemoryFull } };
        Check(FiscalFaults.Translate(table, "E-KAGIT", null).Fault == FiscalFault.PaperOut, "vendor paper code maps to PaperOut");
        Check(FiscalFaults.Translate(table, "E-KAPAK", null).Code == "COVER_OPEN", "cover code");
        Check(FiscalFaults.Translate(table, "E-MH", null).Code == "FISCAL_MEMORY_FULL", "fiscal memory code");
        var unknown = FiscalFaults.Translate(table, "E-999", "tanımsız");
        Check(unknown.Fault == FiscalFault.Unknown && unknown.Message.Contains("E-999") && unknown.DeviceCode == "E-999", "unknown code is kept, not guessed");
        Check(FiscalFaults.Translate(null, null, null).Fault == FiscalFault.Unknown, "no table, no code");
        Check(new FiscalException(FiscalFault.Timeout, null).Uncertain && new FiscalException(FiscalFault.Offline, null).Uncertain, "lost answers are uncertain");
        Check(!new FiscalException(FiscalFault.PaperOut, null).Uncertain && !new FiscalException(FiscalFault.VatRejected, null).Uncertain, "refusals are certain");
    }

    static void Orders()
    {
        var o = Order("A1", "Çay", 2000, "Kebap", 30000);
        Check(o.Problem == null && o.Amount == 32000 && o.Items.Count == 2 && o.Items[1].UnitPrice == 30000 && o.Items[0].VatRate == 10, "order parses in kuruş");
        Check(o.Payments.Single().Type == FiscalPayment.Cash && o.Payments[0].Amount == 32000, "payment parses");
        Check(Edit("A2", p => p["amount"] = 20.5, "Çay", 2000).Problem != null, "fractional kuruş refused");
        Check(Edit("A3", p => Json.Object(Json.Array(p["lines"])[0])["vatRate"] = 1.5, "Çay", 2000).Problem.Contains("KDV"), "fractional VAT refused");
        Check(Edit("A4", p => Json.Object(Json.Array(p["payments"])[0])["amount"] = 1000.0, "Çay", 2000).Problem.Contains("Ödemeler"), "payments must equal total");
        Check(Edit("A5", p => p["amount"] = 1999.0, "Çay", 2000).Problem.Contains("Satırlar"), "lines must equal total");
        Check(Edit("A6", p => Json.Object(Json.Array(p["payments"])[0])["type"] = "ÇEK", "Çay", 2000).Problem != null, "unknown payment type refused");
        Check(FiscalOrder.From(Json.Parse("{\"number\":\"a b\"}")).Id == null, "bad order id refused");
        var discounted = Edit("A7", p => {
            p["amount"] = 1500.0;
            p["discounts"] = new List<object> { new Dictionary<string, object> { { "amount", 500.0 }, { "note", "İndirim" } } };
            Json.Object(Json.Array(p["payments"])[0])["amount"] = 1500.0;
        }, "Çay", 2000);
        Check(discounted.Problem == null && discounted.Discounts.Single().Value == 500, "discount parses");
        var rig = new Rig();
        Check(rig.Worker.Submit(discounted).Status == "DONE" && rig.Device.Receipts.Single().Total == 1500, "discount reaches the device");
        var bad = rig.Worker.Submit(Edit("A8", p => p["amount"] = 1.0, "Çay", 2000));
        Check(bad.Status == "FAILED" && bad.Code == "INVALID_ORDER" && rig.Device.Receipts.Count == 1, "invalid order never reaches the device");
    }

    static void Success()
    {
        var rig = new Rig();
        var r = rig.Worker.Submit(Order("S1", "Çay", 2000, "Kebap", 30000));
        Check(r.Status == "DONE" && r.ReceiptNo == "0001" && r.ZNo == "0001" && r.Amount == 32000 && !r.Recovered, "receipt printed");
        Check(rig.Device.Receipts.Count == 1 && rig.Device.Receipts[0].Items.Count == 2 && rig.Device.Receipts[0].Payments.Single().Amount == 32000, "device got the lines and payment");
        Check(rig.Entry("S1").State == FiscalEntry.Done && !rig.Entry("S1").Reported, "journal says done, not yet reported");
        Check(string.Join(",", rig.Device.Calls) == "Status,Begin,Item,Item,Subtotal,Pay,Close", "commands in order: " + string.Join(",", rig.Device.Calls));
        var body = r.Body();
        Check((string)body["status"] == "DONE" && (double)body["amount"] == 32000 && (string)body["receiptNo"] == "0001", "result body for the panel");
    }

    static void Idempotent()
    {
        var rig = new Rig();
        var order = Order("I1", "Çay", 2000);
        rig.Worker.Submit(order);
        var again = rig.Worker.Submit(order);
        Check(again.Duplicate && again.Status == "DONE" && again.ReceiptNo == "0001" && rig.Device.Receipts.Count == 1, "same order twice: one receipt");
        rig.Restart();
        Check(rig.Worker.Submit(order).Duplicate && rig.Device.Receipts.Count == 1, "same order after a restart: one receipt");
        // Two deliveries of the same order at the same moment.
        var both = new Rig();
        both.Device.DelayMs = 5;
        var twin = Order("I2", "Çay", 2000);
        var tasks = Enumerable.Range(0, 2).Select(_ => Task.Run(() => both.Worker.Submit(twin))).ToArray();
        Task.WaitAll(tasks);
        Check(both.Device.Receipts.Count == 1 && tasks.Count(t => t.Result.Duplicate) == 1 && tasks.All(t => t.Result.ReceiptNo == "0001"), "concurrent duplicate: one receipt");
    }

    static void Sequence()
    {
        var rig = new Rig();
        rig.Device.DelayMs = 2;
        var tasks = Enumerable.Range(1, 6).Select(i => Task.Run(() => rig.Worker.Submit(Order("Q" + i, "Çay", 2000 * i)))).ToArray();
        Task.WaitAll(tasks);
        Check(tasks.All(t => t.Result.Status == "DONE") && rig.Device.Receipts.Count == 6, "all queued orders printed");
        Check(rig.Device.MaxInside == 1, "one command at a time on the device");
        Check(rig.Device.Receipts.Select(p => p.Number).Distinct().Count() == 6, "receipts do not interleave");
        Check(rig.Device.Receipts.All(p => p.Total == p.Payments.Sum(x => x.Amount)), "each receipt has its own payments");
    }

    static void Uncertain()
    {
        // The receipt was printed, the answer was lost: the last receipt is asked, nothing is printed again.
        var rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Timeout, acted: true);
        var r = rig.Worker.Submit(Order("U1", "Çay", 2000));
        Check(r.Status == "DONE" && r.Recovered && r.ReceiptNo == "0001" && rig.Device.Receipts.Count == 1, "lost answer resolved from the last receipt");
        Check(rig.Device.Calls.Skip(rig.Device.Calls.IndexOf("Close")).Take(3).SequenceEqual(new[] { "Close", "Status", "Last" }), "asked before anything else");
        Check(rig.Worker.Submit(Order("U1", "Çay", 2000)).Duplicate && rig.Device.Receipts.Count == 1, "resent after resolution: still one");

        // The answer was lost and the device cannot be asked: uncertain, then asked again, printed once.
        rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Offline, acted: true);
        r = rig.Worker.Submit(Order("U2", "Çay", 2000));
        Check(r.Status == "UNKNOWN" && rig.Entry("U2").State == FiscalEntry.Uncertain && rig.Device.Receipts.Count == 1, "cannot ask: unknown, never reprinted");
        Check(r.Body()["status"] as string == "UNKNOWN" && !r.Body().ContainsKey("receiptNo"), "unknown result body");
        rig.Device.Unplugged = false;
        r = rig.Worker.Submit(Order("U2", "Çay", 2000));
        Check(r.Status == "DONE" && r.Recovered && rig.Device.Receipts.Count == 1, "resent uncertain order: query finds the receipt, no second one");

        // Not printed, receipt left open, device gone: unknown; when it is back the open receipt is cancelled and the order printed once.
        rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Offline, acted: false);
        r = rig.Worker.Submit(Order("U3", "Çay", 2000));
        Check(r.Status == "UNKNOWN" && rig.Device.HasOpenReceipt && rig.Device.Receipts.Count == 0, "unprinted, unknown");
        rig.Device.Unplugged = false;
        r = rig.Worker.Submit(Order("U3", "Çay", 2000));
        Check(r.Status == "DONE" && r.Recovered && rig.Device.Receipts.Count == 1 && rig.Device.Cancelled == 1, "query says not printed: open one cancelled, printed once");

        // Timeout without printing and the device answers the query: certain, not printed.
        rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Pay, FiscalFault.Timeout);
        r = rig.Worker.Submit(Order("U4", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "TIMEOUT" && rig.Device.Receipts.Count == 0 && !rig.Device.HasOpenReceipt && rig.Device.Cancelled == 1, "timeout before close: asked, cancelled, failed");

        // The last receipt changed but does not fit the order: never printed again, left to a person.
        rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Timeout, acted: true);
        var odd = Order("U5", "Çay", 2000);
        rig.Device.Fail(FakeFiscalDevice.Step.Last, FiscalFault.Timeout);
        r = rig.Worker.Submit(odd);
        Check(r.Status == "UNKNOWN", "query itself timed out: unknown");
        rig.Device.Receipts[0].Total = 1900;
        r = rig.Worker.Submit(odd);
        Check(r.Status == "UNKNOWN" && r.Code == "LAST_RECEIPT_MISMATCH" && rig.Entry("U5").Final && rig.Device.Receipts.Count == 1, "mismatching last receipt: manual, final");
        Check(rig.Worker.Submit(odd).Duplicate && rig.Device.Receipts.Count == 1, "manual case is never retried on the device");
    }

    static void TotalMismatch()
    {
        var rig = new Rig();
        rig.Device.SubtotalSkew = 1;
        var r = rig.Worker.Submit(Order("T1", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "TOTAL_MISMATCH" && r.Message.Contains("2001 / 2000"), "one kuruş off: failed");
        Check(rig.Device.Receipts.Count == 0 && rig.Device.Cancelled == 1 && !rig.Device.HasOpenReceipt && !rig.Device.Calls.Contains("Close") && !rig.Device.Calls.Contains("Pay"), "cancelled before payment and close");
        // Line amount and quantity × price disagree (weighed item rounding): the device's own total decides.
        rig = new Rig();
        var weighed = Edit("T2", p => {
            var line = Json.Object(Json.Array(p["lines"])[0]);
            line["quantity"] = 333.0;
            line["unitPrice"] = 6000.0;
        }, "Peynir", 2000);
        r = rig.Worker.Submit(weighed);
        Check(r.Status == "FAILED" && r.Code == "TOTAL_MISMATCH" && rig.Device.Receipts.Count == 0, "0.333 × 60.00 = 19.98 ≠ 20.00: cancelled");
        // KDV refused by the device.
        rig = new Rig();
        rig.Device.RejectedRates.Add(10);
        r = rig.Worker.Submit(Order("T3", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "VAT_REJECTED" && rig.Device.Receipts.Count == 0 && rig.Device.Cancelled == 1, "VAT refused: cancelled, failed");
    }

    static void Paper()
    {
        var rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Item, FiscalFault.PaperOut);
        var r = rig.Worker.Submit(Order("P1", "Çay", 2000, "Kebap", 30000));
        Check(r.Status == "FAILED" && r.Code == "PAPER_OUT" && r.Message.Contains("kâğıt") && rig.Device.Receipts.Count == 0 && !rig.Device.HasOpenReceipt, "paper out: failed, receipt cancelled");
        Check(!rig.Device.Calls.Contains("Last"), "a certain refusal needs no query");
        rig.Device.Fail(FakeFiscalDevice.Step.Begin, FiscalFault.CoverOpen);
        r = rig.Worker.Submit(Order("P2", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "COVER_OPEN" && rig.Device.Receipts.Count == 0, "cover open");
        rig.Device.Fail(FakeFiscalDevice.Step.Begin, FiscalFault.FiscalMemoryFull);
        Check(rig.Worker.Submit(Order("P3", "Çay", 2000)).Code == "FISCAL_MEMORY_FULL", "fiscal memory full");
        // After the roll is changed the panel sends a new order (new id); it prints.
        r = rig.Worker.Submit(Order("P4", "Çay", 2000));
        Check(r.Status == "DONE" && rig.Device.Receipts.Count == 1, "next order prints");
        Check(rig.Worker.Submit(Order("P1", "Çay", 2000)).Duplicate && rig.Device.Receipts.Count == 1, "a failed order is not retried under the same id");
    }

    static void Connection()
    {
        // Cable pulled while the items go in: the device cannot be asked, so unknown.
        var rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Item, FiscalFault.Offline);
        var r = rig.Worker.Submit(Order("C1", "Çay", 2000, "Kebap", 30000));
        Check(r.Status == "UNKNOWN" && rig.Entry("C1").State == FiscalEntry.Uncertain && rig.Device.HasOpenReceipt, "connection lost mid-receipt: unknown");
        // Another order while the device is gone: not printed.
        r = rig.Worker.Submit(Order("C2", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "PREVIOUS_UNCERTAIN" && rig.Device.Receipts.Count == 0, "next order waits for the uncertain one");
        rig.Device.Unplugged = false;
        // The device is back; the next order first settles the earlier one.
        r = rig.Worker.Submit(Order("C3", "Çay", 2000));
        var c1 = rig.Entry("C1");
        Check(c1.State == FiscalEntry.Failed && c1.Code == "NOT_ISSUED" && c1.Recovered && !c1.Reported, "earlier order settled as not issued, to be reported");
        Check(r.Status == "DONE" && rig.Device.Receipts.Count == 1 && rig.Device.Cancelled == 1, "then the new order prints");
        // Not connected at all at start.
        rig = new Rig();
        rig.Device.Unplugged = true;
        r = rig.Worker.Submit(Order("C4", "Çay", 2000));
        Check(r.Status == "FAILED" && r.Code == "OFFLINE" && rig.Entry("C4").State == FiscalEntry.Failed && rig.Device.Receipts.Count == 0, "offline before start: certain failure");
    }

    static void HalfOpen()
    {
        // Crash in the middle: the journal says started, the device holds an open receipt.
        var rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Pay, FiscalFault.Offline);
        rig.Worker.Submit(Order("H1", "Çay", 2000));
        rig.Device.Unplugged = false;
        rig.Restart();
        var outcomes = rig.Worker.Recover();
        Check(outcomes.Count == 1 && outcomes[0].Status == "FAILED" && outcomes[0].Recovered && outcomes[0].Code == "NOT_ISSUED", "half-open receipt cancelled at start and reported");
        Check(!rig.Device.HasOpenReceipt && rig.Device.Cancelled == 1 && rig.Device.Receipts.Count == 0, "device clean");
        // Crash after the receipt came out: at start it is found and reported as done.
        rig = new Rig();
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Offline, acted: true);
        rig.Worker.Submit(Order("H2", "Çay", 2000));
        rig.Device.Unplugged = false;
        rig.Restart();
        outcomes = rig.Worker.Recover();
        Check(outcomes.Single().Status == "DONE" && outcomes[0].ReceiptNo == "0001" && rig.Device.Receipts.Count == 1, "printed before the crash: found, not printed again");
        // An open receipt nobody recorded (opened by hand on the device).
        rig = new Rig();
        rig.Device.Begin();
        Check(rig.Worker.Recover().Count == 0 && !rig.Device.HasOpenReceipt && rig.Log.Any(l => l.Contains("yarım fiş")), "unrecorded open receipt cancelled at start");
        rig.Device.Begin();
        Check(rig.Worker.Submit(Order("H3", "Çay", 2000)).Status == "DONE" && rig.Device.Receipts.Count == 1, "open receipt found before printing is cancelled first");
    }

    static void Reports()
    {
        var rig = new Rig();
        rig.Worker.Submit(Order("R1", "Çay", 2000));
        rig.Worker.Submit(Order("R2", "Kebap", 30000));
        var x = rig.Worker.Report(false);
        Check(!x.Z && x.Total == 32000 && x.Number == "0001", "X report");
        var z = rig.Worker.Report(true);
        Check(z.Z && z.Total == 32000, "Z report");
        Check(rig.Worker.Submit(Order("R3", "Çay", 2000)).ZNo == "0002", "receipts after Z carry the next Z");
        rig.Device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Offline);
        rig.Worker.Submit(Order("R4", "Çay", 2000));
        rig.Device.Unplugged = false;
        var refused = false;
        try { rig.Worker.Report(true); } catch (FiscalException e) { refused = e.Fault == FiscalFault.ReceiptOpen; }
        Check(refused, "no Z while an order is unsettled");
    }

    static void Journal()
    {
        var rig = new Rig();
        rig.Worker.Submit(Order("J1", "Çay", 2000));
        File.AppendAllText(rig.Path, "{\"id\":\"J2\",\"sta");
        rig.Restart();
        Check(!rig.Worker.Journal.Unreadable && rig.Entry("J1").State == FiscalEntry.Done, "torn last line ignored");
        Check(rig.Worker.Submit(Order("J1", "Çay", 2000)).Duplicate, "record survives");
        File.AppendAllText(rig.Path, "\nbozuk\n");
        rig.Restart();
        Check(rig.Worker.Journal.Unreadable, "damaged record detected");
        var r = rig.Worker.Submit(Order("J3", "Çay", 2000));
        Check(r.Status == "BLOCKED" && rig.Device.Receipts.Count == 1, "damaged record blocks printing");
        var text = Json.Write(new FiscalEntry { Id = "a\"b\nc", State = "DONE", Message = "ş\u0001" }.ToJson());
        Check(FiscalEntry.From(Json.Parse(text)).Id == "a\"b\nc" && !text.Contains("\n"), "entries are one line whatever they hold");
    }

    static void Skeletons()
    {
        var settings = FiscalDeviceSettings.From(Json.Parse("{\"id\":\"d1\",\"brand\":\"Hugin\",\"serial\":\"S1\",\"connection\":\"ETHERNET\",\"host\":\"192.168.1.70\",\"port\":4444}"));
        foreach (var brand in new[] { "Hugin", "Ingenico" }) {
            settings.Brand = brand;
            var device = FiscalDevices.Create(settings);
            Check(device != null && device.Brand == brand && device.State == FiscalLinkState.NotInstalled && device.StateMessage.Contains("takılı değil"), brand + " skeleton says not installed");
            var refused = 0;
            foreach (var call in new Action[] { device.Connect, () => device.Status(), device.Begin, () => device.Item(new FiscalItem()), () => device.Discount(1, ""),
                () => device.Subtotal(), () => device.Pay(new FiscalTender()), () => device.Close(), device.Cancel, () => device.LastReceipt(), () => device.Report(true) })
                try { call(); } catch (FiscalException e) { if (e.Fault == FiscalFault.NotInstalled) refused++; }
            Check(refused == 11, brand + " every call refuses");
            var worker = new FiscalWorker(device, new FiscalJournal(Path.Combine(Folder(), "d1.jsonl")), null);
            var r = worker.Submit(Order("K1", "Çay", 2000));
            Check(r.Status == "FAILED" && r.Code == "NOT_INSTALLED", brand + " order fails clearly");
        }
        settings.Brand = "Beko";
        Check(FiscalDevices.Create(settings) == null, "other brands are not driven from the till");
        Check(FiscalDeviceSettings.From(Json.Parse("{\"id\":\"../x\"}")) == null, "device id is a file name: checked");
    }

    sealed class Panel : IBridgeLink
    {
        public readonly List<string> Calls = new List<string>();
        public string Devices = "[{\"id\":\"d1\",\"brand\":\"Sahte\",\"serial\":\"S1\",\"connection\":\"USB\"}]";
        public List<object> Orders = new List<object>();
        public int ResultStatus = 200;
        public readonly List<Dictionary<string, object>> Results = new List<Dictionary<string, object>>();
        public Task<BridgeReply> Send(string method, string path, object body, int timeoutMs, CancellationToken stop)
        {
            lock (Calls) Calls.Add(method + " " + path + " " + Json.Write(body));
            if (path == "/fiscal/poll")
                return Task.FromResult(new BridgeReply { Status = 200, Body = Json.Parse("{\"enabled\":true,\"devices\":" + Devices + ",\"orders\":" + Json.Write(Orders) + "}") });
            if (ResultStatus == 200) Results.Add(new Dictionary<string, object>(Json.Object(Json.Parse(Json.Write(body)))) { { "path", path } });
            return Task.FromResult(new BridgeReply { Status = ResultStatus, Body = Json.Parse("{\"status\":\"DONE\"}") });
        }
        public Task Stream(Action open, Action<string, string> message, CancellationToken stop) { return Task.Delay(Timeout.Infinite, stop); }
    }

    static void Host()
    {
        var panel = new Panel();
        var device = new FakeFiscalDevice();
        var folder = Folder();
        var host = new FiscalHost(panel, s => s.Brand == "Sahte" ? device : FiscalDevices.Create(s), folder, null);
        host.Cycle(CancellationToken.None).Wait();
        Check(host.Enabled && host.Report().Count == 1 && Json.Text(host.Report()[0], "state") == "CONNECTED" && Json.Text(host.Report()[0], "protocol") == "GMP3_LOCAL", "device state for hello");
        panel.Orders = new List<object> { Raw("ABCDEF000001", "Çay", 2000) };
        host.Cycle(CancellationToken.None).Wait();
        Check(panel.Results.Count == 1 && (string)panel.Results[0]["path"] == "/fiscal/orders/ABCDEF000001/result" && (string)panel.Results[0]["status"] == "DONE"
            && (double)panel.Results[0]["amount"] == 2000 && (string)panel.Results[0]["receiptNo"] == "0001", "order printed and reported");
        // The panel offers the same order again (its answer was lost): the result goes again, the receipt does not.
        host.Cycle(CancellationToken.None).Wait();
        Check(device.Receipts.Count == 1 && panel.Results.Count == 2 && (string)panel.Results[1]["receiptNo"] == "0001", "re-offered order: result resent, no second receipt");
        // The panel is unreachable for the result: it stays in the journal and goes with the next round.
        panel.Orders = new List<object> { Raw("ABCDEF000002", "Kebap", 30000) };
        panel.ResultStatus = 503;
        host.Cycle(CancellationToken.None).Wait();
        panel.Orders = new List<object>();
        panel.ResultStatus = 200;
        host.Cycle(CancellationToken.None).Wait();
        Check(device.Receipts.Count == 2 && panel.Results.Count == 3 && (string)panel.Results[2]["path"] == "/fiscal/orders/ABCDEF000002/result", "unsent result delivered later");
        var before = panel.Results.Count;
        host.Cycle(CancellationToken.None).Wait();
        Check(panel.Results.Count == before, "delivered results are not sent again");
        // Uncertain result: reported as unknown, then again once settled.
        device.Fail(FakeFiscalDevice.Step.Close, FiscalFault.Offline, acted: true);
        panel.Orders = new List<object> { Raw("ABCDEF000003", "Çay", 2000) };
        host.Cycle(CancellationToken.None).Wait();
        Check((string)panel.Results.Last()["status"] == "UNKNOWN", "uncertain reported as unknown");
        panel.Orders = new List<object>();
        before = panel.Results.Count;
        host.Cycle(CancellationToken.None).Wait();
        Check(panel.Calls.Last(c => c.Contains("/fiscal/poll")).Contains("DISCONNECTED") && panel.Results.Count == before, "lost device reported as disconnected; unknown not resent");
        device.Unplugged = false;
        host.Cycle(CancellationToken.None).Wait();
        Check((string)panel.Results.Last()["status"] == "DONE" && Json.True(panel.Results.Last(), "recovered") && (string)panel.Results.Last()["receiptNo"] == "0003"
            && device.Receipts.Count == 3, "device back: settled by itself, reported done, single receipt");
        // A device the till cannot drive, and a brand whose library is missing.
        panel.Devices = "[{\"id\":\"d2\",\"brand\":\"Hugin\",\"serial\":\"S2\",\"connection\":\"ETHERNET\",\"host\":\"192.168.1.70\",\"port\":4444}]";
        panel.Orders = new List<object> { Json.Parse(Json.Write(Raw("ABCDEF000004", "Çay", 2000)).Replace("\"d1\"", "\"d2\"")) };
        host.Cycle(CancellationToken.None).Wait();
        Check(Json.Text(host.Report().Single(), "state") == "NOT_INSTALLED" && (string)panel.Results.Last()["code"] == "NOT_INSTALLED", "Hugin without library: reported, order fails");
        panel.Orders = new List<object>();
        host.Cycle(CancellationToken.None).Wait();
        Check(panel.Calls.Any(c => c.Contains("NOT_INSTALLED") && c.Contains("/fiscal/poll")), "state goes to the panel");
        // Journals are per device, in the fiscal folder.
        Check(File.Exists(Path.Combine(folder, "d1.jsonl")) && File.Exists(Path.Combine(folder, "d2.jsonl")), "journal per device");
    }
}
