using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Hub carrier checks over real loopback sockets, hub and client in one process.
// Values here are made up for the checks; no real secret is used.
static class HubTests
{
    private static int count;
    private static readonly byte[] Secret = Enumerable.Range(1, 32).Select(i => (byte)i).ToArray();
    private const long Epoch = 7;
    private static readonly CancellationToken None = CancellationToken.None;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Hub check failed: " + what);
        count++;
    }

    static void Until(Func<bool> done, string what)
    {
        for (var i = 0; i < 1000 && !done(); i++) Thread.Sleep(10);
        Check(done(), what);
    }

    static T Wait<T>(Task<T> task)
    {
        if (!task.Wait(30000)) throw new Exception("Hub check timed out");
        return task.Result;
    }

    static void Done(Task task)
    {
        if (!task.Wait(30000)) throw new Exception("Hub check timed out");
    }

    sealed class FakePage : IHubPage
    {
        public volatile bool Up = true;
        public volatile TaskCompletionSource<bool> Gate;
        public Func<HubCall, bool> Ignore = _ => false;
        private readonly List<HubCall> calls = new List<HubCall>();
        private readonly HashSet<string> applied = new HashSet<string>();

        public bool Ready { get { return Up; } }

        public Task<HubPageReply> Deliver(HubCall call, CancellationToken cancel)
        {
            lock (calls) calls.Add(call);
            if (Ignore(call)) return new TaskCompletionSource<HubPageReply>().Task;
            var gate = Gate;
            if (gate == null) return Task.FromResult(Answer(call));
            return gate.Task.ContinueWith(_ => Answer(call), TaskScheduler.Default);
        }

        private HubPageReply Answer(HubCall call)
        {
            if (call.Path == "/v1/komut") {
                bool first;
                lock (applied) first = applied.Add(call.OpId);
                return new HubPageReply(200, "{\"v\":1,\"app\":\"t\",\"opId\":\"" + call.OpId + "\",\"result\":\"" + (first ? "accepted" : "duplicate") +
                    "\",\"boot\":\"b1\",\"stateVersion\":1}");
            }
            if (call.Path == "/v1/merhaba")
                return new HubPageReply(200, "{\"v\":1,\"app\":\"t\",\"terminalId\":\"hub-1\",\"name\":\"Ana kasa\",\"now\":0,\"minV\":1,\"maxV\":1," +
                    "\"boot\":\"b1\",\"stateVersion\":1,\"asked\":\"" + call.Device + "\"}");
            return new HubPageReply(200, "{\"v\":1,\"app\":\"t\",\"ok\":true,\"ticketId\":\"t1\",\"lease\":null,\"asked\":\"" + call.Device + "\"}");
        }

        public int Calls(string opId) { lock (calls) return calls.Count(c => c.OpId == opId); }
        public int Total { get { lock (calls) return calls.Count; } }
        public HubCall Last { get { lock (calls) return calls[calls.Count - 1]; } }
    }

    static HubServer Hub(FakePage page, int port = 0, int maxConnections = 32, Func<long> clock = null)
    {
        var config = new HubConfig("hub-1", Epoch, Secret) {
            App = "test", BranchId = "sube-1", Terminals = new[] { "hub-1", "kasa-2", "kasa-3" },
            Address = IPAddress.Loopback, Port = port, DiscoveryPort = 0, MaxConnections = maxConnections,
        };
        if (clock != null) config.Clock = clock;
        var hub = new HubServer(config, page, null) { ReadTimeoutMs = 1500, PageTimeoutMs = 3000, LongPollMs = 20000 };
        hub.Start();
        return hub;
    }

    static HubClient Client(HubServer hub, string device)
    {
        return new HubClient("127.0.0.1", hub.Port, device, Epoch, HubCrypto.DeviceKey(Secret, device), "test") { RetryBaseMs = 20, RetryMaxMs = 100, TimeoutMs = 5000 };
    }

    static string Op(int n) { return "6f1c1d2e-0000-4000-8000-" + n.ToString("000000000000"); }

    static Dictionary<string, object> Entry(string opId, string device = "kasa-2")
    {
        return Json.Object(Json.Parse("{\"opId\":\"" + opId + "\",\"ticketId\":\"t1\",\"kind\":\"COMMAND\"," +
            "\"cmd\":{\"type\":\"ADD_LINE\",\"productId\":\"p1\",\"quantity\":2,\"note\":null,\"name\":\"Çay\"}," +
            "\"membershipId\":\"m1\",\"staffName\":\"Ayşe\",\"createdAt\":\"2026-12-20T10:00:00Z\"," +
            "\"origin\":{\"terminalId\":\"" + device + "\",\"deviceTime\":\"2026-12-20T10:00:00Z\"}}"));
    }

    static string Result(HubResponse response) { return Json.Text(response.Data, "result"); }

    // --- raw requests, for what the client would never send

    sealed class Req { public string Method, Target, Nonce; public byte[] Key, Bytes; }

    sealed class Raw
    {
        public int Status;
        public HttpHead Head;
        public byte[] Body;
        public string Code { get { return Json.Text(Json.Parse(Encoding.UTF8.GetString(Body)), "error"); } }
    }

    static Req Make(string method, string target, string body, string device, long time, long epoch = Epoch, bool breakSig = false)
    {
        var key = HubCrypto.DeviceKey(Secret, device);
        var nonce = HubCrypto.NewNonce();
        var data = Encoding.UTF8.GetBytes(body);
        var sig = HubCrypto.Hmac(key, HubCrypto.RequestText(method, target, time, nonce, data));
        if (breakSig) sig[0] ^= 1;
        var head = method + " " + target + " HTTP/1.1\r\nHost: hub\r\nContent-Length: " + data.Length + "\r\nX-IK-Device: " + device +
            "\r\nX-IK-Epoch: " + epoch + "\r\nX-IK-Time: " + time + "\r\nX-IK-Nonce: " + nonce + "\r\nX-IK-Sig: " + HubCrypto.Base64Url(sig) + "\r\n\r\n";
        return new Req { Method = method, Target = target, Nonce = nonce, Key = key, Bytes = Encoding.ASCII.GetBytes(head).Concat(data).ToArray() };
    }

    static Raw Exchange(int port, byte[] request)
    {
        using (var client = new TcpClient()) {
            client.Connect(IPAddress.Loopback, port);
            var stream = client.GetStream();
            try { stream.Write(request, 0, request.Length); } catch (IOException) { }
            var head = Wait(HubWire.ReadHead(stream, 16384));
            if (head == null) return null;
            var body = Wait(HubWire.ReadBody(stream, head, HubWire.ContentLength(head, 1 << 20, true)));
            return new Raw { Status = int.Parse(head.Start.Split(' ')[1]), Head = head, Body = body };
        }
    }

    static Raw Exchange(int port, string request) { return Exchange(port, Encoding.ASCII.GetBytes(request)); }

    static bool SignedBy(Raw raw, Req request)
    {
        var sig = raw.Head.Header("X-IK-Sig");
        if (sig == null || raw.Head.Header("X-IK-Nonce") != request.Nonce) return false;
        var expected = HubCrypto.Hmac(request.Key, HubCrypto.ResponseText(raw.Status, request.Method, request.Target,
            long.Parse(raw.Head.Header("X-IK-Time")), request.Nonce, raw.Body));
        return HubCrypto.Same(HubCrypto.FromBase64Url(sig), expected);
    }

    static bool Closed(TcpClient client)
    {
        try {
            var stream = client.GetStream();
            stream.ReadTimeout = 5000;
            return stream.Read(new byte[1], 0, 1) == 0;
        } catch (IOException e) {
            var socket = e.InnerException as SocketException;
            return socket == null || socket.SocketErrorCode != SocketError.TimedOut;
        } catch (ObjectDisposedException) {
            return true;
        }
    }

    const string Record5 = "{\"v\":1,\"boot\":\"b1\",\"version\":5,\"base\":1,\"hub\":{\"terminalId\":\"hub-1\",\"cloud\":\"offline\",\"pending\":3,\"conflicts\":0}," +
        "\"tickets\":[{\"id\":\"t1\",\"tableId\":\"m3\",\"label\":\"Masa 3\",\"ver\":2},{\"id\":\"t2\",\"tableId\":null,\"label\":\"Ç-4\",\"ver\":5}]," +
        "\"removed\":[{\"id\":\"t0\",\"ver\":4}]}";
    const string Record6 = "{\"v\":1,\"boot\":\"b1\",\"version\":6,\"base\":1,\"hub\":{\"terminalId\":\"hub-1\",\"cloud\":\"offline\",\"pending\":4,\"conflicts\":0}," +
        "\"tickets\":[{\"id\":\"t1\",\"tableId\":\"m3\",\"label\":\"Masa 3\",\"ver\":2},{\"id\":\"t2\",\"tableId\":null,\"label\":\"Ç-4\",\"ver\":5}," +
        "{\"id\":\"t3\",\"tableId\":\"m5\",\"label\":\"Masa 5\",\"ver\":6}],\"removed\":[{\"id\":\"t0\",\"ver\":4}]}";

    static List<object> Ids(HubResponse response, string field)
    {
        return Json.Array(Json.Get(response.Data, field)).Select(t => t is string ? t : Json.Get(t, "id")).ToList();
    }

    public static void Main(string[] args)
    {
        Console.WriteLine("Passed {0} hub checks.", Run());
    }

    public static int Run()
    {
        // --- signing formats; expected values computed independently (Python hmac/hashlib)
        Check(HubCrypto.Hex(HubCrypto.Hmac(Encoding.ASCII.GetBytes("Jefe"), "what do ya want for nothing?")) ==
            "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843", "HMAC-SHA256 (RFC 4231 case 2)");
        var key2 = HubCrypto.DeviceKey(Secret, "kasa-2");
        Check(HubCrypto.Hex(key2) == "9dadb322facfac9ca34046ed9ecf8f325f6d4ebb64b4b50cf9670852e41c838c", "device key");
        Check(!HubCrypto.Same(key2, HubCrypto.DeviceKey(Secret, "kasa-3")), "each till has its own key");
        var sample = Encoding.UTF8.GetBytes("{\"v\":1}");
        Check(HubCrypto.Base64Url(HubCrypto.Hmac(key2, HubCrypto.RequestText("POST", "/v1/komut", 1766224800000, "AAAAAAAAAAAAAAAAAAAAAA", sample))) ==
            "YOox1IUyCQGQQ_U8OjuvyiB2HXmQZSHl7VQBXEFVq4E", "request signature");
        Check(HubCrypto.Base64Url(HubCrypto.Hmac(key2, HubCrypto.ResponseText(200, "POST", "/v1/komut", 1766224800000, "AAAAAAAAAAAAAAAAAAAAAA", sample))) ==
            "kVEzNIGj0DbbdUukjMW_h1L1GOUmWmtILePIjbIbJ5Q", "response signature");
        var cmd = Json.Parse("{\"type\":\"ADD_LINE\",\"productId\":\"p1\",\"quantity\":2,\"note\":null,\"name\":\"Çay\"}");
        Check(HubCrypto.Canonical(cmd) == "{\"name\":\"Çay\",\"note\":null,\"productId\":\"p1\",\"quantity\":2,\"type\":\"ADD_LINE\"}", "canonical JSON");
        Check(HubCrypto.OriginSig(key2, Op(1), "t1", "COMMAND", "m1", cmd) == "hdbZa0HkzX676UkaTDuND9l4f0CSPp4xOalurQ3_h0U", "operation signature");
        Check(HubCrypto.BranchTag("sube-1") == "e930b0d1ee07d61f", "branch tag");
        var numbers = new[] { 1e21, 1.5e-7, 0.00012, 123.45, 100, -2.5, 1e-6, 0.1 + 0.2, 5e-324, 123456789012345680000.0, -0.0 };
        Check(string.Join(" ", numbers.Select(HubCrypto.JsNumber)) == "1e+21 1.5e-7 0.00012 123.45 100 -2.5 0.000001 0.30000000000000004 5e-324 123456789012345680000 0",
            "numbers as JavaScript writes them: " + string.Join(" ", numbers.Select(HubCrypto.JsNumber)));
        Check(HubCrypto.Canonical(new List<object> { "a\u0001\"\\\ud800", "😀", 1.0 }) == "[\"a\\u0001\\\"\\\\\\ud800\",\"😀\",1]", "string escapes");
        Check(HubCrypto.Same(new byte[] { 1, 2 }, new byte[] { 1, 2 }) && !HubCrypto.Same(new byte[] { 1, 2 }, new byte[] { 1, 3 }) &&
            !HubCrypto.Same(new byte[] { 1 }, new byte[] { 1, 2 }) && !HubCrypto.Same(null, new byte[] { 1 }), "comparison");
        Check(HubCrypto.FromBase64Url("a+b") == null && HubCrypto.FromBase64Url("") == null && HubCrypto.FromBase64Url("abcde") == null &&
            HubCrypto.ValidNonce(HubCrypto.NewNonce()) && !HubCrypto.ValidNonce("AAAA") && HubCrypto.NewNonce() != HubCrypto.NewNonce(), "nonces");

        var page = new FakePage();
        var hub = Hub(page);
        try {
            var kasa2 = Client(hub, "kasa-2");

            // --- happy path
            var hello = Wait(kasa2.Hello(None));
            Check(hello.Ok && Json.Text(hello.Data, "boot") == "b1" && Json.Text(hello.Data, "asked") == "kasa-2" && page.Last.Path == "/v1/merhaba", "hello reaches the page: " + hello.Code);
            Check(Math.Abs(kasa2.ClockOffsetMs) < 5000, "clock offset learnt");
            var first = Wait(kasa2.Command("r1", Entry(Op(1)), 10000, None));
            Check(first.Ok && Result(first) == "accepted" && first.Attempts == 1, "command accepted: " + first.Code);
            var delivered = page.Last;
            var deliveredOrigin = Json.Get(Json.Get(Json.Parse(delivered.Body), "entry"), "origin");
            Check(delivered.Path == "/v1/komut" && delivered.OpId == Op(1) && delivered.Device == "kasa-2" && delivered.RequestId == "r1" &&
                Json.Text(deliveredOrigin, "sig") == HubCrypto.OriginSig(key2, Op(1), "t1", "COMMAND", "m1", cmd), "page gets the verified, signed entry");
            var again = Wait(kasa2.Command("r1", Entry(Op(1)), 10000, None));
            Check(again.Ok && Result(again) == "duplicate" && page.Calls(Op(1)) == 2, "same opId later: the page answers duplicate");
            var lease = Wait(kasa2.Post("/v1/kilit", new Dictionary<string, object> { { "action", "acquire" }, { "ticketId", "t1" }, { "terminalId", "kasa-2" }, { "staffName", "Ayşe" } }, None));
            Check(lease.Ok && Json.True(lease.Data, "ok") && page.Last.Path == "/v1/kilit" && page.Last.RequestId != null, "lease request");

            // --- one till cannot speak for another
            var calls = page.Total;
            var spoof = Wait(kasa2.Post("/v1/kilit", new Dictionary<string, object> { { "action", "acquire" }, { "ticketId", "t1" }, { "terminalId", "kasa-3" }, { "staffName", "x" } }, None));
            Check(spoof.Verified && spoof.Status == 401 && spoof.Code == "HUB_AUTH", "lease for another till refused");
            var foreign = Entry(Op(2), "kasa-3");
            Json.Object(foreign["origin"])["sig"] = HubCrypto.OriginSig(HubCrypto.DeviceKey(Secret, "kasa-3"), Op(2), "t1", "COMMAND", "m1", foreign["cmd"]);
            var foreignBody = Encoding.UTF8.GetBytes(Json.Write(new Dictionary<string, object> { { "v", 1 }, { "app", "t" }, { "requestId", "r2" }, { "entry", foreign } }));
            var relayed = Wait(kasa2.Send("POST", "/v1/komut", foreignBody, 5000, None));
            Check(relayed.Verified && relayed.Status == 401 && relayed.Code == "HUB_AUTH", "operation of another till refused");
            var altered = Entry(Op(3));
            Json.Object(altered["origin"])["sig"] = HubCrypto.OriginSig(key2, Op(3), "t1", "COMMAND", "m1", altered["cmd"]);
            Json.Object(altered["cmd"])["quantity"] = 3.0;
            var alteredBody = Encoding.UTF8.GetBytes(Json.Write(new Dictionary<string, object> { { "v", 1 }, { "app", "t" }, { "requestId", "r3" }, { "entry", altered } }));
            var changed = Wait(kasa2.Send("POST", "/v1/komut", alteredBody, 5000, None));
            Check(changed.Verified && changed.Status == 401 && changed.Code == "HUB_AUTH" && hub.Count("auth-origin") == 1, "altered operation refused");
            var future = Wait(kasa2.Send("POST", "/v1/merhaba", Encoding.UTF8.GetBytes("{\"v\":2,\"app\":\"t\"}"), 5000, None));
            Check(future.Verified && future.Status == 426 && future.Code == "HUB_VERSION" && Json.Number(future.Data, "maxV") == 1, "newer protocol refused");
            var junk = Wait(kasa2.Send("POST", "/v1/kilit", Encoding.UTF8.GetBytes("{bozuk"), 5000, None));
            Check(junk.Verified && junk.Status == 400 && junk.Code == "HUB_BAD_REQUEST", "broken JSON refused");
            var nowhere = Wait(kasa2.Send("POST", "/v1/yok", Encoding.UTF8.GetBytes("{\"v\":1}"), 5000, None));
            Check(nowhere.Verified && nowhere.Status == 404, "unknown path");
            Check(page.Total == calls, "nothing refused reached the page");

            // --- signatures, clock, replay
            var now = HubCrypto.UnixMs();
            var hi = "{\"v\":1,\"app\":\"t\"}";
            var good = Make("POST", "/v1/merhaba", hi, "kasa-2", now);
            var accepted = Exchange(hub.Port, good.Bytes);
            Check(accepted.Status == 200 && SignedBy(accepted, good), "signed request, signed answer");
            Check(!SignedBy(accepted, new Req { Method = good.Method, Target = good.Target, Nonce = good.Nonce, Key = HubCrypto.DeviceKey(Secret, "kasa-3") }),
                "answer signature belongs to the asking till");
            var replay = Exchange(hub.Port, good.Bytes);
            Check(replay.Status == 401 && replay.Code == "HUB_REPLAY" && SignedBy(replay, good), "replayed nonce refused");
            var broken = Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now, breakSig: true).Bytes);
            Check(broken.Status == 401 && broken.Code == "HUB_AUTH" && broken.Head.Header("X-IK-Sig") == null && hub.Count("auth-sig") == 1, "wrong signature refused, unsigned");
            var oldReq = Make("POST", "/v1/merhaba", hi, "kasa-2", now - 91000);
            var old = Exchange(hub.Port, oldReq.Bytes);
            Check(old.Status == 401 && old.Code == "HUB_CLOCK" && SignedBy(old, oldReq) && Json.Number(Json.Parse(Encoding.UTF8.GetString(old.Body)), "now") != null, "expired time refused with the hub's time");
            Check(Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now + 91000).Bytes).Code == "HUB_CLOCK", "future time refused");
            var stranger = Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-9", now).Bytes);
            Check(stranger.Status == 401 && stranger.Code == "HUB_AUTH" && hub.Count("auth-device") == 1, "unknown till refused");
            var stale = Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: 6).Bytes);
            Check(stale.Status == 401 && stale.Code == "HUB_AUTH" && hub.Count("auth-epoch") == 1, "old key generation refused");
            Check(Exchange(hub.Port, "POST /v1/merhaba HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}").Status == 401 && hub.Count("auth-missing") == 1, "unsigned request refused");
            Check(page.Total == calls + 1, "only the one good raw request reached the page");
            var skewed = Client(hub, "kasa-3");
            skewed.Clock = () => HubCrypto.UnixMs() - 200000;
            var corrected = Wait(skewed.Hello(None));
            Check(corrected.Ok && Math.Abs(skewed.ClockOffsetMs - 200000) < 5000 && hub.Count("HUB_CLOCK") == 3, "a slow clock is corrected from the signed answer");

            // --- answers not signed by the hub are ignored
            var impostor = new TcpListener(IPAddress.Loopback, 0);
            impostor.Start();
            var fake = Task.Run(() => {
                for (var i = 0; i < 2; i++) {
                    using (var c = impostor.AcceptTcpClient()) {
                        var s = c.GetStream();
                        s.ReadTimeout = 5000;
                        var head = Wait(HubWire.ReadHead(s, 8192));
                        Wait(HubWire.ReadBody(s, head, HubWire.ContentLength(head, 65536, true)));
                        var body = Encoding.UTF8.GetBytes("{\"v\":1}");
                        var nonce = head.Header("X-IK-Nonce");
                        var sig = i == 0 ? "AAAA" : HubCrypto.Base64Url(HubCrypto.Hmac(HubCrypto.DeviceKey(Secret, "kasa-3"), HubCrypto.ResponseText(200, "POST", "/v1/merhaba", 1, nonce, body)));
                        var answer = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Length: " + body.Length + "\r\nX-IK-Time: 1\r\nX-IK-Nonce: " + nonce + "\r\nX-IK-Sig: " + sig + "\r\n\r\n");
                        s.Write(answer, 0, answer.Length);
                        s.Write(body, 0, body.Length);
                        try { s.Read(new byte[16], 0, 16); } catch (IOException) { }
                    }
                }
            });
            var liar = new HubClient("127.0.0.1", ((IPEndPoint)impostor.LocalEndpoint).Port, "kasa-2", Epoch, key2, "t");
            for (var i = 0; i < 2; i++) {
                var lie = Wait(liar.Hello(None));
                Check(lie.Status == 200 && !lie.Verified && !lie.Ok && lie.Code == "HUB_UNVERIFIED", "impostor answer " + i + " ignored");
            }
            Done(fake);
            impostor.Stop();

            // --- framing limits; bad input never stops the hub
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\nContent-Length: 65537\r\n\r\n").Status == 413, "body over 64 KB refused before reading it");
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\nContent-Length: 65536\r\n\r\n" + new string('a', 65536)).Status == 401, "64 KB body read, then authentication");
            Check(Exchange(hub.Port, "GET /v1/durum HTTP/1.1\r\nX-Pad: " + new string('a', 9000) + "\r\n\r\n").Status == 431, "header over 8 KB refused");
            Check(Exchange(hub.Port, "HELLO\r\n\r\n").Status == 400, "bad request line");
            Check(Exchange(hub.Port, "DELETE /v1/komut HTTP/1.1\r\n\r\n").Status == 405, "only GET and POST");
            Check(Exchange(hub.Port, "GET /panel HTTP/1.1\r\n\r\n").Status == 404, "only /v1 paths");
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n").Status == 400, "chunked body refused");
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\nContent-Length: 1\r\nContent-length: 1\r\n\r\nx").Status == 400, "repeated header refused");
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\nContent-Length: 1x\r\n\r\n").Status == 400, "bad length refused");
            Check(Exchange(hub.Port, new byte[] { 0x47, 0x45, 0x54, 0x20, 0x2f, 0xff, 0x20, 0x0d, 0x0a, 0x0d, 0x0a }).Status == 400, "binary header refused");
            Check(Exchange(hub.Port, "POST /v1/komut HTTP/1.1\r\n\r\n").Status == 400, "POST without length refused");
            Check(Wait(kasa2.Hello(None)).Ok, "hub still serves after bad input");

            // --- half-open and slow requests are closed, nothing leaks
            Until(() => hub.Connections == 0, "earlier connections finished");
            var idle = new TcpClient();
            idle.Connect(IPAddress.Loopback, hub.Port);
            var start = Encoding.ASCII.GetBytes("POST /v1/komut HTTP/1.1\r\nContent-Len");
            idle.GetStream().Write(start, 0, start.Length);
            var slowBody = new TcpClient();
            slowBody.Connect(IPAddress.Loopback, hub.Port);
            var part = Encoding.ASCII.GetBytes("POST /v1/komut HTTP/1.1\r\nContent-Length: 100\r\n\r\n{\"v\":1");
            slowBody.GetStream().Write(part, 0, part.Length);
            Until(() => hub.Connections == 2, "half-open connections held");
            Until(() => hub.Connections == 0, "half-open connections closed after the read limit");
            Check(hub.Count("timeout") == 2 && Closed(idle) && Closed(slowBody), "both timed out and were closed");
            idle.Close();
            slowBody.Close();

            // --- concurrent commands
            var many = Enumerable.Range(100, 24).Select(n => kasa2.Command("q" + n, Entry(Op(n)), 20000, None)).ToArray();
            Check(Task.WaitAll(many, 30000), "concurrent commands finished");
            Check(many.All(t => t.Result.Ok && Result(t.Result) == "accepted") && Enumerable.Range(100, 24).All(n => page.Calls(Op(n)) == 1),
                "24 concurrent commands, each delivered once");

            // --- page not ready: 503, the client retries with the same opId
            var notReady = hub.Count("HUB_NOT_READY");
            page.Up = false;
            var pending = kasa2.Command("r50", Entry(Op(50)), 30000, None);
            Until(() => hub.Count("HUB_NOT_READY") >= notReady + 2, "page away: 503 HUB_NOT_READY");
            Check(page.Calls(Op(50)) == 0 && !pending.IsCompleted, "nothing delivered while the page is away");
            page.Up = true;
            var late = Wait(pending);
            Check(late.Ok && Result(late) == "accepted" && late.Attempts >= 3 && page.Calls(Op(50)) == 1, "delivered once the page is back");

            // The page takes the request but never answers: 503 after the wait, then the retry is answered.
            hub.PageTimeoutMs = 300;
            var silent = 0;
            page.Ignore = c => c.OpId == Op(51) && Interlocked.Increment(ref silent) == 1;
            var slow = Wait(kasa2.Command("r51", Entry(Op(51)), 30000, None));
            Check(slow.Ok && Result(slow) == "accepted" && slow.Attempts == 2 && page.Calls(Op(51)) == 2, "silent page: 503, then retried");
            page.Ignore = _ => false;
            hub.PageTimeoutMs = 3000;

            // The same opId twice at once reaches the page once.
            page.Gate = new TaskCompletionSource<bool>();
            var copy1 = kasa2.Command("r60", Entry(Op(60)), 30000, None);
            var copy2 = kasa2.Command("r60", Entry(Op(60)), 30000, None);
            Until(() => page.Calls(Op(60)) == 1 && hub.Count("coalesced") == 1, "second copy joins the first");
            var gate = page.Gate;
            page.Gate = null;
            gate.SetResult(true);
            Check(Wait(copy1).Ok && Wait(copy2).Ok && page.Calls(Op(60)) == 1, "same opId at once delivered once");

            // --- discovery
            var target = new List<IPEndPoint> { new IPEndPoint(IPAddress.Loopback, hub.DiscoveryPort) };
            var found = Wait(HubClient.Discover("sube-1", "kasa-2", key2, target, 5000, None));
            Check(found != null && found.Address == "127.0.0.1" && found.Port == hub.Port && found.Epoch == Epoch && found.TerminalId == "hub-1", "discovery answer");
            var ignored = hub.Count("discovery-ignored");
            using (var udp = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0))) {
                foreach (var query in new[] {
                    "{\"q\":\"ik-hub\",\"b\":\"" + HubCrypto.BranchTag("sube-2") + "\",\"n\":\"" + HubCrypto.NewNonce() + "\",\"d\":\"kasa-2\"}",
                    "{\"q\":\"ik-hub\",\"b\":\"" + HubCrypto.BranchTag("sube-1") + "\",\"n\":\"" + HubCrypto.NewNonce() + "\",\"d\":\"kasa-9\"}",
                    "{\"q\":\"ik-hub\",\"b\":\"" + HubCrypto.BranchTag("sube-1") + "\",\"n\":\"kisa\",\"d\":\"kasa-2\"}",
                    "bozuk",
                }) {
                    var bytes = Encoding.UTF8.GetBytes(query);
                    udp.Send(bytes, bytes.Length, target[0]);
                }
            }
            Until(() => hub.Count("discovery-ignored") == ignored + 4, "other branch, unknown till and bad queries get no answer");
            Check(hub.Count("discovery-answered") == 1, "only the real query was answered");
            using (var forger = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0))) {
                var forged = Task.Run(async () => {
                    var got = await forger.ReceiveAsync();
                    var bad = Encoding.UTF8.GetBytes("{\"v\":1,\"terminalId\":\"x\",\"addr\":\"127.0.0.1\",\"port\":1,\"epoch\":7,\"sig\":\"" + HubCrypto.Base64Url(new byte[32]) + "\"}");
                    await forger.SendAsync(bad, bad.Length, got.RemoteEndPoint);
                });
                var fooled = Wait(HubClient.Discover("sube-1", "kasa-2", key2, new List<IPEndPoint> { (IPEndPoint)forger.Client.LocalEndPoint }, 1000, None));
                Done(forged);
                Check(fooled == null, "unsigned discovery answer ignored");
            }
            Check(HubClient.BroadcastTargets(HubProtocol.DiscoveryPort).Exists(t => t.Address.Equals(IPAddress.Broadcast)), "broadcast targets");

            // --- long poll
            var noState = Wait(kasa2.State(null, null, None));
            Check(noState.Verified && noState.Status == 503 && noState.Code == "HUB_NOT_READY", "no state published yet");
            Check(!hub.Publish("{bozuk") && !hub.Publish("{\"v\":1,\"boot\":\"b1\",\"version\":1,\"base\":2,\"hub\":{},\"tickets\":[],\"removed\":[]}"), "malformed state refused");
            Check(hub.Publish(Record5), "state published");
            var full = Wait(kasa2.State(null, null, None));
            Check(full.Ok && Json.True(full.Data, "full") && Json.Number(full.Data, "version") == 5 && Json.Get(full.Data, "from") == null &&
                string.Join(",", Ids(full, "tickets")) == "t1,t2" && Json.Get(Json.Array(Json.Get(full.Data, "tickets"))[0], "ver") == null &&
                Json.Number(Json.Get(full.Data, "hub"), "pending") == 3, "full picture without change marks");
            var delta = Wait(kasa2.State(3, "b1", None));
            Check(delta.Ok && !Json.True(delta.Data, "full") && Json.Number(delta.Data, "from") == 3 && string.Join(",", Ids(delta, "tickets")) == "t2" &&
                string.Join(",", Ids(delta, "removed")) == "t0", "changes since a version");
            Check(Json.True(Wait(kasa2.State(5, "b0", None)).Data, "full") && Json.True(Wait(kasa2.State(9, "b1", None)).Data, "full") &&
                Json.True(Wait(kasa2.State(0, "b1", None)).Data, "full"), "other boot, future or too old version: full picture");
            Check(!Wait(kasa2.State(1, "b 1", None)).Ok, "bad boot refused");
            hub.LongPollMs = 300;
            var beat = Wait(kasa2.State(5, "b1", None));
            Check(beat.Ok && !Json.True(beat.Data, "full") && Json.Number(beat.Data, "version") == 5 && Ids(beat, "tickets").Count == 0 && Ids(beat, "removed").Count == 0,
                "empty answer when the long poll times out");
            hub.LongPollMs = 20000;
            var watch = Stopwatch.StartNew();
            var poll = kasa2.State(5, "b1", None);
            Until(() => hub.Waiting == 1, "long poll waiting");
            Check(!poll.IsCompleted, "long poll holds while nothing changes");
            Check(hub.Publish(Record5) && hub.Waiting == 1, "same version does not wake it");
            Check(hub.Publish(Record6), "new version published");
            var woke = Wait(poll);
            Check(woke.Ok && Json.Number(woke.Data, "version") == 6 && string.Join(",", Ids(woke, "tickets")) == "t3" && watch.ElapsedMilliseconds < 15000,
                "long poll wakes early on a change");
            Until(() => hub.Waiting == 0, "no poll left waiting");
            page.Up = false;
            Check(Wait(kasa2.State(6, "b1", None)).Code == "HUB_NOT_READY", "page away: no state");
            page.Up = true;

            // --- dispose ends waiting polls and frees everything
            var hanging = kasa2.State(6, "b1", None);
            Until(() => hub.Waiting == 1, "poll waiting before stop");
            hub.Dispose();
            Check(!Wait(hanging).Ok, "stop ends the long poll");
            Until(() => hub.Connections == 0, "no connection left after stop");
            Check(Wait(kasa2.Hello(None)).Code == "HUB_UNREACHABLE", "stopped hub refuses connections");
        } finally {
            hub.Dispose();
        }

        // --- connection limit
        var small = Hub(new FakePage(), maxConnections: 4);
        small.ReadTimeoutMs = 10000;
        try {
            var holders = new List<TcpClient>();
            for (var i = 0; i < 4; i++) {
                var holder = new TcpClient();
                holder.Connect(IPAddress.Loopback, small.Port);
                holders.Add(holder);
            }
            Until(() => small.Connections == 4, "four connections held");
            var extra = new TcpClient();
            extra.Connect(IPAddress.Loopback, small.Port);
            Check(Closed(extra), "fifth connection closed at once");
            Until(() => small.Count("refused") == 1, "refusal counted");
            extra.Close();
            foreach (var holder in holders) holder.Close();
            Until(() => small.Connections == 0, "slots freed when clients leave");
            Check(Wait(Client(small, "kasa-2").Hello(None)).Ok, "serves again");
        } finally {
            small.Dispose();
        }

        // --- nonces expire
        long shift = 0;
        Func<long> clock = () => HubCrypto.UnixMs() + Interlocked.Read(ref shift);
        var timed = Hub(new FakePage(), clock: clock);
        try {
            var client = Client(timed, "kasa-2");
            client.Clock = clock;
            Check(Wait(client.Hello(None)).Ok && timed.NonceCount == 1, "nonce kept");
            Interlocked.Exchange(ref shift, 6 * 60 * 1000);
            Check(Wait(client.Hello(None)).Ok && timed.NonceCount == 1, "expired nonce dropped");
        } finally {
            timed.Dispose();
        }

        // --- stop frees the port; a busy port is reported, not swapped
        var before = Hub(new FakePage());
        var port = before.Port;
        Check(Wait(Client(before, "kasa-2").Hello(None)).Ok, "first hub serves");
        before.Dispose();
        var after = Hub(new FakePage(), port: port);
        try {
            Check(after.Port == port && Wait(Client(after, "kasa-2").Hello(None)).Ok, "restarted hub listens on the same port");
            string busy = null;
            try { Hub(new FakePage(), port: port).Dispose(); } catch (HubException e) { busy = e.Code; }
            Check(busy == "HUB_PORT_BUSY", "busy port reported: " + busy);
        } finally {
            after.Dispose();
        }
        return count;
    }
}
