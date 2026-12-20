using System;
using System.Collections.Generic;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// The till's side of the hub channel (docs/pos-cevrimdisi.md §23.4, §23.11), kept apart
// from the window so it can be checked without one. The page and the till talk only
// through the page's localStorage, with the keys of the web side's hub/channel.ts; the
// window runs one script per turn (IShellPage) and this class decides what that script
// writes and what is done with what it reads. The page never sends the till messages.
//
// Secrets: the page leaves the cloud's `GET /pos/hub` answer in `ik.pos.hub`; the till
// takes it in the same script that reads it (the key is removed at once) and keeps the
// secret or device key, the operation key (opKey) and the previous generation's key in
// memory only; they are cleared when the role ends or the till closes. Nothing secret is
// logged or written to disk.

/// <summary>The sale page's storage as the till sees it: one script per turn, on the page's own thread.</summary>
internal interface IShellPage
{
    /// <summary>
    /// Runs <see cref="HubShell.PageFunction"/> with <paramref name="ops"/> (a JSON array) and
    /// returns its result as JSON object text, or null when the page is not there.
    /// </summary>
    Task<string> Turn(string ops, bool hub, bool client);
}

internal enum HubRole { None, Hub, Client }

/// <summary>
/// What the page leaves in `ik.pos.hub` for the till:
/// <c>{ "v": 1, "terminalId": this terminal, "branchId"?: branch, "hub": the `hub` field of GET /pos/hub }</c>.
/// `hub` (§23.9): <c>{ role: "hub", terminalId, name?, epoch, port?, addresses?, secret, opKey, prev?: { epoch, secret } }</c>
/// or <c>{ role: "client", terminalId, name?, epoch, port?, addresses?, deviceKey, opKey, prev?: { epoch, deviceKey } }</c>;
/// keys base64url.
/// </summary>
internal sealed class HubSettings
{
    public HubRole Role;
    public string Self;
    public string BranchId;
    public string HubTerminalId;
    public string HubName;
    public long Epoch;
    /// <summary>Hub: the branch secret. Client: this device's key. Memory only.</summary>
    public byte[] Key;
    /// <summary>This device's operation key (origin.sig); required for the client role. Memory only.</summary>
    public byte[] OpKey;
    /// <summary>Previous generation (`prev`): its epoch and the hub's secret / this device's key of it. Memory only.</summary>
    public long? PrevEpoch;
    public byte[] PrevKey;
    public readonly List<string> Addresses = new List<string>();
    public int Port = Policy.HubPortDefault;
    /// <summary>
    /// Hub: terminals the cloud allows on the LAN (`terminals`, lower case). Null when the
    /// record carries no list (an older page); the hub then keeps the last list it knew.
    /// </summary>
    public List<string> Terminals;

    /// <summary>Null and a reason when the record is unusable (the reason never contains secret text).</summary>
    public static HubSettings Parse(string text, Func<string, bool> addressAllowed, out string problem)
    {
        problem = null;
        Dictionary<string, object> o;
        try { o = Json.Object(Json.Parse(text)); } catch (Exception) { o = null; }
        if (o == null) { problem = "ayar JSON değil"; return null; }
        var self = Json.Text(o, "terminalId");
        if (!HubCrypto.ValidId(self, 64)) { problem = "terminal kimliği yok"; return null; }
        var settings = new HubSettings { Self = self };
        var branch = Json.Text(o, "branchId");
        if (HubCrypto.ValidId(branch, 64)) settings.BranchId = branch;
        var hub = Json.Object(Json.Get(o, "hub"));
        if (hub == null) {
            if (Json.Get(o, "hub") != null) { problem = "hub nesne değil"; return null; }
            settings.Role = HubRole.None;
            return settings;
        }
        settings.HubTerminalId = Json.Text(hub, "terminalId");
        settings.HubName = Json.Text(hub, "name");
        if (settings.HubName != null && settings.HubName.Length > 80) settings.HubName = settings.HubName.Substring(0, 80);
        var epoch = Json.Number(hub, "epoch");
        if (!HubCrypto.ValidId(settings.HubTerminalId, 64) || epoch == null || epoch.Value < 0 || epoch.Value > 9e15 || Math.Floor(epoch.Value) != epoch.Value) {
            problem = "ana kasa kimliği ya da epoch geçersiz";
            return null;
        }
        settings.Epoch = (long)epoch.Value;
        var port = Json.Number(hub, "port");
        if (port != null && port.Value >= 1024 && port.Value <= 65535 && Math.Floor(port.Value) == port.Value) settings.Port = (int)port.Value;
        foreach (var item in Json.Array(Json.Get(hub, "addresses")) ?? new List<object>()) {
            var address = item as string;
            if (address != null && addressAllowed(address) && !settings.Addresses.Contains(address) && settings.Addresses.Count < 8) settings.Addresses.Add(address);
        }
        var role = Json.Text(hub, "role");
        string keyName;
        if (role == "hub") {
            if (!string.Equals(settings.HubTerminalId, self, StringComparison.OrdinalIgnoreCase)) { problem = "ana kasa bu terminal değil"; return null; }
            settings.Key = HubCrypto.FromBase64Url(Json.Text(hub, "secret"));
            if (settings.Key == null || settings.Key.Length < 16) { problem = "şube sırrı geçersiz"; return null; }
            settings.Role = HubRole.Hub;
            keyName = "secret";
        } else if (role == "client") {
            settings.Key = HubCrypto.FromBase64Url(Json.Text(hub, "deviceKey"));
            if (settings.Key == null || settings.Key.Length < 16) { problem = "cihaz anahtarı geçersiz"; return null; }
            settings.Role = HubRole.Client;
            keyName = "deviceKey";
        } else {
            problem = "rol bilinmiyor";
            return null;
        }
        if (settings.Role == HubRole.Hub) {
            var list = Json.Array(Json.Get(hub, "terminals"));
            if (list != null) {
                settings.Terminals = new List<string>();
                foreach (var item in list) {
                    var id = item as string;
                    if (HubCrypto.ValidId(id, 64) && settings.Terminals.Count < 500) settings.Terminals.Add(id.ToLowerInvariant());
                }
            }
        }
        // The operation key signs this device's own operations; the hub role never uses it here.
        settings.OpKey = HubCrypto.FromBase64Url(Json.Text(hub, "opKey"));
        if (settings.OpKey != null && settings.OpKey.Length < 16) { Array.Clear(settings.OpKey, 0, settings.OpKey.Length); settings.OpKey = null; }
        if (settings.Role == HubRole.Client && settings.OpKey == null) { settings.Forget(); problem = "işlem anahtarı geçersiz"; return null; }
        // Optional previous generation; a malformed one is left out (only the current one is used then).
        var prev = Json.Object(Json.Get(hub, "prev"));
        var prevEpoch = Json.Number(prev, "epoch");
        var prevKey = HubCrypto.FromBase64Url(Json.Text(prev, keyName));
        if (prevEpoch != null && prevEpoch.Value >= 0 && prevEpoch.Value <= 9e15 && Math.Floor(prevEpoch.Value) == prevEpoch.Value &&
            (long)prevEpoch.Value != settings.Epoch && prevKey != null && prevKey.Length >= 16) {
            settings.PrevEpoch = (long)prevEpoch.Value;
            settings.PrevKey = prevKey;
        } else if (prevKey != null) {
            Array.Clear(prevKey, 0, prevKey.Length);
        }
        return settings;
    }

