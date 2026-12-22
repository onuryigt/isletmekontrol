using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// In-app device bridge (docs/pos-6.md §3-§4). The till itself receives print
// jobs for this branch and sends them to the printers defined in the panel.
// No second program and no second pairing: it uses this terminal's own key.
//
// Double printing is the failure that matters. A job is recorded as "started"
// on disk before the first byte leaves, and as "printed" before the panel is
// told. After a crash a started job is reported as delivery unknown, never
// printed again.

internal sealed class BridgeReply
{
    public int Status;
    public object Body;
    public string Code { get { return Json.Text(Body, "code"); } }
}

internal interface IBridgeLink
{
    Task<BridgeReply> Send(string method, string path, object body, int timeoutMs, CancellationToken stop);
    /// <summary>Reads the live stream until it closes. `open` is called once headers arrive.</summary>
    Task Stream(Action open, Action<string, string> message, CancellationToken stop);
}

internal interface IPrinterPorts
{
    /// <summary>Names of the printers installed in Windows.</summary>
    IList<string> Installed();
    Task Network(string host, int port, byte[] bytes, CancellationToken stop);
    Task Queue(string printer, byte[] bytes, string title, CancellationToken stop);
    Task<bool> Reachable(string host, int port, CancellationToken stop);
    /// <summary>Hardware address of a device on the local network, or null.</summary>
    string Mac(string host);
    /// <summary>The local networks of this PC as "a.b.c".</summary>
    IList<string> Networks();
    /// <summary>Addresses on the local networks that answer on the printer port.</summary>
    Task<List<string>> Discover(CancellationToken stop);
}

internal sealed class PanelPrinter
{
    public string Id, Name, Connection, Host, UsbName;
    public int Port = 9100;
    public int? Columns;
    /// <summary>null when this till can print to it, otherwise why not.</summary>
    public string Problem;
    /// <summary>Why the printer did not answer at the last check; null when it did.</summary>
    public string Offline;
    /// <summary>Where the printer was found after its address changed.</summary>
    public string Moved;
    public string Address { get { return Moved ?? Host; } }
    public string State { get { return Problem ?? Offline ?? (Moved != null ? "Hazır. Adresi değişmiş: " + Moved + ". Panelde güncelleyin." : "Hazır"); } }

    public static PanelPrinter From(object raw)
    {
        var id = Json.Text(raw, "id");
        if (string.IsNullOrEmpty(id)) return null;
        var port = Json.Number(raw, "port");
        var columns = Json.Number(raw, "columns");
        return new PanelPrinter {
            Id = id,
            Name = Json.Text(raw, "name") ?? id,
            Connection = Json.Text(raw, "connection") ?? "",
            Host = (Json.Text(raw, "host") ?? "").Trim(),
            UsbName = (Json.Text(raw, "usbName") ?? "").Trim(),
            Port = port != null && port >= 1 && port <= 65535 ? (int)port.Value : 9100,
            Columns = columns != null && columns >= 16 && columns <= 80 ? (int?)columns.Value : null,
        };
    }

    public string Where
    {
        get {
            if (Connection == "NETWORK") return Host.Length > 0 ? "Ağ " + Host + ":" + Port + (Moved != null ? " → " + Moved : "") : "Ağ (adres girilmemiş)";
            if (Connection == "USB") return UsbName.Length > 0 ? "USB " + UsbName : "USB (ad girilmemiş)";
            return Connection;
        }
    }
}

/// <summary>Small "key TAB value" file, rewritten whole. Losing it only loses convenience.</summary>
internal sealed class Notes
{
    private readonly string path;
    private readonly Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.Ordinal);

    public Notes(string path)
    {
        this.path = path;
        try {
            if (File.Exists(path))
                foreach (var line in File.ReadAllLines(path, Encoding.UTF8)) {
                    var tab = line.IndexOf('\t');
                    if (tab > 0) values[line.Substring(0, tab)] = line.Substring(tab + 1);
                }
        } catch (Exception) { }
    }

    public string Get(string key) { string value; lock (values) return values.TryGetValue(key, out value) ? value : null; }

    public void Set(string key, string value)
    {
        lock (values) {
            if (value == null ? !values.Remove(key) : (values.ContainsKey(key) && values[key] == value)) return;
            if (value != null) values[key] = value;
            try {
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                File.WriteAllLines(path, values.Select(v => v.Key + "\t" + v.Value), Encoding.UTF8);
            } catch (Exception) { }
        }
    }
}