    /// <summary>Same keys and generations (a repeated record).</summary>
    public bool SameKeys(HubSettings other)
    {
        return other != null && Epoch == other.Epoch && PrevEpoch == other.PrevEpoch && HubCrypto.SameKey(Key, other.Key) &&
            HubCrypto.SameKey(OpKey, other.OpKey) && HubCrypto.SameKey(PrevKey, other.PrevKey);
    }

    public void Forget()
    {
        if (Key != null) Array.Clear(Key, 0, Key.Length);
        if (OpKey != null) Array.Clear(OpKey, 0, OpKey.Length);
        if (PrevKey != null) Array.Clear(PrevKey, 0, PrevKey.Length);
    }
}

/// <summary>
/// What the client till writes to `ik.pos.relay.state`: the hub's broadcast, kept whole here
/// and always written as a full picture, so a page that read a turn late misses nothing.
/// </summary>
internal sealed class HubMirrorState
{
    public string Boot;
    public long Version;
    public object Hub;
    private readonly List<Dictionary<string, object>> tickets = new List<Dictionary<string, object>>();
    private bool wantFull = true;

    public long? Since { get { return wantFull || Boot == null ? (long?)null : Version; } }
    public string SinceBoot { get { return wantFull ? null : Boot; } }
    public int Count { get { return tickets.Count; } }

    public void Reset() { wantFull = true; }

    /// <summary>True when the picture changed.</summary>
    public bool Apply(object data)
    {
        var boot = Json.Text(data, "boot");
        var version = Json.Number(data, "version");
        var list = Json.Array(Json.Get(data, "tickets"));
        if (boot == null || version == null || list == null || Json.Object(Json.Get(data, "hub")) == null) { wantFull = true; return false; }
        if (Json.True(data, "full")) {
            tickets.Clear();
            foreach (var t in list) { var ticket = Json.Object(t); if (ticket != null && Json.Text(ticket, "id") != null) tickets.Add(ticket); }
            Boot = boot;
            Version = (long)version.Value;
            Hub = Json.Get(data, "hub");
            wantFull = false;
            return true;
        }
        if (boot != Boot || Json.Number(data, "from") != Version) { wantFull = true; return false; }
        var changed = (long)version.Value != Version || list.Count > 0;
        foreach (var t in list) {
            var ticket = Json.Object(t);
            var id = Json.Text(ticket, "id");
            if (id == null) continue;
            var at = tickets.FindIndex(x => Json.Text(x, "id") == id);
            if (at >= 0) tickets[at] = ticket; else tickets.Add(ticket);
        }
        foreach (var gone in Json.Array(Json.Get(data, "removed")) ?? new List<object>()) {
            var id = gone as string;
            if (id != null && tickets.RemoveAll(x => Json.Text(x, "id") == id) > 0) changed = true;
        }
        var hub = Json.Get(data, "hub");
        if (Json.Write(hub) != Json.Write(Hub)) changed = true;
        Hub = hub;
        Version = (long)version.Value;
        return changed;
    }