/// <summary>Append-only set of ids kept on disk. Unreadable history blocks printing.</summary>
internal sealed class IdLog
{
    private readonly string path;
    private readonly HashSet<string> ids = new HashSet<string>(StringComparer.Ordinal);
    public bool Unreadable { get; private set; }

    public IdLog(string path)
    {
        this.path = path;
        try {
            if (Directory.Exists(path)) Unreadable = true;
            if (File.Exists(path))
                foreach (var line in File.ReadAllLines(path, Encoding.UTF8))
                    if (line.StartsWith("-", StringComparison.Ordinal)) ids.Remove(line.Substring(1));
                    else if (line.Length > 0) ids.Add(line);
        } catch (Exception) {
            Unreadable = true;
        }
    }

    public bool Has(string id) { return ids.Contains(id); }
    public int Count { get { return ids.Count; } }

    public void Add(string id)
    {
        if (id.IndexOf('\n') >= 0 || id.IndexOf('\r') >= 0 || id.StartsWith("-", StringComparison.Ordinal)) throw new IOException("Geçersiz iş kimliği.");
        if (!ids.Add(id)) return;
        Append(id);
    }

    /// <summary>Takes an id back, for a job known not to have reached the printer.</summary>
    public void Remove(string id)
    {
        if (ids.Remove(id)) Append("-" + id);
    }

    private void Append(string id)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        using (var file = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.Read)) {
            var bytes = Encoding.UTF8.GetBytes(id + "\n");
            file.Write(bytes, 0, bytes.Length);
            file.Flush(true);
        }
    }
}

internal sealed class Bridge
{
    public const string Version = "kasa-1";
    private const int PrintTimeoutMs = 50000, CommandTimeoutMs = 4500, MaxBackoffMs = 30000;

    private readonly IBridgeLink link;
    private readonly IPrinterPorts ports;
    private readonly IdLog printed, started;
    private readonly Action<string> log;
    private readonly Action bell;
    private readonly object gate = new object();
    private readonly Dictionary<string, Queue<Dictionary<string, object>>> queues = new Dictionary<string, Queue<Dictionary<string, object>>>();
    private readonly HashSet<string> busy = new HashSet<string>();
    private readonly Dictionary<string, int> active = new Dictionary<string, int>();
    private readonly Dictionary<string, Dictionary<string, object>> failed = new Dictionary<string, Dictionary<string, object>>();
    private readonly List<KeyValuePair<string, Dictionary<string, object>>> acks = new List<KeyValuePair<string, Dictionary<string, object>>>();
    private List<PanelPrinter> printers = new List<PanelPrinter>();
    private string reported = "";
    private bool flushing;
    /// <summary>Lets the till draw the text of a printer's receipts as an image (null: send characters).</summary>
    public Func<PanelPrinter, string, EscPos.RowRenderer> Drawing { get; set; }
    // Where each network printer really is: its hardware address, a changed address, the last failed check.
    private readonly Notes memory;
    private readonly Dictionary<string, string> moved = new Dictionary<string, string>();
    private readonly Dictionary<string, string> offline = new Dictionary<string, string>();
    private readonly Dictionary<string, DateTime> remembered = new Dictionary<string, DateTime>();
    public int MinBackoffMs = 1000;
    public int HelloEveryMs = 60000;

    public bool Connected { get; private set; }
    public bool Blocked { get; private set; }
    public string LastError { get; private set; }
    public int PrintedCount { get; private set; }
    public event Action Changed;

    public Bridge(IBridgeLink link, IPrinterPorts ports, string folder, Action<string> log, Action bell)
    {
        this.link = link;
        this.ports = ports;
        this.log = log ?? (_ => { });
        this.bell = bell ?? (() => { });
        printed = new IdLog(Path.Combine(folder, "basildi.txt"));
        started = new IdLog(Path.Combine(folder, "baslandi.txt"));
        memory = new Notes(Path.Combine(folder, "yazici-adres.txt"));
        if (printed.Unreadable || started.Unreadable) Block("Baskı geçmişi okunamadı. Çift baskıyı önlemek için yazdırma durduruldu.");
    }

    public IList<PanelPrinter> Printers { get { lock (gate) return printers.ToList(); } }
    public int Waiting { get { lock (gate) return queues.Values.Sum(q => q.Count) + busy.Count; } }

    private void Block(string message)
    {
        Blocked = true;
        LastError = message;
        log(message);
        Notify();
    }

    private void Notify()
    {
        var changed = Changed;
        if (changed != null) try { changed(); } catch (Exception) { }
    }

    // ---------------------------------------------------------------- printers

    private static string Fold(string name)
    {
        return (name ?? "").Trim().ToUpperInvariant();
    }