    public string Broadcast(string app)
    {
        return Json.Write(new Dictionary<string, object> {
            { "v", HubProtocol.Version }, { "app", app }, { "boot", Boot }, { "version", Version }, { "full", true },
            { "hub", Hub }, { "tickets", new List<object>(tickets) }, { "removed", new List<object>() },
        });
    }
}

/// <summary>The hub channel of one till window: hub role (HubServer) or client role (HubClient).</summary>
internal sealed class HubShell : IDisposable
{
    // Keys of apps/web/src/pages/pos/offline/hub/channel.ts (HUB_KEYS), plus the till's own status.
    public const string ConfigKey = "ik.pos.hub";
    public const string InboxKey = "ik.pos.hub.in";
    public const string OutKey = "ik.pos.hub.out";
    public const string StateKey = "ik.pos.hub.state";
    public const string QueueKey = "ik.pos.relay.q";
    public const string ResultsKey = "ik.pos.relay.r";
    public const string RelayStateKey = "ik.pos.relay.state";
    public const string LinkKey = "ik.pos.relay.link";
    /// <summary>Till status for the page: { v, role, listening, port, code, message, at }.</summary>
    public const string ShellKey = "ik.pos.hub.shell";
    /// <summary>channel.ts HUB_INBOX_LIMIT.</summary>
    public const int InboxLimit = 64;
    public const int RelayPerTurn = 32;

    /// <summary>
    /// Runs in the page: applies the till's writes, then reads (and for the settings record and
    /// the relay queue, takes) what the till needs. Ops: ["set",k,text] ["del",k] ["stamp",k,value]
    /// ["push",k,item,limit] ["put",k,id,value] ["drop",k,[ids]] ["event",name]; stamp and put
    /// set value.at to the page's own clock (channel.ts compares it with Date.now()).
    /// </summary>
    public const string PageFunction =
        "function(o,h,c){var s=localStorage,J=JSON,r={now:Date.now()};" +
        "function g(k){try{return J.parse(s.getItem(k)||'null');}catch(e){return null;}}" +
        "function m(v){return !!v&&typeof v==='object'&&!Array.isArray(v);}" +
        "for(var i=0;i<o.length;i++){var x=o[i];try{" +
        "if(x[0]==='set')s.setItem(x[1],x[2]);" +
        "else if(x[0]==='del')s.removeItem(x[1]);" +
        "else if(x[0]==='push'){var a=g(x[1]);if(!Array.isArray(a))a=[];a.push(x[2]);if(a.length>x[3])a=a.slice(a.length-x[3]);s.setItem(x[1],J.stringify(a));}" +
        "else if(x[0]==='stamp'){x[2].at=Date.now();s.setItem(x[1],J.stringify(x[2]));}" +
        "else if(x[0]==='put'){var p=g(x[1]);if(!m(p))p={};x[3].at=Date.now();p[x[2]]=x[3];s.setItem(x[1],J.stringify(p));}" +
        "else if(x[0]==='drop'){var d=g(x[1]);if(m(d)){var n=0;for(var j=0;j<x[2].length;j++)if(Object.prototype.hasOwnProperty.call(d,x[2][j])){delete d[x[2][j]];n++;}if(n)s.setItem(x[1],J.stringify(d));}}" +
        "else if(x[0]==='event')window.dispatchEvent(new Event(x[1]));" +
        "}catch(e){}}" +
        "r.config=s.getItem('" + ConfigKey + "');if(r.config!==null)s.removeItem('" + ConfigKey + "');" +
        "if(h){r.out=s.getItem('" + OutKey + "');r.state=s.getItem('" + StateKey + "');}" +
        "if(c){r.q=s.getItem('" + QueueKey + "');if(r.q!==null)s.removeItem('" + QueueKey + "');}" +
        "return r;}";

    private readonly object gate = new object();
    private readonly Action<string> log;
    private readonly List<string> ops = new List<string>();
    private readonly Dictionary<string, TaskCompletionSource<HubPageReply>> waiting = new Dictionary<string, TaskCompletionSource<HubPageReply>>();
    /// <summary>Who waits under a requestId: device and opId (null for non-commands), so an answer reaches only its own request.</summary>
    private readonly Dictionary<string, KeyValuePair<string, string>> waitingFor = new Dictionary<string, KeyValuePair<string, string>>();
    private readonly Page hubPage;
    private HubSettings settings;
    private HubServer server;
    private long nextStart;
    private bool pageUp;
    private string stateText;
    private bool stateValid;
    private string stateBoot;
    private string staleBoot;
    private CancellationTokenSource clientStop;
    private volatile HubClient current;
    private string shellWritten;
    private bool disposed;