    /// <summary>Marks which panel printers this till can reach.</summary>
    private List<PanelPrinter> Resolve(object reply)
    {
        IList<string> installed;
        try { installed = ports.Installed(); } catch (Exception) { installed = new List<string>(); }
        var list = new List<PanelPrinter>();
        foreach (var raw in Json.Array(Json.Get(reply, "printers")) ?? new List<object>()) {
            var p = PanelPrinter.From(raw);
            if (p == null) continue;
            if (p.Connection == "NETWORK") {
                if (p.Host.Length == 0) p.Problem = "Panelde yazıcının IP adresi girilmemiş.";
                lock (moved) {
                    string where;
                    if (moved.TryGetValue(p.Id, out where)) {
                        var cut = where.IndexOf('>');
                        if (where.Substring(0, cut) == p.Host) p.Moved = where.Substring(cut + 1);
                        else moved.Remove(p.Id);
                    }
                    offline.TryGetValue(p.Id + ">" + p.Host, out p.Offline);
                }
            } else if (p.Connection == "USB") {
                var match = installed.FirstOrDefault(n => Fold(n) == Fold(p.UsbName.Length > 0 ? p.UsbName : p.Name));
                if (match == null) p.Problem = "Bu bilgisayarda \"" + (p.UsbName.Length > 0 ? p.UsbName : p.Name) + "\" adlı yazıcı kurulu değil.";
                else p.UsbName = match;
            } else {
                p.Problem = "Bu bağlantı türü kasadan basılamaz.";
            }
            list.Add(p);
        }
        return list;
    }

    private Dictionary<string, object> Capabilities(List<PanelPrinter> list)
    {
        var ready = list.Where(p => p.Problem == null).ToList();
        var capabilities = new Dictionary<string, object> {
            { "print", ready.Select(p => (object)new Dictionary<string, object> { { "id", p.Id }, { "name", p.Name }, { "connection", p.Connection } }).ToList() },
            { "drawer", ready.Count > 0 }, { "bell", true }, { "barcode", false }, { "scale", false },
            { "customerDisplay", false }, { "ecr", Fiscal == null ? new List<object>() : Fiscal.Report() },
        };
        var hub = HubReport == null ? null : HubReport();
        if (hub != null) capabilities["hub"] = hub;
        return capabilities;
    }

    /// <summary>
    /// `capabilities.hub` (docs/pos-cevrimdisi.md §23.9): this PC's local addresses, hub port and,
    /// while it is the hub, the key generation. The panel offers only tills that report it.
    /// </summary>
    public Func<Dictionary<string, object>> HubReport { get; set; }

    /// <summary>The fiscal devices (ÖKC) attached to this till; reported in `capabilities.ecr` and woken by `fiscal` events.</summary>
    public FiscalHost Fiscal { get; set; }

    /// <summary>Tells the panel what this till can print; repeats once when the answer changes it.</summary>
    public async Task Hello(CancellationToken stop)
    {
        for (var round = 0; round < 2; round++) {
            List<PanelPrinter> known;
            lock (gate) known = printers;
            var capabilities = Capabilities(known);
            var reply = await link.Send("POST", "/hello", new Dictionary<string, object> {
                { "version", Version }, { "platform", "windows kasa" }, { "capabilities", capabilities },
            }, 10000, stop).ConfigureAwait(false);
            if (reply.Status != 200) throw new IOException(Problem(reply, "Panel köprüyü kabul etmedi"));
            var next = Resolve(reply.Body);
            var sent = Json.Write(capabilities);
            var wanted = Json.Write(Capabilities(next));
            lock (gate) { printers = next; reported = sent; }
            Notify();
            if (sent == wanted) return;
        }
    }

    /// <summary>Checks that every network printer answers, and says what is wrong when one does not.</summary>
    public async Task Health(CancellationToken stop)
    {
        List<PanelPrinter> list;
        lock (gate) list = printers.Where(p => p.Connection == "NETWORK" && p.Problem == null).ToList();
        foreach (var printer in list) {
            try { await Check(printer, stop).ConfigureAwait(false); }
            catch (OperationCanceledException) { throw; }
            catch (Exception e) { log("Yazıcı denetlenemedi (" + printer.Name + "): " + e.Message); }
        }
        if (list.Count > 0) Notify();
    }

    private void Remember(PanelPrinter printer)
    {
        lock (moved) {
            DateTime last;
            if (remembered.TryGetValue(printer.Id, out last) && DateTime.UtcNow - last < TimeSpan.FromMinutes(5)) return;
            remembered[printer.Id] = DateTime.UtcNow;
        }
        var mac = ports.Mac(printer.Address);
        if (mac != null) memory.Set(printer.Id, mac);
    }