    // --- settings (before the first turn)
    /// <summary>`HubPort` of this PC (Policy.HubPort); the hub listens here.</summary>
    public int HubPort = Policy.HubPortDefault;
    public IPAddress ListenAddress = IPAddress.Any;
    /// <summary>Negative: no discovery (responder on the hub, broadcast on the client).</summary>
    public int DiscoveryPort = Policy.HubDiscoveryPortDefault;
    public string App = "kasa";
    /// <summary>Addresses the carrier may connect to; Policy.HubAddress (private IPv4) outside checks.</summary>
    public Func<string, bool> AddressAllowed = Policy.HubAddress;
    public Func<long> Clock = HubCrypto.UnixMs;
    /// <summary>A busy port is tried again this often (at a turn), never swapped for another.</summary>
    public int RetryStartMs = 30000;
    public int ClientRetryMaxMs = 15000;
    public int DiscoveryMs = 1500;
    public int ClientTimeoutMs = HubProtocol.CommandTimeoutMs;
    public int ServerPageTimeoutMs = HubProtocol.PageTimeoutMs;
    public int ServerLongPollMs = HubProtocol.LongPollMs;

    /// <summary>Something waits to be written: the window may run a turn early.</summary>
    public event Action Wanted;
    /// <summary>Role or status changed (for the window's indicator).</summary>
    public event Action Changed;

    public HubShell(Action<string> log)
    {
        this.log = log ?? (_ => { });
        hubPage = new Page(this);
    }

    private string manual;
    /// <summary>Hub address typed by the operator (§23.10 "Elle IP"); tried first. Null clears it.</summary>
    public string ManualAddress
    {
        get { return manual; }
        set {
            var address = string.IsNullOrEmpty(value) ? null : value.Trim();
            if (address != null && !AddressAllowed(address)) throw new ArgumentException("Yalnız yerel ağ adresi (ör. 192.168.1.20).");
            manual = address;
        }
    }

    public HubRole Role { get { lock (gate) return settings == null ? HubRole.None : settings.Role; } }
    /// <summary>HUB_PORT_BUSY, HUB_LISTEN, HUB_UNREACHABLE … or null when all is well.</summary>
    public string Code { get; private set; }
    /// <summary>Operator text for the indicator.</summary>
    public string Status { get; private set; }
    public int ListeningPort { get { var s = server; return s == null ? 0 : s.Port; } }
    public bool Linked { get; private set; }
    internal HubServer Server { get { return server; } }
    internal int Pending { get { lock (gate) return ops.Count; } }

    // ------------------------------------------------------------------ turns

    /// <summary>One page turn: flush pending writes, read, act on what was read.</summary>
    public async Task Turn(IShellPage page)
    {
        string batch;
        bool hub, client;
        lock (gate) {
            if (disposed) return;
            if (settings != null && settings.Role == HubRole.Hub && server == null && Clock() >= nextStart) StartServer();
            WriteShellStatus();
            batch = "[" + string.Join(",", ops) + "]";
            ops.Clear();
            hub = settings != null && settings.Role == HubRole.Hub;
            client = settings != null && settings.Role == HubRole.Client;
        }
        string snapshot;
        try { snapshot = await page.Turn(batch, hub, client).ConfigureAwait(false); } catch (Exception) { snapshot = null; }
        if (snapshot == null) return;
        Absorb(snapshot, hub, client);
    }

    private void Absorb(string snapshot, bool hub, bool client)
    {
        Dictionary<string, object> read;
        try { read = Json.Object(Json.Parse(snapshot)); } catch (Exception) { read = null; }
        if (read == null) return;
        var config = Json.Text(read, "config");
        if (config != null) Configure(config);
        if (hub) {
            Answers(Json.Text(read, "out"));
            State(Json.Text(read, "state"));
        }
        if (client) Relay(Json.Text(read, "q"));
    }

    /// <summary>The window's page came up (sale screen loaded) or went away (navigation, crash).</summary>
    public void PageUp(bool up)
    {
        List<TaskCompletionSource<HubPageReply>> dropped = null;
        lock (gate) {
            if (pageUp == up) return;
            pageUp = up;
            if (!up) {
                // A reloaded page writes a new boot; until it does, the old record is not served.
                staleBoot = stateBoot;
                dropped = new List<TaskCompletionSource<HubPageReply>>(waiting.Values);
                waiting.Clear();
                waitingFor.Clear();
            }
        }
        if (dropped != null) foreach (var t in dropped) t.TrySetResult(null);
    }

    private void Enqueue(string op)
    {
        lock (gate) { if (!disposed) ops.Add(op); }
        var wanted = Wanted;
        if (wanted != null) try { wanted(); } catch (Exception) { }
    }

    private static string Op(params object[] parts) { return Json.Write(new List<object>(parts)); }

    private void SetStatus(string code, string status, bool linked)
    {
        var changed = Code != code || Status != status || Linked != linked;
        Code = code;
        Status = status;
        Linked = linked;
        if (!changed) return;
        if (code != null) log("Ana kasa: " + status);
        lock (gate) WriteShellStatus();
        var handler = Changed;
        if (handler != null) try { handler(); } catch (Exception) { }
    }

    /// <summary>Queued when it changed; the page reads it to show the till's side (port busy etc.).</summary>
    private void WriteShellStatus()
    {
        var role = settings == null ? "none" : settings.Role == HubRole.Hub ? "hub" : settings.Role == HubRole.Client ? "client" : "none";
        var record = Json.Write(new Dictionary<string, object> {
            { "v", 1 }, { "role", role }, { "listening", server != null }, { "port", server != null ? (object)server.Port : null },
            { "linked", Linked }, { "code", Code }, { "message", Status },
        });
        if (record == shellWritten) return;
        shellWritten = record;
        ops.Add(Op("stamp", ShellKey, Json.Parse(record)));
    }