    /// <summary>true when the printer answers, at its own address or at the one it moved to.</summary>
    private async Task<bool> Check(PanelPrinter printer, CancellationToken stop)
    {
        var key = printer.Id + ">" + printer.Host;
        if (await ports.Reachable(printer.Address, printer.Port, stop).ConfigureAwait(false)) {
            Remember(printer);
            lock (moved) offline.Remove(key);
            printer.Offline = null;
            return true;
        }
        string text;
        var networks = ports.Networks();
        var known = memory.Get(printer.Id);
        if (networks.Count == 0) {
            text = "Bu bilgisayar ağa bağlı değil. Kabloyu ya da Wi-Fi bağlantısını kontrol edin.";
        } else {
            if (known != null) {
                // The same device under another address: the modem handed it a new one.
                foreach (var address in await ports.Discover(stop).ConfigureAwait(false)) {
                    if (address == printer.Address || ports.Mac(address) != known) continue;
                    lock (moved) { moved[printer.Id] = printer.Host + ">" + address; offline.Remove(key); }
                    printer.Moved = address;
                    printer.Offline = null;
                    log("\"" + printer.Name + "\" yazıcısının adresi değişmiş: " + printer.Host + " yerine " + address + ". Fişler yeni adrese gönderilecek; panelde adresi güncelleyin.");
                    return true;
                }
            }
            if (printer.Moved != null) {
                lock (moved) moved.Remove(printer.Id);
                printer.Moved = null;
            }
            var dot = printer.Host.LastIndexOf('.');
            System.Net.IPAddress ip;
            var numeric = System.Net.IPAddress.TryParse(printer.Host, out ip) && dot > 0;
            var seen = numeric ? ports.Mac(printer.Host) : null;
            if (numeric && !networks.Contains(printer.Host.Substring(0, dot)))
                text = "Yazıcı adresi " + printer.Host + " bu ağda değil; bu bilgisayar " + string.Join(", ", networks.Select(n => n + ".x")) + " ağında. Modem değişmiş olabilir.";
            else if (known != null && seen != null && seen != known)
                text = "Bu adreste başka bir cihaz var. Yazıcının adresi değişmiş ya da çakışıyor; yazıcıya sabit IP verin.";
            else if (seen != null)
                text = "Yazıcı ağda görünüyor ama yazdırma kapısı (" + printer.Port + ") kapalı. Yazıcıyı kapatıp açın.";
            else
                text = "Yazıcı yanıt vermiyor. Güç, kablo ve ışıklarını kontrol edin.";
        }
        lock (moved) offline[key] = text;
        if (printer.Offline != text) log("\"" + printer.Name + "\": " + text);
        printer.Offline = text;
        return false;
    }

    private static string Problem(BridgeReply reply, string what)
    {
        var message = Json.Text(reply.Body, "message");
        return what + " (" + reply.Status + (string.IsNullOrEmpty(message) ? "" : ": " + message) + ").";
    }

    // ---------------------------------------------------------------- loop

    public async Task Run(CancellationToken stop)
    {
        var backoff = MinBackoffMs;
        while (!stop.IsCancellationRequested) {
            using (var session = CancellationTokenSource.CreateLinkedTokenSource(stop)) {
                try {
                    await Hello(session.Token).ConfigureAwait(false);
                    var refresh = Refresh(session.Token);
                    var health = Task.Run(async () => { try { await Health(session.Token).ConfigureAwait(false); } catch (Exception) { } });
                    await link.Stream(() => {
                        backoff = MinBackoffMs;
                        Connected = true;
                        LastError = Blocked ? LastError : null;
                        log("Yazıcı köprüsü panele bağlandı.");
                        Notify();
                        var ignored = Pull(session.Token);
                        Flush();
                        if (Fiscal != null) Fiscal.Wake();
                    }, Message, session.Token).ConfigureAwait(false);
                    session.Cancel();
                    try { await refresh.ConfigureAwait(false); } catch (OperationCanceledException) { }
                    if (!stop.IsCancellationRequested) log("Köprü akışı kapandı; yeniden bağlanılıyor.");
                } catch (OperationCanceledException) {
                } catch (Exception e) {
                    if (!stop.IsCancellationRequested) {
                        if (!Blocked) LastError = e.Message;
                        log("Köprü bağlantısı: " + e.Message);
                    }
                }
                session.Cancel();
            }
            Connected = false;
            Notify();
            try { await Task.Delay(backoff, stop).ConfigureAwait(false); } catch (OperationCanceledException) { }
            backoff = Math.Min(MaxBackoffMs, backoff * 2);
        }
    }