    // ------------------------------------------------------------------ settings and roles

    private void Configure(string text)
    {
        string problem;
        var next = HubSettings.Parse(text, AddressAllowed, out problem);
        if (next == null) {
            log("Ana kasa ayarı okunamadı (" + problem + ").");
            return;
        }
        HubSettings old;
        lock (gate) old = settings;
        if (old != null && next.Role == HubRole.Hub && old.Role == HubRole.Hub && old.HubTerminalId == next.HubTerminalId) {
            // Same hub: a renewed secret only re-keys the listener; open connections stay.
            var renewed = !old.SameKeys(next);
            // No list in the record: the last known one stays (an outage must not reopen the hub).
            if (next.Terminals == null) next.Terminals = old.Terminals;
            lock (gate) settings = next;
            var running = server;
            if (running != null && next.Terminals != null) running.SetTerminals(next.Terminals);
            if (renewed) {
                var s = server;
                if (s != null) s.Rekey(next.Epoch, next.Key, next.PrevEpoch, next.PrevKey);
                log("Ana kasa anahtarı yenilendi (epoch " + next.Epoch + (next.PrevEpoch != null ? ", önceki " + next.PrevEpoch.Value : "") + ").");
            }
            old.Forget();
            return;
        }
        if (old != null && next.Role == HubRole.Client && old.Role == HubRole.Client && old.Self == next.Self && old.HubTerminalId == next.HubTerminalId &&
            old.Port == next.Port && old.SameKeys(next)) {
            lock (gate) { old.Addresses.Clear(); old.Addresses.AddRange(next.Addresses); old.BranchId = next.BranchId ?? old.BranchId; }
            next.Forget();
            return;
        }
        if (old != null && old.Role == next.Role && next.Role == HubRole.None) {
            lock (gate) settings = next;
            return;
        }
        StopRole();
        if (old != null) old.Forget();
        lock (gate) settings = next;
        if (next.Role == HubRole.Hub) {
            lock (gate) { nextStart = 0; StartServer(); }
        } else if (next.Role == HubRole.Client) {
            StartClient(next);
        } else {
            SetStatus(null, "Ana kasa seçilmemiş.", false);
        }
    }

    private void StopRole()
    {
        HubServer stopping;
        CancellationTokenSource stopClient;
        List<TaskCompletionSource<HubPageReply>> dropped;
        lock (gate) {
            stopping = server;
            server = null;
            stopClient = clientStop;
            clientStop = null;
            current = null;
            dropped = new List<TaskCompletionSource<HubPageReply>>(waiting.Values);
            waiting.Clear();
            waitingFor.Clear();
            staleBoot = stateBoot;
            stateText = null;
            stateValid = false;
        }
        foreach (var t in dropped) t.TrySetResult(null);
        if (stopping != null) { try { stopping.Dispose(); } catch (Exception) { } log("Ana kasa dinlemeyi bıraktı."); }
        if (stopClient != null) stopClient.Cancel();
    }

    /// <summary>Called under the gate.</summary>
    private void StartServer()
    {
        var s = settings;
        var config = new HubConfig(s.HubTerminalId, s.Epoch, s.Key) {
            PrevEpoch = s.PrevEpoch, PrevSecret = s.PrevKey == null ? null : (byte[])s.PrevKey.Clone(),
            App = App, BranchId = DiscoveryPort >= 0 ? s.BranchId : null, Address = ListenAddress, Port = HubPort, DiscoveryPort = DiscoveryPort,
            Terminals = s.Terminals,
        };
        var created = new HubServer(config, hubPage, log) { PageTimeoutMs = ServerPageTimeoutMs, LongPollMs = ServerLongPollMs };
        try {
            created.Start();
        } catch (HubException e) {
            created.Dispose();
            nextStart = Clock() + RetryStartMs;
            ThreadPool.QueueUserWorkItem(_ => SetStatus(e.Code, e.Message, false));
            return;
        }
        server = created;
        if (stateValid) created.Publish(stateText);
        var port = created.Port;
        ThreadPool.QueueUserWorkItem(_ => SetStatus(null, "Ana kasa · kapı " + port, true));
    }

    // ------------------------------------------------------------------ hub role

    private sealed class Page : IHubPage
    {
        private readonly HubShell shell;
        public Page(HubShell shell) { this.shell = shell; }
        public bool Ready { get { return shell.Ready; } }
        public Task<HubPageReply> Deliver(HubCall call, CancellationToken cancel) { return shell.Deliver(call, cancel); }
    }

    /// <summary>Sale page is up, in the hub role, and has written its own state record (§23.4).</summary>
    private bool Ready
    {
        get { lock (gate) return ReadyLocked; }
    }

    private bool ReadyLocked
    {
        get { return !disposed && pageUp && server != null && stateValid && stateBoot != staleBoot; }
    }

    private Task<HubPageReply> Deliver(HubCall call, CancellationToken cancel)
    {
        var answer = new TaskCompletionSource<HubPageReply>(TaskCreationOptions.RunContinuationsAsynchronously);
        TaskCompletionSource<HubPageReply> replaced = null;
        lock (gate) {
            if (!ReadyLocked) return Task.FromResult<HubPageReply>(null);
            KeyValuePair<string, string> owner;
            // requestId comes from the sender. Another till (or another operation) using the same
            // one while it waits must not take over the slot, nor receive that request's answer.
            if (waitingFor.TryGetValue(call.RequestId, out owner) && waiting.ContainsKey(call.RequestId) &&
                (owner.Key != call.Device || !string.Equals(owner.Value, call.OpId, StringComparison.OrdinalIgnoreCase)))
                return Task.FromResult<HubPageReply>(null);
            if (waiting.TryGetValue(call.RequestId, out replaced)) waiting.Remove(call.RequestId);
            waiting[call.RequestId] = answer;
            waitingFor[call.RequestId] = new KeyValuePair<string, string>(call.Device, call.OpId);
            // An answer left from an earlier attempt must not pass for this one.
            ops.Add(Op("drop", OutKey, new List<object> { call.RequestId }));
            var item = "{\"requestId\":" + Json.Write(call.RequestId) + ",\"path\":" + Json.Write(call.Path) + ",\"device\":" + Json.Write(call.Device) +
                ",\"at\":" + Clock().ToString(CultureInfo.InvariantCulture) + ",\"body\":" + call.Body + "}";
            ops.Add("[\"push\"," + Json.Write(InboxKey) + "," + item + "," + InboxLimit + "]");
            ops.Add(Op("event", "ik-hub"));
        }
        if (replaced != null) replaced.TrySetResult(null);
        cancel.Register(() => {
            lock (gate) {
                TaskCompletionSource<HubPageReply> now;
                if (waiting.TryGetValue(call.RequestId, out now) && now == answer) { waiting.Remove(call.RequestId); waitingFor.Remove(call.RequestId); }
            }
            answer.TrySetResult(null);
        });
        var wanted = Wanted;
        if (wanted != null) try { wanted(); } catch (Exception) { }
        return answer.Task;
    }

    private void Answers(string text)
    {
        if (text == null) return;
        Dictionary<string, object> map;
        try { map = Json.Object(Json.Parse(text)); } catch (Exception) { return; }
        if (map == null) return;
        var done = new List<KeyValuePair<TaskCompletionSource<HubPageReply>, HubPageReply>>();
        var taken = new List<object>();
        lock (gate) {
            foreach (var pair in map) {
                TaskCompletionSource<HubPageReply> answer;
                if (!waiting.TryGetValue(pair.Key, out answer)) continue;
                var status = Json.Number(pair.Value, "status");
                var body = Json.Object(Json.Get(pair.Value, "body"));
                KeyValuePair<string, string> owner;
                waitingFor.TryGetValue(pair.Key, out owner);
                var answered = Json.Text(body, "opId");
                if (owner.Value != null && answered != null && !string.Equals(answered, owner.Value, StringComparison.OrdinalIgnoreCase)) {
                    // A late answer to an earlier request that used the same requestId: not this one's.
                    taken.Add(pair.Key);
                    continue;
                }
                waiting.Remove(pair.Key);
                waitingFor.Remove(pair.Key);
                taken.Add(pair.Key);
                var reply = status == null || body == null || Math.Floor(status.Value) != status.Value ? null : new HubPageReply((int)status.Value, Json.Write(body));
                done.Add(new KeyValuePair<TaskCompletionSource<HubPageReply>, HubPageReply>(answer, reply));
            }
            if (taken.Count > 0) ops.Add(Op("drop", OutKey, taken));
        }
        foreach (var pair in done) pair.Key.TrySetResult(pair.Value);
    }

    private void State(string text)
    {
        if (text == null) return;
        HubServer s;
        lock (gate) {
            if (text == stateText) return;
            stateText = text;
            var record = HubStateRecord.Parse(text);
            stateValid = record != null;
            if (record != null) stateBoot = record.Boot;
            s = server;
        }
        if (s != null && stateValid) s.Publish(text);
    }

    // ------------------------------------------------------------------ client role

    private void StartClient(HubSettings s)
    {
        var stop = new CancellationTokenSource();
        lock (gate) clientStop = stop;
        SetStatus("HUB_UNREACHABLE", "Ana kasa aranıyor…", false);
        Task.Run(() => ClientLoop(s, stop.Token));
    }

    private HubClient NewClient(HubSettings s, string address)
    {
        return new HubClient(address, s.Port, s.Self, s.Epoch, s.Key, App, s.PrevEpoch, s.PrevKey) { TimeoutMs = ClientTimeoutMs, Clock = Clock, OpKey = s.OpKey };
    }

    /// <summary>Neither of this till's key generations is the hub's: told to the page, never silent.</summary>
    private void EpochMismatch(HubSettings s, long? hubEpoch)
    {
        current = null;
        Link(false, null, null);
        SetStatus("HUB_EPOCH", "Ana kasa anahtar dönemi uyuşmuyor (ana kasa " + (hubEpoch != null ? hubEpoch.Value.ToString(CultureInfo.InvariantCulture) : "?") +
            ", bu kasa " + s.Epoch.ToString(CultureInfo.InvariantCulture) + (s.PrevEpoch != null ? "/" + s.PrevEpoch.Value.ToString(CultureInfo.InvariantCulture) : "") +
            "). İnternet gelince anahtarlar yenilenir.", false);
    }