    /// <summary>Picks up printer changes made in the panel or in Windows while connected.</summary>
    private async Task Refresh(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested) {
            await Task.Delay(HelloEveryMs, stop).ConfigureAwait(false);
            try {
                await Hello(stop).ConfigureAwait(false);
                Flush();
                await Health(stop).ConfigureAwait(false);
            } catch (OperationCanceledException) {
                throw;
            } catch (Exception e) {
                log("Yazıcı listesi yenilenemedi: " + e.Message);
            }
        }
    }

    private void Message(string name, string data)
    {
        if (name == "ping") return;
        object body;
        try { body = Json.Parse(data); } catch (FormatException) { log("Akışta okunamayan olay (" + name + ")."); return; }
        if (name == "job") Receive(body);
        else if (name == "command") { var ignored = Command(body); }
        else if (name == "fiscal" && Fiscal != null) Fiscal.Wake();
    }

    private async Task Pull(CancellationToken stop)
    {
        var delay = MinBackoffMs;
        while (!stop.IsCancellationRequested) {
            try {
                var reply = await link.Send("GET", "/jobs", null, 10000, stop).ConfigureAwait(false);
                var jobs = Json.Array(Json.Get(reply.Body, "jobs"));
                if (reply.Status != 200 || jobs == null) throw new IOException(Problem(reply, "Bekleyen işler alınamadı"));
                foreach (var job in jobs) Receive(job);
                if (jobs.Count > 0) log(jobs.Count + " bekleyen yazdırma işi alındı.");
                return;
            } catch (OperationCanceledException) {
                return;
            } catch (Exception e) {
                log(e.Message);
            }
            try { await Task.Delay(delay, stop).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
            delay = Math.Min(MaxBackoffMs, delay * 2);
        }
    }

    // ---------------------------------------------------------------- jobs

    private static Dictionary<string, object> Result(int attempt, string status, string code = null, string error = null)
    {
        var body = new Dictionary<string, object> { { "attempt", attempt }, { "status", status } };
        if (code != null) body["errorCode"] = code;
        if (error != null) body["error"] = error.Length > 300 ? error.Substring(0, 300) : error;
        return body;
    }

    public void Receive(object raw)
    {
        var job = Json.Object(raw);
        var id = Json.Text(job, "id");
        if (Blocked || string.IsNullOrEmpty(id)) return;
        var attempt = (int)(Json.Number(job, "attempt") ?? 0);
        var key = Json.Text(Json.Get(job, "printer"), "id") ?? "";
        lock (gate) {
            if (printed.Has(id)) {
                log("İş " + id + " daha önce basılmış; yeniden basılmadı.");
                Ack(id, Result(attempt, "PRINTED"));
                return;
            }
            if (active.ContainsKey(id)) {
                active[id] = Math.Max(active[id], attempt);
                return;
            }
            if (started.Has(id)) {
                Ack(id, Result(attempt, "FAILED", "DELIVERY_UNKNOWN", "Baskı başlamış olabilir. Çıktıyı kontrol edin."));
                return;
            }
            Dictionary<string, object> before;
            if (failed.TryGetValue(id + ":" + attempt, out before)) {
                Ack(id, before);
                return;
            }
            active[id] = attempt;
            Queue<Dictionary<string, object>> queue;
            if (!queues.TryGetValue(key, out queue)) queues[key] = queue = new Queue<Dictionary<string, object>>();
            queue.Enqueue(job);
            Ack(id, Result(attempt, "RECEIVED"));
        }
        Pump();
        Notify();
    }

    /// <summary>One job at a time per printer, printers side by side.</summary>
    private void Pump()
    {
        lock (gate) {
            if (Blocked) return;
            foreach (var pair in queues) {
                if (pair.Value.Count == 0 || busy.Contains(pair.Key)) continue;
                var key = pair.Key;
                var job = pair.Value.Dequeue();
                busy.Add(key);
                Task.Run(async () => {
                    try { await Print(job).ConfigureAwait(false); }
                    catch (Exception e) { Block("Baskı sonucu kaydedilemedi: " + e.Message + " Diski kontrol edip kasayı yeniden açın."); }
                    lock (gate) busy.Remove(key);
                    Pump();
                    Notify();
                });
            }
        }
    }

    private PanelPrinter Find(object jobPrinter)
    {
        var id = Json.Text(jobPrinter, "id");
        lock (gate) {
            var known = printers.FirstOrDefault(p => p.Id == id);
            if (known != null) return known;
        }
        // A printer added in the panel after the last hello: use what the job carries.
        var fresh = Resolve(new Dictionary<string, object> { { "printers", new List<object> { jobPrinter } } });
        return fresh.Count > 0 ? fresh[0] : null;
    }

    private async Task Deliver(PanelPrinter printer, byte[] bytes, string title, Func<bool> late = null)
    {
        if (printer == null) throw new PrintException("NO_PRINTER", "Bu iş için yazıcı tanımlı değil.");
        if (printer.Problem != null) throw new PrintException("NO_PRINTER", printer.Problem);
        try {
            await Once(printer, bytes, title).ConfigureAwait(false);
        } catch (PrintException e) {
            // Nothing was printed. Find out why; if the printer only changed its address, print there.
            if (e.Code != "OFFLINE" || printer.Connection != "NETWORK" || (late != null && late())) throw;
            bool found;
            using (var limit = new CancellationTokenSource(20000)) {
                try {
                    var search = Check(printer, limit.Token);
                    // The sale screen must hear "not printed" while it still waits: the search ends with the job's time.
                    while (late != null && await Task.WhenAny(search, Task.Delay(250)).ConfigureAwait(false) != search)
                        if (late()) limit.Cancel();
                    found = await search.ConfigureAwait(false);
                }
                catch (Exception) { found = false; }
            }
            Notify();
            if (!found || (late != null && late())) throw new PrintException("OFFLINE", printer.Offline ?? e.Message);
            await Once(printer, bytes, title).ConfigureAwait(false);
        }
        if (printer.Connection == "NETWORK") {
            if (printer.Offline != null) { lock (moved) offline.Remove(printer.Id + ">" + printer.Host); printer.Offline = null; Notify(); }
            var ignored = Task.Run(() => { try { Remember(printer); } catch (Exception) { } });
        }
    }

    private async Task Once(PanelPrinter printer, byte[] bytes, string title)
    {
        using (var limit = new CancellationTokenSource()) {
            var work = printer.Connection == "NETWORK"
                ? ports.Network(printer.Address, printer.Port, bytes, limit.Token)
                : ports.Queue(printer.UsbName, bytes, title, limit.Token);
            if (await Task.WhenAny(work, Task.Delay(PrintTimeoutMs)).ConfigureAwait(false) != work) {
                limit.Cancel();
                throw new PrintException("DELIVERY_UNKNOWN", "Yazıcı zamanında yanıt vermedi.");
            }
            await work.ConfigureAwait(false);
        }
    }

    private async Task Print(Dictionary<string, object> job)
    {
        var id = Json.Text(job, "id");
        PrintException error = null;
        var begun = false;
        try {
            var printer = Find(Json.Get(job, "printer"));
            if (printer == null) throw new PrintException("NO_PRINTER", "Bu iş için yazıcı tanımlı değil.");
            if (printer.Problem != null) throw new PrintException("NO_PRINTER", printer.Problem);
            var columns = printer.Columns ?? (int?)Json.Number(Json.Get(job, "printer"), "columns");
            var document = Json.Get(Json.Get(job, "document"), "lines") != null
                ? Json.Get(job, "document")
                : EscPos.FromText(Json.Text(job, "content"), columns ?? 42);
            var copies = (int)Math.Min(30, Math.Max(1, Json.Number(job, "copies") ?? 1));
            var bytes = EscPos.Document(document, columns, copies, () => log("İş " + id + ": logo verisi geçersiz. Fiş logosuz yazdırılıyor."),
                Drawing == null ? null : Drawing(printer, Json.Text(job, "kind")));
            // From here a crash must not lead to a second copy.
            lock (gate) started.Add(id);
            begun = true;
            await Deliver(printer, bytes, "Fiş " + id).ConfigureAwait(false);
            lock (gate) printed.Add(id);
        } catch (PrintException e) {
            error = e;
        } catch (IOException e) {
            if (!begun) throw;
            error = new PrintException("DELIVERY_UNKNOWN", e.Message);
        } catch (Exception e) {
            error = new PrintException(begun ? "DELIVERY_UNKNOWN" : "DRIVER_ERROR", e.Message);
        }
        // A printer that was never reached printed nothing: the panel may retry.
        var certain = error != null && (!begun || error.Code == "OFFLINE" || error.Code == "NO_PRINTER" ||
            error.Code == "PAPER_OUT" || error.Code == "COVER_OPEN");
        if (error != null && begun && !certain) error = new PrintException("DELIVERY_UNKNOWN", error.Message);
        lock (gate) {
            if (certain && begun) started.Remove(id);
            var attempt = active[id];
            active.Remove(id);
            if (error == null) {
                PrintedCount++;
                Ack(id, Result(attempt, "PRINTED"));
            } else {
                log("Yazdırılamadı (" + id + ", " + error.Code + "): " + error.Message);
                var result = Result(attempt, "FAILED", error.Code, error.Message);
                if (certain) failed[id + ":" + attempt] = result;
                if (failed.Count > 500) failed.Clear();
                Ack(id, result);
            }
        }
    }

    /// <summary>Prints a receipt the sale screen built itself while the server was unreachable.
    /// The job carries its printer, so it works even when the till started without a connection.
    /// Returns ok, or the error code and message for the cashier. `late`: the time to send the
    /// job is over, so the search for a printer that does not answer ends and nothing more is sent.</summary>
    public async Task<Dictionary<string, object>> PrintLocal(object job, Func<bool> late = null)
    {
        var id = Json.Text(job, "id") ?? "";
        var key = "yerel:" + id;
        var begun = false;
        PrintException error = null;
        try {
            if (id.Length == 0 || id.Length > 200 || id.IndexOf('\n') >= 0 || id.IndexOf('\r') >= 0) throw new PrintException("DRIVER_ERROR", "Geçersiz iş.");
            lock (gate) {
                if (Blocked) throw new PrintException("DRIVER_ERROR", LastError ?? "Yazdırma durduruldu.");
                if (printed.Has(key)) return LocalResult(null);
                // An earlier try may have reached the printer: never print the same receipt twice.
                if (started.Has(key)) throw new PrintException("DELIVERY_UNKNOWN", "Bu fiş daha önce yazıcıya gönderildi; sonucu bilinmiyor.");
            }
            var printer = Find(Json.Get(job, "printer"));
            if (printer == null) throw new PrintException("NO_PRINTER", "Bu iş için yazıcı tanımlı değil.");
            if (printer.Problem != null) throw new PrintException("NO_PRINTER", printer.Problem);
            byte[] bytes;
            if (Json.Text(job, "kind") == "DRAWER") {
                bytes = EscPos.Drawer();
            } else {
                var document = Json.Get(job, "document");
                if (Json.Get(document, "lines") == null) throw new PrintException("DRIVER_ERROR", "Fiş içeriği boş.");
                var copies = (int)Math.Min(30, Math.Max(1, Json.Number(job, "copies") ?? 1));
                bytes = EscPos.Document(document, printer.Columns, copies, null, Drawing == null ? null : Drawing(printer, Json.Text(job, "kind")));
            }
            lock (gate) started.Add(key);
            begun = true;
            await Deliver(printer, bytes, "Fiş " + id, late).ConfigureAwait(false);
            lock (gate) { printed.Add(key); PrintedCount++; }
            return LocalResult(null);
        } catch (PrintException e) {
            error = e;
        } catch (Exception e) {
            error = new PrintException(begun ? "DELIVERY_UNKNOWN" : "DRIVER_ERROR", e.Message);
        }
        var certain = !begun || error.Code == "OFFLINE" || error.Code == "NO_PRINTER" || error.Code == "PAPER_OUT" || error.Code == "COVER_OPEN";
        if (certain && begun) lock (gate) { try { started.Remove(key); } catch (Exception) { } }
        if (!certain) error = new PrintException("DELIVERY_UNKNOWN", error.Message);
        log("Yerel fiş yazdırılamadı (" + id + ", " + error.Code + "): " + error.Message);
        return LocalResult(error);
    }

    private static Dictionary<string, object> LocalResult(PrintException error)
    {
        var result = new Dictionary<string, object> { { "ok", error == null } };
        if (error != null) { result["code"] = error.Code; result["error"] = error.Message; }
        return result;
    }

    /// <summary>Prints a test receipt on a panel printer, or on a Windows printer by name.</summary>
    public Task Test(PanelPrinter printer)
    {
        var document = EscPos.TestPage(printer.Name, printer.Columns ?? 42, DateTime.Now);
        return Deliver(printer, EscPos.Document(document, printer.Columns, 1, null, Drawing == null ? null : Drawing(printer, "TEST")), "Deneme fişi");
    }

    public Task Ring(PanelPrinter printer)
    {
        return Deliver(printer, EscPos.Beep(3, 2), "Zil");
    }

    public Task OpenDrawer(PanelPrinter printer)
    {
        return Deliver(printer, EscPos.Drawer(), "Çekmece");
    }

    // ---------------------------------------------------------------- acks

    private void Ack(string id, Dictionary<string, object> body)
    {
        lock (gate) acks.Add(new KeyValuePair<string, Dictionary<string, object>>(id, body));
        Flush();
    }

    /// <summary>Sends results in order. They wait in memory while the panel is unreachable;
    /// a lost PRINTED is repeated from the disk log when the panel offers the job again.</summary>
    public void Flush()
    {
        lock (gate) {
            if (flushing || acks.Count == 0) return;
            flushing = true;
        }
        Task.Run(async () => {
            var delay = 3000;
            for (;;) {
                KeyValuePair<string, Dictionary<string, object>> next;
                lock (gate) {
                    if (acks.Count == 0 || !Connected) { flushing = false; return; }
                    next = acks[0];
                }
                var drop = false;
                try {
                    var reply = await link.Send("POST", "/jobs/" + Uri.EscapeDataString(next.Key) + "/ack", next.Value, 10000, CancellationToken.None).ConfigureAwait(false);
                    if (reply.Status == 200 && Json.True(reply.Body, "ok")) drop = true;
                    else if (reply.Status >= 400 && reply.Status < 500 && reply.Status != 401 && reply.Status != 408 && reply.Status != 429 &&
                        !(reply.Status == 403 && reply.Code != "POS_BRIDGE_NOT_ASSIGNED") && !(reply.Status == 400 && reply.Code == "POS_BRIDGE_HELLO_REQUIRED")) {
                        log("Onay panelce reddedildi (" + next.Key + "): " + Problem(reply, "yanıt"));
                        drop = true;
                    }
                } catch (Exception e) {
                    log("Onay gönderilemedi: " + e.Message);
                }
                if (drop) { lock (gate) acks.Remove(next); continue; }
                await Task.Delay(delay).ConfigureAwait(false);
                delay = Math.Min(MaxBackoffMs, delay * 2);
            }
        });
    }

    public int PendingAcks { get { lock (gate) return acks.Count; } }

    // ---------------------------------------------------------------- commands

    private async Task Command(object command)
    {
        var id = Json.Text(command, "id");
        if (string.IsNullOrEmpty(id)) return;
        Dictionary<string, object> result;
        try {
            var work = Execute(command);
            if (await Task.WhenAny(work, Task.Delay(CommandTimeoutMs)).ConfigureAwait(false) != work)
                throw new PrintException("TIMEOUT", "Cihaz zamanında yanıt vermedi.");
            await work.ConfigureAwait(false);
            result = new Dictionary<string, object> { { "ok", true } };
        } catch (Exception e) {
            var code = e is PrintException ? ((PrintException)e).Code : "DRIVER_ERROR";
            result = new Dictionary<string, object> { { "ok", false }, { "errorCode", code }, { "error", e.Message.Length > 300 ? e.Message.Substring(0, 300) : e.Message } };
            log("Komut " + Json.Text(command, "type") + " yapılamadı: " + code + " " + e.Message);
        }
        try {
            await link.Send("POST", "/commands/" + Uri.EscapeDataString(id) + "/result", result, 3000, CancellationToken.None).ConfigureAwait(false);
        } catch (Exception e) {
            log("Komut yanıtı gönderilemedi: " + e.Message);
        }
    }

    private PanelPrinter CommandPrinter(object payload)
    {
        var wanted = Json.Text(payload, "printerId") ?? Json.Text(Json.Get(payload, "printer"), "id");
        lock (gate) {
            var printer = wanted != null ? printers.FirstOrDefault(p => p.Id == wanted) : printers.FirstOrDefault(p => p.Problem == null);
            if (printer == null) throw new PrintException("NO_PRINTER", "Bu kasada kullanılabilir yazıcı yok.");
            return printer;
        }
    }

    private Task Execute(object command)
    {
        var payload = Json.Get(command, "payload");
        var type = Json.Text(command, "type") ?? "";
        switch (type) {
            case "DRAWER_OPEN":
                return OpenDrawer(CommandPrinter(payload));
            case "BELL":
            case "BEEP":
                if (Json.Get(payload, "printerId") != null || Json.Get(payload, "printer") != null)
                    return Deliver(CommandPrinter(payload), EscPos.Beep((int)(Json.Number(payload, "times") ?? 3), 2), "Zil");
                bell();
                return Task.FromResult(0);
            default:
                throw new PrintException("UNSUPPORTED", "Bu kasa bu komutu desteklemiyor: " + (type.Length > 40 ? type.Substring(0, 40) : type));
        }
    }
}