    private List<string> Candidates(HubSettings s, List<string> found)
    {
        var list = new List<string>();
        var typed = manual;
        if (typed != null) list.Add(typed);
        lock (gate) foreach (var a in s.Addresses) if (!list.Contains(a)) list.Add(a);
        foreach (var a in found) if (!list.Contains(a)) list.Add(a);
        return list;
    }

    private void Link(bool ok, long? latency, string hubTerminalId)
    {
        var link = new Dictionary<string, object> { { "ok", ok } };
        if (latency != null) link["latencyMs"] = latency.Value;
        if (hubTerminalId != null) link["hubTerminalId"] = hubTerminalId;
        // `at` is the page's own clock, set when the record is written.
        Enqueue(Op("stamp", LinkKey, link));
    }

    private async Task ClientLoop(HubSettings s, CancellationToken stop)
    {
        var mirror = new HubMirrorState();
        var found = new List<string>();
        var at = 0;
        var wait = 1000;
        // A round over the addresses in which the hub answered "other key generation":
        // that, not "unreachable", is what the page is told.
        var epochRound = false;
        HubClient last = null;
        try {
        while (!stop.IsCancellationRequested) {
            var list = Candidates(s, found);
            if (list.Count == 0 || at >= list.Count) {
                at = 0;
                if (s.BranchId != null && DiscoveryPort >= 0) {
                    var hit = await Discover(s, stop).ConfigureAwait(false);
                    if (hit != null && !found.Contains(hit)) { found.Add(hit); continue; }
                }
                if (list.Count == 0) {
                    SetStatus("HUB_UNREACHABLE", "Ana kasa adresi bilinmiyor.", false);
                    Link(false, null, null);
                    if (!await Pause(wait, stop).ConfigureAwait(false)) return;
                    wait = Math.Min(wait * 2, ClientRetryMaxMs);
                    continue;
                }
                epochRound = false;
            }
            var address = list[at];
            var client = NewClient(s, address);
            var hello = await client.Hello(stop).ConfigureAwait(false);
            if (stop.IsCancellationRequested) { client.Forget(); return; }
            if (!hello.Ok) {
                client.Forget();
                if (hello.Code == "HUB_EPOCH") {
                    epochRound = true;
                    EpochMismatch(s, hello.HubEpoch ?? client.HubEpoch);
                } else if (!epochRound) {
                    current = null;
                    Link(false, null, null);
                    SetStatus(hello.Code == "HUB_VERSION" ? "HUB_VERSION" : "HUB_UNREACHABLE",
                        hello.Code == "HUB_VERSION" ? "Ana kasa ile sürüm uyumsuz." : "Ana kasaya ulaşılamıyor (" + address + ").", false);
                }
                at++;
                if (at >= list.Count && !await Pause(wait, stop).ConfigureAwait(false)) return;
                if (at >= list.Count) wait = Math.Min(wait * 2, ClientRetryMaxMs);
                continue;
            }
            wait = 1000;
            epochRound = false;
            var hubId = Json.Text(hello.Data, "terminalId") ?? s.HubTerminalId;
            if (last != null && last != client) last.Forget();
            last = client;
            current = client;
            mirror.Reset();
            Link(true, hello.LatencyMs, hubId);
            SetStatus(null, "Ana kasaya bağlı (" + address + ").", true);
            // Long poll until something fails; then back to hello (same address first).
            while (!stop.IsCancellationRequested) {
                var state = await client.State(mirror.Since, mirror.SinceBoot, stop).ConfigureAwait(false);
                if (stop.IsCancellationRequested) return;
                if (!state.Ok) {
                    current = null;
                    if (state.Code == "HUB_EPOCH") {
                        // The hub renewed past both our generations while linked.
                        epochRound = true;
                        EpochMismatch(s, state.HubEpoch ?? client.HubEpoch);
                    } else {
                        Link(false, null, hubId);
                        SetStatus(state.Code ?? "HUB_UNREACHABLE", state.Verified ? "Ana kasa hazır değil." : "Ana kasa bağlantısı koptu.", false);
                    }
                    if (!await Pause(1000, stop).ConfigureAwait(false)) return;
                    break;
                }
                if (mirror.Apply(state.Data)) Enqueue(Op("set", RelayStateKey, mirror.Broadcast(App)));
                Link(true, null, hubId);
            }
        }
        } finally {
            // Keys of this role stay in memory only while it runs.
            if (last != null) last.Forget();
        }
    }

    private async Task<string> Discover(HubSettings s, CancellationToken stop)
    {
        try {
            var hit = await HubClient.Discover(s.BranchId, s.Self, s.Epoch, s.Key, s.PrevEpoch, s.PrevKey, HubClient.BroadcastTargets(DiscoveryPort), DiscoveryMs, stop).ConfigureAwait(false);
            if (hit == null || (hit.Epoch != s.Epoch && hit.Epoch != s.PrevEpoch) || hit.Port != s.Port || !AddressAllowed(hit.Address)) return null;
            return hit.Address;
        } catch (Exception) {
            return null;
        }
    }

    private static async Task<bool> Pause(int ms, CancellationToken stop)
    {
        try { await Task.Delay(ms, stop).ConfigureAwait(false); return true; } catch (OperationCanceledException) { return false; }
    }

    /// <summary>Takes the page's relay queue: each record is signed here and sent once (the page retries).</summary>
    private void Relay(string text)
    {
        if (text == null) return;
        List<object> items;
        try { items = Json.Array(Json.Parse(text)); } catch (Exception) { return; }
        if (items == null) return;
        HubSettings s;
        CancellationToken stop;
        lock (gate) {
            s = settings;
            if (s == null || s.Role != HubRole.Client || clientStop == null) return;
            stop = clientStop.Token;
        }
        var count = 0;
        foreach (var item in items) {
            if (++count > RelayPerTurn) break;
            var opId = Json.Text(item, "opId");
            var request = Json.Object(Json.Get(item, "request"));
            var entry = Json.Object(Json.Get(request, "entry"));
            var requestId = Json.Text(request, "requestId");
            if (!HubCrypto.ValidId(opId, 128)) continue;
            if (entry == null || !HubCrypto.ValidId(requestId, 128) || Json.Text(entry, "opId") != opId) {
                Result(opId, Failure(400, "HUB_BAD_REQUEST"));
                continue;
            }
            Task.Run(() => Send(s, opId, requestId, entry, stop));
        }
    }

    private async Task Send(HubSettings s, string opId, string requestId, Dictionary<string, object> entry, CancellationToken stop)
    {
        var client = current;
        if (client == null) { Result(opId, Failure(0, Code == "HUB_EPOCH" ? "HUB_EPOCH" : "HUB_UNREACHABLE")); return; }
        // The till fills origin: this terminal, its generation and its opKey signature, never the page's word for them.
        var origin = Json.Object(Json.Get(entry, "origin")) ?? new Dictionary<string, object>();
        origin["terminalId"] = s.Self;
        if (Json.Text(origin, "deviceTime") == null) origin["deviceTime"] = DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture);
        entry["origin"] = origin;
        HubResponse reply;
        try {
            reply = await client.Command(requestId, entry, 0, stop).ConfigureAwait(false);
        } catch (FormatException) {
            Result(opId, Failure(400, "HUB_BAD_REQUEST"));
            return;
        } catch (Exception) {
            Result(opId, Failure(0, "HUB_UNREACHABLE"));
            return;
        }
        if (reply.Ok) {
            object body = null;
            try { body = Json.Object(Json.Parse(reply.Body)); } catch (Exception) { }
            if (body != null) {
                Result(opId, "{\"kind\":\"response\",\"status\":200,\"latencyMs\":" + reply.LatencyMs.ToString(CultureInfo.InvariantCulture) + ",\"body\":" + reply.Body + "}");
                return;
            }
            Result(opId, Failure(200, "HUB_BAD_ANSWER"));
            return;
        }
        if (reply.Code == "HUB_TIMEOUT") { Result(opId, "{\"kind\":\"timeout\"}"); return; }
        Result(opId, Failure(reply.Verified ? reply.Status : 0, reply.Code ?? "HUB_UNREACHABLE"));
    }

    private static string Failure(int status, string code)
    {
        return Json.Write(new Dictionary<string, object> { { "kind", "error" }, { "status", status }, { "code", code } });
    }

    private void Result(string opId, string record)
    {
        Enqueue("[\"put\"," + Json.Write(ResultsKey) + "," + Json.Write(opId) + "," + record + "]");
    }

    // ------------------------------------------------------------------ reports

    /// <summary>
    /// `capabilities.hub` of the device bridge's hello (cloud hub.sign.ts parseHubReport): this
    /// PC's private IPv4 addresses, the hub port, and the epoch while it is the hub. Every
    /// till sends it: the panel offers only tills that report it as hub candidates.
    /// </summary>
    public Dictionary<string, object> Report()
    {
        long? epoch = null;
        lock (gate) if (settings != null && settings.Role == HubRole.Hub && server != null) epoch = settings.Epoch;
        var addresses = new List<object>();
        foreach (var a in LocalAddresses()) if (AddressAllowed(a) && addresses.Count < 8) addresses.Add(a);
        return new Dictionary<string, object> { { "addresses", addresses }, { "port", HubPort }, { "epoch", epoch } };
    }

    public static List<string> LocalAddresses()
    {
        var list = new List<string>();
        try {
            foreach (var card in NetworkInterface.GetAllNetworkInterfaces()) {
                if (card.OperationalStatus != OperationalStatus.Up || card.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var unicast in card.GetIPProperties().UnicastAddresses) {
                    if (unicast.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var text = unicast.Address.ToString();
                    if (!list.Contains(text)) list.Add(text);
                }
            }
        } catch (Exception) {
        }
        return list;
    }

    public void Dispose()
    {
        lock (gate) {
            if (disposed) return;
            disposed = true;
        }
        StopRole();
        lock (gate) {
            if (settings != null) settings.Forget();
            settings = null;
            ops.Clear();
        }
    }
}
