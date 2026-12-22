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

    static HubServer Hub(FakePage page, int port = 0, int maxConnections = 32, Func<long> clock = null,
        long epoch = Epoch, byte[] secret = null, long? prevEpoch = null, byte[] prevSecret = null)
    {
        var config = new HubConfig("hub-1", epoch, secret ?? Secret) {
            PrevEpoch = prevEpoch, PrevSecret = prevSecret == null ? null : (byte[])prevSecret.Clone(),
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
        return new HubClient("127.0.0.1", hub.Port, device, Epoch, HubCrypto.DeviceKey(Secret, device), "test") {
            RetryBaseMs = 20, RetryMaxMs = 100, TimeoutMs = 5000, OpKey = OpKeyOf(device),
        };
    }

    /// <summary>A made-up operation key per till, unrelated to the branch secret (the hub never has it).</summary>
    static byte[] OpKeyOf(string device) { return HubCrypto.Hmac(Enumerable.Range(64, 32).Select(i => (byte)i).ToArray(), "test-op:" + device); }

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

    static Req Make(string method, string target, string body, string device, long time, long epoch = Epoch, bool breakSig = false, byte[] secret = null)
    {
        var key = HubCrypto.DeviceKey(secret ?? Secret, device);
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
        } catch (InvalidOperationException) {
            // Already reset by the hub: the socket reports itself not connected.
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
        Console.WriteLine("Passed {0} local print checks.", LocalPrintsTests.Run());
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
        Check(HubCrypto.OriginSig(key2, Entry(Op(1))) == HubCrypto.SignOp(key2, HubCrypto.OpMessage(Op(1), "t1", "COMMAND", "m1", Json.Object(cmd))), "operation signature");
        count += SignatureVectors.Run();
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
                Json.Text(deliveredOrigin, "sig") == HubCrypto.OriginSig(OpKeyOf("kasa-2"), Entry(Op(1))) && Json.Number(deliveredOrigin, "epoch") == Epoch,
                "page gets the entry signed with the till's opKey, with its epoch");
            Check(Json.Text(deliveredOrigin, "sig") != HubCrypto.OriginSig(key2, Entry(Op(1))), "origin.sig is not made with the device key the hub can derive");
            var again = Wait(kasa2.Command("r1", Entry(Op(1)), 10000, None));
            Check(again.Ok && Result(again) == "duplicate" && page.Calls(Op(1)) == 2, "same opId later: the page answers duplicate");
            var lease = Wait(kasa2.Post("/v1/kilit", new Dictionary<string, object> { { "action", "acquire" }, { "ticketId", "t1" }, { "terminalId", "kasa-2" }, { "staffName", "Ayşe" } }, None));
            Check(lease.Ok && Json.True(lease.Data, "ok") && page.Last.Path == "/v1/kilit" && page.Last.RequestId != null, "lease request");

            // --- one till cannot speak for another
            var calls = page.Total;
            var spoof = Wait(kasa2.Post("/v1/kilit", new Dictionary<string, object> { { "action", "acquire" }, { "ticketId", "t1" }, { "terminalId", "kasa-3" }, { "staffName", "x" } }, None));
            Check(spoof.Verified && spoof.Status == 401 && spoof.Code == "HUB_AUTH", "lease for another till refused");
            var foreign = Entry(Op(2), "kasa-3");
            Json.Object(foreign["origin"])["sig"] = HubCrypto.OriginSig(OpKeyOf("kasa-3"), foreign);
            var foreignBody = Encoding.UTF8.GetBytes(Json.Write(new Dictionary<string, object> { { "v", 1 }, { "app", "t" }, { "requestId", "r2" }, { "entry", foreign } }));
            var relayed = Wait(kasa2.Send("POST", "/v1/komut", foreignBody, 5000, None));
            Check(relayed.Verified && relayed.Status == 401 && relayed.Code == "HUB_AUTH", "operation of another till refused");
            var future = Wait(kasa2.Send("POST", "/v1/merhaba", Encoding.UTF8.GetBytes("{\"v\":2,\"app\":\"t\"}"), 5000, None));
            Check(future.Verified && future.Status == 426 && future.Code == "HUB_VERSION" && Json.Number(future.Data, "maxV") == 1, "newer protocol refused");
            var junk = Wait(kasa2.Send("POST", "/v1/kilit", Encoding.UTF8.GetBytes("{bozuk"), 5000, None));
            Check(junk.Verified && junk.Status == 400 && junk.Code == "HUB_BAD_REQUEST", "broken JSON refused");
            var nowhere = Wait(kasa2.Send("POST", "/v1/yok", Encoding.UTF8.GetBytes("{\"v\":1}"), 5000, None));
            Check(nowhere.Verified && nowhere.Status == 404, "unknown path");
            Check(page.Total == calls, "nothing refused reached the page");

            // --- origin.sig is the cloud's to check: the hub carries it untouched, byte for byte.
            // An operation whose content no longer matches its signature still goes through here
            // (the hub has no opKey); the cloud refuses it when the hub relays it.
            var altered = Entry(Op(3));
            Json.Object(altered["origin"])["sig"] = HubCrypto.OriginSig(OpKeyOf("kasa-2"), altered);
            Json.Object(altered["origin"])["epoch"] = (double)Epoch;
            Json.Object(altered["cmd"])["quantity"] = 3.0;
            var alteredText = "{\"v\":1,\"app\":\"t\",\"requestId\":\"r3\",  \"entry\":" + Json.Write(altered) + ",\"extra\":\"\\u00e7\"}";
            var alteredBody = Encoding.UTF8.GetBytes(alteredText);
            var carried = Wait(kasa2.Send("POST", "/v1/komut", alteredBody, 5000, None));
            Check(carried.Ok && Result(carried) == "accepted" && page.Calls(Op(3)) == 1 && hub.Count("auth-origin") == 0, "operation carried without an origin check");
            Check(Encoding.UTF8.GetBytes(page.Last.Body).SequenceEqual(alteredBody), "the page gets the request body byte for byte");
            Check(Json.Text(Json.Get(Json.Get(Json.Parse(page.Last.Body), "entry"), "origin"), "sig") == Json.Text(altered["origin"], "sig"), "origin.sig untouched");
            calls = page.Total;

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
            Check(stranger.Status == 401 && stranger.Code == "HUB_DEVICE_REVOKED" && hub.Count("auth-revoked") == 1, "unknown till refused");
            // The cloud revoked kasa-3: its still valid transport key no longer writes on the LAN.
            hub.SetTerminals(new[] { "HUB-1", "kasa-2" });
            var revoked = Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-3", now).Bytes);
            Check(revoked.Status == 401 && revoked.Code == "HUB_DEVICE_REVOKED" && hub.Count("auth-revoked") == 2, "revoked till refused with its own code");
            hub.SetTerminals(null);
            Check(Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-3", now).Bytes).Code == "HUB_DEVICE_REVOKED", "no list from the cloud keeps the last known one");
            hub.SetTerminals(new[] { "hub-1", "kasa-2", "kasa-3" });
            var stale = Exchange(hub.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: 6).Bytes);
            Check(stale.Status == 401 && stale.Code == "HUB_EPOCH" && hub.Count("auth-epoch") == 1 && stale.Head.Header("X-IK-Sig") == null &&
                Json.Number(Json.Parse(Encoding.UTF8.GetString(stale.Body)), "epoch") == Epoch, "unknown key generation refused, naming the hub's (unsigned)");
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

        Generations();
        SlowConnections();
        UnverifiedTotal();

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
        count += ShellTests.Run();
        return count;
    }

    static List<IPEndPoint> DiscoveryAt(HubServer hub) { return new List<IPEndPoint> { new IPEndPoint(IPAddress.Loopback, hub.DiscoveryPort) }; }

    /// <summary>Key generations (§23.6): the current and the previous one pass, older ones get HUB_EPOCH.</summary>
    static void Generations()
    {
        var secret8 = Enumerable.Range(33, 32).Select(i => (byte)i).ToArray();
        var secret9 = Enumerable.Range(150, 32).Select(i => (byte)i).ToArray();
        var key2 = HubCrypto.DeviceKey(Secret, "kasa-2");
        var hi = "{\"v\":1,\"app\":\"t\"}";

        // A hub renewed to 8 that still holds 7.
        var renewedPage = new FakePage();
        var renewed = Hub(renewedPage, epoch: 8, secret: secret8, prevEpoch: Epoch, prevSecret: Secret);
        try {
            var now = HubCrypto.UnixMs();
            var current = Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: 8, secret: secret8);
            var currentRaw = Exchange(renewed.Port, current.Bytes);
            Check(currentRaw.Status == 200 && SignedBy(currentRaw, current), "current generation accepted");
            var previous = Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: Epoch, secret: Secret);
            var previousRaw = Exchange(renewed.Port, previous.Bytes);
            Check(previousRaw.Status == 200 && SignedBy(previousRaw, previous), "previous generation accepted, answered with its key");
            var older = Exchange(renewed.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: 6, secret: Secret).Bytes);
            Check(older.Status == 401 && older.Code == "HUB_EPOCH" && Json.Number(Json.Parse(Encoding.UTF8.GetString(older.Body)), "epoch") == 8 &&
                older.Head.Header("X-IK-Sig") == null, "two generations old refused with HUB_EPOCH");
            var mixed = Exchange(renewed.Port, Make("POST", "/v1/merhaba", hi, "kasa-2", now, epoch: Epoch, secret: secret8).Bytes);
            Check(mixed.Status == 401 && mixed.Code == "HUB_AUTH", "previous epoch with the current generation's key refused");

            // A till still on 7 (no renewal yet) talks to it as before.
            var behindTill = Client(renewed, "kasa-2");
            var hello = Wait(behindTill.Hello(None));
            Check(hello.Ok && behindTill.ActiveEpoch == Epoch && renewed.Count("auth-epoch") == 1, "till on the previous generation served directly");
            var command = Wait(behindTill.Command("g1", Entry(Op(70)), 10000, None));
            Check(command.Ok && Result(command) == "accepted" && Json.Number(Json.Get(Json.Get(Json.Parse(renewedPage.Last.Body), "entry"), "origin"), "epoch") == Epoch,
                "its command carried, origin.epoch its own generation");
            var found = Wait(HubClient.Discover("sube-1", "kasa-2", Epoch, key2, null, null, DiscoveryAt(renewed), 5000, None));
            Check(found != null && found.Epoch == Epoch, "discovery answers a till on the previous generation with that generation");
            var foundNew = Wait(HubClient.Discover("sube-1", "kasa-2", 8, HubCrypto.DeviceKey(secret8, "kasa-2"), Epoch, key2, DiscoveryAt(renewed), 5000, None));
            Check(foundNew != null && foundNew.Epoch == 8, "and a renewed till with the current one");
        } finally {
            renewed.Dispose();
        }

        // A hub still on 7 (no previous) and tills renewed before it.
        var behindPage = new FakePage();
        var behind = Hub(behindPage);
        try {
            var ahead = new HubClient("127.0.0.1", behind.Port, "kasa-2", 8, HubCrypto.DeviceKey(secret8, "kasa-2"), "test", Epoch, key2) {
                OpKey = OpKeyOf("kasa-2"), RetryBaseMs = 20, RetryMaxMs = 100,
            };
            var refusals = behind.Count("auth-epoch");
            var hello = Wait(ahead.Hello(None));
            Check(hello.Ok && ahead.ActiveEpoch == Epoch && ahead.HubEpoch == Epoch && behind.Count("auth-epoch") == refusals + 1,
                "renewed till signs with its previous key once the hub names that generation");
            var command = Wait(ahead.Command("g2", Entry(Op(71)), 10000, None));
            var origin = Json.Get(Json.Get(Json.Parse(behindPage.Last.Body), "entry"), "origin");
            Check(command.Ok && command.Attempts == 1 && Json.Number(origin, "epoch") == 8 && Json.Text(origin, "sig") == HubCrypto.OriginSig(OpKeyOf("kasa-2"), Entry(Op(71))),
                "its command: transport on the previous key, origin.epoch its current generation");
            var found = Wait(HubClient.Discover("sube-1", "kasa-2", 8, HubCrypto.DeviceKey(secret8, "kasa-2"), Epoch, key2, DiscoveryAt(behind), 5000, None));
            Check(found != null && found.Epoch == Epoch, "discovery answer checked with the previous key");

            var lost = new HubClient("127.0.0.1", behind.Port, "kasa-2", 9, HubCrypto.DeviceKey(secret9, "kasa-2"), "test", 8, HubCrypto.DeviceKey(secret8, "kasa-2")) {
                OpKey = OpKeyOf("kasa-2"), RetryBaseMs = 20, RetryMaxMs = 100,
            };
            var none = Wait(lost.Hello(None));
            Check(!none.Ok && !none.Verified && none.Code == "HUB_EPOCH" && none.HubEpoch == Epoch, "neither generation: HUB_EPOCH, naming the hub's");
            var calls = behindPage.Total;
            var refused = Wait(lost.Command("g3", Entry(Op(72)), 10000, None));
            Check(refused.Code == "HUB_EPOCH" && refused.Attempts == 1 && behindPage.Total == calls, "HUB_EPOCH is not retried and reaches no page");
            lost.Forget();
        } finally {
            behind.Dispose();
        }
    }

    static bool Bindable(IPAddress address)
    {
        try {
            using (var socket = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp)) {
                socket.Bind(new IPEndPoint(address, 0));
                return true;
            }
        } catch (SocketException) {
            return false;
        }
    }

    /// <summary>
    /// §23.3: many address aliases of one machine cannot take every connection: unauthenticated
    /// connections together stay under MaxUnverifiedTotal; an authenticated client still gets in.
    /// </summary>
    static void UnverifiedTotal()
    {
        var config = new HubConfig("hub-1", Epoch, Secret) {
            App = "test", Terminals = new[] { "hub-1", "kasa-3" }, Address = IPAddress.Loopback, Port = 0, DiscoveryPort = -1,
            MaxUnverifiedPerAddress = 4, MaxUnverifiedTotal = 2,
        };
        Check(HubProtocol.MaxUnverifiedTotal * 2 == HubProtocol.MaxConnections, "half the slots stay for verified clients");
        var guard = new HubServer(config, new FakePage(), null) { ReadTimeoutMs = 10000, HeadTimeoutMs = 3000 };
        guard.Start();
        var open = new List<TcpClient>();
        try {
            for (var i = 0; i < 3; i++) {
                var c = new TcpClient(AddressFamily.InterNetwork);
                c.Connect(IPAddress.Loopback, guard.Port);
                open.Add(c);
            }
            Until(() => guard.Count("refused-unverified") == 1 && guard.Connections == 2, "third unauthenticated connection refused under the total cap");
            Check(guard.Count("refused-address") == 0, "refused by the total, not the per-address limit");
            foreach (var c in open) c.Close();
            Until(() => guard.Connections == 0, "slots freed");
            var legit = new HubClient("127.0.0.1", guard.Port, "kasa-3", Epoch, HubCrypto.DeviceKey(Secret, "kasa-3"), "test") { OpKey = OpKeyOf("kasa-3") };
            Check(Wait(legit.Hello(None)).Ok, "a verified client gets through afterwards");
        } finally {
            foreach (var c in open) c.Close();
            guard.Dispose();
        }
    }

    /// <summary>
    /// §23.3: one address holding many slow connections cannot keep another address out, and a head
    /// trickled byte by byte is cut off after the head limit. Two source addresses on one machine:
    /// 127.0.0.2 where the system allows it (Windows, Linux), otherwise IPv4 against IPv6 loopback.
    /// </summary>
    static void SlowConnections()
    {
        var second = IPAddress.Parse("127.0.0.2");
        var viaSecond = Bindable(second);
        if (!viaSecond && !Bindable(IPAddress.IPv6Loopback)) throw new Exception("Hub check needs a second loopback address (127.0.0.2 or ::1).");
        var config = new HubConfig("hub-1", Epoch, Secret) {
            App = "test", Terminals = new[] { "hub-1", "kasa-2", "kasa-3" }, Address = viaSecond ? IPAddress.Loopback : IPAddress.IPv6Any, Port = 0, DiscoveryPort = -1,
        };
        var guard = new HubServer(config, new FakePage(), null) { ReadTimeoutMs = 10000, HeadTimeoutMs = 3000, LongPollMs = 20000 };
        guard.Start();
        var slow = new List<TcpClient>();
        Func<TcpClient> attacker = () => {
            var c = viaSecond ? new TcpClient(new IPEndPoint(second, 0)) : new TcpClient(AddressFamily.InterNetwork);
            c.Connect(IPAddress.Loopback, guard.Port);
            return c;
        };
        var legitHost = viaSecond ? "127.0.0.1" : "::1";
        try {
            var legit = new HubClient(legitHost, guard.Port, "kasa-3", Epoch, HubCrypto.DeviceKey(Secret, "kasa-3"), "test") { OpKey = OpKeyOf("kasa-3") };
            // Authenticated long polls do not count against their address.
            Check(guard.Publish(Record5), "state for long polls");
            var polls = new List<Task<HubResponse>>();
            for (var i = 1; i <= 5; i++) {
                polls.Add(legit.State(5, "b1", None));
                var held = i;
                Until(() => guard.Waiting == held, "authenticated long poll " + i + " held");
            }
            Check(guard.Count("refused-address") == 0, "five authenticated long polls held from one address");
            Check(Wait(legit.Hello(None)).Ok, "and that address still gets a new request through");

            var start = Stopwatch.StartNew();
            for (var i = 0; i < 32; i++) {
                var c = attacker();
                var part = Encoding.ASCII.GetBytes("POST /v1/komut HTTP/1.1\r\nX-A: ");
                try { c.GetStream().Write(part, 0, part.Length); } catch (IOException) { }
                slow.Add(c);
            }
            Until(() => guard.Count("refused-address") == 28 && guard.Connections == 5 + 4, "one address holds at most 4 unauthenticated connections; 28 closed at once");
            var trickle = Task.Run(async () => {
                for (var round = 0; round < 25; round++) {
                    foreach (var c in slow) try { c.GetStream().Write(new byte[] { (byte)'a' }, 0, 1); } catch (Exception) { }
                    await Task.Delay(200);
                }
            });
            var watch = Stopwatch.StartNew();
            var hello = Wait(legit.Hello(None));
            Check(hello.Ok && watch.ElapsedMilliseconds < 2000, "another address served at once while one holds 32 slow connections");
            var command = Wait(legit.Command("s1", Entry(Op(80), "kasa-3"), 5000, None));
            Check(command.Ok && Result(command) == "accepted", "and its command goes through");
            var more = attacker();
            Check(Closed(more), "the slow address gets no fifth connection");
            more.Close();
            Until(() => guard.Connections == 5, "trickled heads cut off after the head limit");
            Check(start.ElapsedMilliseconds < 9000 && guard.Count("timeout") == 4 && slow.All(Closed), "cut at the 3 s head limit, not the 10 s read limit");
            Done(trickle);
            Check(Wait(legit.Hello(None)).Ok, "served after the slow connections are gone");
            guard.Dispose();
            Check(polls.All(p => !Wait(p).Ok), "stop ends the held polls");
        } finally {
            foreach (var c in slow) c.Close();
            guard.Dispose();
        }
    }
}

// The operation signature must match the cloud's (apps/api/src/pos/hub.sign.ts) byte for byte.
static class SignatureVectors
{
    private static int count;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Signature check failed: " + what);
        count++;
    }

    static Dictionary<string, object> O(string json) { return Json.Object(Json.Parse(json)); }

    public static int Run()
    {
        count = 0;
        // --- shared vector of apps/api/src/pos/hub.spec.ts (secret = bytes 0..31)
        var secret = Enumerable.Range(0, 32).Select(i => (byte)i).ToArray();
        Check(HubCrypto.Base64Url(secret) == "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8", "vector secret");
        var key = HubCrypto.DeviceKey(secret, "11111111-1111-4111-8111-111111111111");
        Check(HubCrypto.Base64Url(key) == "FMD-ZeL0zyqV2IKszvCWR4xf_LSEzCzwaWQ8detuSo0", "cloud vector: device key");
        Check(HubCrypto.Same(key, HubCrypto.DeviceKey(secret, "11111111-1111-4111-8111-111111111111".ToUpperInvariant())), "device key: terminal id in lower case");
        var body = O("{\"clientOpId\":\"22222222-2222-4222-8222-222222222222\",\"version\":3,\"offline\":true,\"type\":\"ADD_ITEM\"," +
            "\"menuItemId\":\"55555555-5555-4555-8555-555555555555\",\"quantity\":2,\"note\":\"Acısız\",\"options\":[{\"b\":1,\"a\":\"x\"}]}");
        var message = HubCrypto.OpMessage("22222222-2222-4222-8222-222222222222", "33333333-3333-4333-8333-333333333333", "COMMAND",
            "44444444-4444-4444-8444-444444444444", body);
        Check(message == "22222222-2222-4222-8222-222222222222|33333333-3333-4333-8333-333333333333|COMMAND|44444444-4444-4444-8444-444444444444|" +
            "e0201e6db717723fd2bc6d76e8b874d69b822b50f465656695ba07ba0a642021", "cloud vector: signed text");
        Check(HubCrypto.SignOp(key, message) == "hOHwMc0hdlYc9va0xXvoxPp61DC0Hmmj9K1WAh_yXDQ", "cloud vector: signature");
        // The same operation as a hub entry (cmd without the envelope fields the sync adds).
        var entry = O("{\"opId\":\"22222222-2222-4222-8222-222222222222\",\"ticketId\":\"33333333-3333-4333-8333-333333333333\",\"kind\":\"COMMAND\"," +
            "\"cmd\":{\"type\":\"ADD_ITEM\",\"menuItemId\":\"55555555-5555-4555-8555-555555555555\",\"quantity\":2,\"note\":\"Acısız\",\"options\":[{\"b\":1,\"a\":\"x\"}]}," +
            "\"membershipId\":\"44444444-4444-4444-8444-444444444444\",\"staffName\":\"Ayşe\",\"createdAt\":\"2026-12-20T10:00:00.000Z\"," +
            "\"origin\":{\"terminalId\":\"11111111-1111-4111-8111-111111111111\",\"deviceTime\":\"2026-12-20T10:00:00.000Z\"}}");
        Check(HubCrypto.OriginSig(key, entry) == "hOHwMc0hdlYc9va0xXvoxPp61DC0Hmmj9K1WAh_yXDQ", "cloud vector from a hub entry");
        var moved = O(Json.Write(entry));
        moved["opId"] = "22222222-2222-4222-8222-222222222222".ToUpperInvariant();
        Json.Object(moved["cmd"])["version"] = 9.0;
        Json.Object(moved["cmd"])["localPrinted"] = new List<object> { "DRAWER" };
        Check(HubCrypto.OriginSig(key, moved) == "hOHwMc0hdlYc9va0xXvoxPp61DC0Hmmj9K1WAh_yXDQ", "envelope fields and id case do not change it");
        Json.Object(moved["cmd"])["quantity"] = 3.0;
        Check(HubCrypto.OriginSig(key, moved) != "hOHwMc0hdlYc9va0xXvoxPp61DC0Hmmj9K1WAh_yXDQ", "content changes it");

        // --- origin.sig with the operation key. Expected values computed independently with Python
        // hmac/hashlib: opSecret = bytes 32..63, opKey = HMAC-SHA256(opSecret, "op:" + lower-case
        // terminalId) (hub.sign.ts opKey; the till itself only receives opKey), same terminal and
        // operation as above. They equal the cloud's vector in hub.spec.ts.
        var opSecret = Enumerable.Range(32, 32).Select(i => (byte)i).ToArray();
        Check(HubCrypto.Base64Url(opSecret) == "ICEiIyQlJicoKSorLC0uLzAxMjM0NTY3ODk6Ozw9Pj8", "opKey vector: opSecret");
        var opKey = HubCrypto.Hmac(opSecret, "op:" + "11111111-1111-4111-8111-111111111111");
        Check(HubCrypto.Base64Url(opKey) == "tynMv7rQVlA-_MAgAc50Nd4d5HLqZ3XDPunytRSeQuo", "opKey vector: opKey");
        Check(HubCrypto.SignOp(opKey, message) == "HKRdFixUM6nFwkAIRa5saVdmOgPoXPunOz8BpkXXjRU", "opKey vector: signature");
        Check(HubCrypto.OriginSig(opKey, entry) == "HKRdFixUM6nFwkAIRa5saVdmOgPoXPunOz8BpkXXjRU", "opKey vector from a hub entry");
        var withEpoch = O(Json.Write(entry));
        Json.Object(withEpoch["origin"])["epoch"] = 7.0;
        Check(HubCrypto.OriginSig(opKey, withEpoch) == "HKRdFixUM6nFwkAIRa5saVdmOgPoXPunOz8BpkXXjRU", "origin.epoch is not part of the signed text");

        // --- further vectors computed with Node's crypto by the cloud's rules (not by this code)
        var terminal = "AAAAAAAA-1111-4111-8111-111111111111";
        var key2 = HubCrypto.DeviceKey(secret, terminal);
        Check(HubCrypto.Base64Url(key2) == "RC3z_5m21B4Q6-7wZ4NyEj6Dd7i0YTxw8mBfDTH2Af4", "device key of an upper-case terminal id");
        // OPEN: the cloud sees { id, tableId?, guestCount?, customerName? } (sync.ts openBody); names, area,
        // an unset guest count and the till's temporary number stay out.
        var open = O("{\"opId\":\"bbbbbbbb-2222-4222-8222-222222222222\",\"ticketId\":\"cccccccc-3333-4333-8333-333333333333\",\"kind\":\"OPEN\"," +
            "\"open\":{\"id\":\"cccccccc-3333-4333-8333-333333333333\",\"tableId\":\"eeeeeeee-5555-4555-8555-555555555555\",\"tableName\":\"Masa 3\"," +
            "\"areaName\":\"Bahçe\",\"guestCount\":0,\"customerName\":\"Ayşe Öz\",\"tempNumber\":3}," +
            "\"membershipId\":\"dddddddd-4444-4444-8444-444444444444\",\"staffName\":\"Ayşe\",\"createdAt\":\"2026-12-20T10:00:00.000Z\"," +
            "\"origin\":{\"terminalId\":\"" + terminal + "\",\"deviceTime\":\"2026-12-20T10:00:00.000Z\"}}");
        Check(HubCrypto.EntryMessage(open) == "bbbbbbbb-2222-4222-8222-222222222222|cccccccc-3333-4333-8333-333333333333|OPEN|dddddddd-4444-4444-8444-444444444444|" +
            "50f3f9fede5d9327ebb4dab9e3d5a3bb7e1650125237c48a2b78ba05558247bf", "OPEN signed text");
        Check(HubCrypto.OriginSig(key2, open) == "BHae-qAxFi4X2gjSA-lKaXTOV8INCJRRbQkLuIZD_90", "OPEN signature");
        var send = O("{\"opId\":\"BBBBBBBB-2222-4222-8222-000000000009\",\"ticketId\":\"cccccccc-3333-4333-8333-333333333333\",\"kind\":\"COMMAND\"," +
            "\"cmd\":{\"type\":\"SEND\",\"lines\":[{\"lineId\":\"tmp-bbbbbbbb-2222-4222-8222-000000000001\",\"quantity\":1.5,\"price\":12.34}],\"note\":\"Kapı \\\"2\\\" \\\\ çabuk\"}," +
            "\"membershipId\":\"dddddddd-4444-4444-8444-444444444444\",\"staffName\":\"Ayşe\",\"createdAt\":\"2026-12-20T10:00:00.000Z\"," +
            "\"origin\":{\"terminalId\":\"" + terminal + "\",\"deviceTime\":\"2026-12-20T10:00:00.000Z\"}}");
        Check(HubCrypto.EntryMessage(send) == "bbbbbbbb-2222-4222-8222-000000000009|cccccccc-3333-4333-8333-333333333333|COMMAND|dddddddd-4444-4444-8444-444444444444|" +
            "c3d011962fb7be58386accd16b78adf8696f83cfd22fa767fc1ce63a45c63689", "SEND signed text");
        Check(HubCrypto.OriginSig(key2, send) == "CW8B-3aAb6Xwuu0QP7trtIdlSbyjnoOsptyAEjHWyOE", "SEND signature");

        // --- numbers as JSON.stringify writes them (Node output); "R" is not used (wrong on some .NET Framework values)
        var numbers = "[0,-0,1,-1,2.5,-2.5,0.1,0.30000000000000004,1e21,1e-7,123456789.123,9007199254740993,1.7976931348623157e308,5e-324,12.34,100,1e20,1.23e-18,0.000001,4.35,1234.5678,-0.001]";
        Check(HubCrypto.Canonical(Json.Parse(numbers)) ==
            "[0,0,1,-1,2.5,-2.5,0.1,0.30000000000000004,1e+21,1e-7,123456789.123,9007199254740992,1.7976931348623157e+308,5e-324,12.34,100,100000000000000000000,1.23e-18,0.000001,4.35,1234.5678,-0.001]",
            "numbers: " + HubCrypto.Canonical(Json.Parse(numbers)));
        Check(Json.Number(42.0) == "42" && Json.Number(-7.0) == "-7" && Json.Number(1e15) == "1000000000000000" && Json.Number(123456789012.0) == "123456789012", "integers");
        Check(Json.Number(0.1 + 0.7) == "0.7999999999999999" && Json.Number(1.005) == "1.005" && Json.Number(19.99) == "19.99" && Json.Number(-1234.56) == "-1234.56", "decimals");
        Check(Json.Number(9007199254740991.0) == "9007199254740991" && Json.Number(1e300) == "1e+300" && Json.Number(2e-7) == "2e-7" && Json.Number(-5e-324) == "-5e-324" &&
            Json.Number(123456789012345680000.0) == "123456789012345680000", "large and small numbers");
        Check(Json.Number(double.NaN) == "null" && Json.Number(double.PositiveInfinity) == "null", "NaN written as null");
        var thrown = false;
        try { HubCrypto.Canonical(new Dictionary<string, object> { { "a", double.NaN } }); } catch (FormatException) { thrown = true; }
        Check(thrown, "NaN in a signed body refused, as the cloud does");
        var random = new Random(20261220);
        var bytes = new byte[8];
        var exact = true;
        for (var i = 0; i < 20000 && exact; i++) {
            random.NextBytes(bytes);
            var value = BitConverter.ToDouble(bytes, 0);
            if (double.IsNaN(value) || double.IsInfinity(value)) continue;
            var text = Json.Number(value);
            exact = double.Parse(text, System.Globalization.CultureInfo.InvariantCulture) == value && text.Length <= 25;
        }
        Check(exact, "20000 random doubles read back exactly");

        // --- strings, keys and nesting (Node output)
        var nested = "{\"z\":{\"b\":[1,{\"y\":\"İşçi \\\"ğüşöç\\\" \\\\ \\n\\t\\u0001\\u001f/\\u2028 😀\",\"x\":null}],\"a\":true},\"A\":[],\"é\":{},\"b\":false}";
        Check(HubCrypto.Canonical(Json.Parse(nested)) ==
            "{\"A\":[],\"b\":false,\"z\":{\"a\":true,\"b\":[1,{\"x\":null,\"y\":\"İşçi \\\"ğüşöç\\\" \\\\ \\n\\t\\u0001\\u001f/\u2028 😀\"}]},\"é\":{}}", "nested objects, arrays, Turkish and escaped text");
        Check(HubCrypto.Canonical(O("{\"b\":[2,1,{\"z\":null}],\"a\":\"ş\\\"\"}")) == "{\"a\":\"ş\\\"\",\"b\":[2,1,{\"z\":null}]}", "cloud canonical example");
        Check(HubCrypto.Canonical(new List<object> { "\ud800x", "\udc00" }) == "[\"\\ud800x\",\"\\udc00\"]", "lone surrogates escaped as JSON.stringify does");
        return count;
    }
}

// The window's hub channel without the window: an in-memory page storage stands in for
// WebView2's localStorage and applies the same operations as HubShell.PageFunction.
static class ShellTests
{
    private static int count;
    internal static readonly byte[] Secret = Enumerable.Range(101, 32).Select(i => (byte)i).ToArray();
    private static readonly CancellationToken None = CancellationToken.None;

    static void Check(bool condition, string what)
    {
        if (!condition) throw new Exception("Shell check failed: " + what);
        count++;
    }

    static void Until(Func<bool> done, string what)
    {
        for (var i = 0; i < 1500 && !done(); i++) Thread.Sleep(10);
        Check(done(), what);
    }

    static T Wait<T>(Task<T> task)
    {
        if (!task.Wait(30000)) throw new Exception("Shell check timed out");
        return task.Result;
    }

    /// <summary>localStorage of one page, with the semantics of HubShell.PageFunction.</summary>
    internal sealed class MemoryPage : IShellPage
    {
        public readonly Dictionary<string, string> Store = new Dictionary<string, string>();
        public volatile bool Gone;
        public int Events;
        public int Turns;
        public Action Script;

        public static double Now() { return HubCrypto.UnixMs(); }

        public string Get(string key) { lock (Store) { string v; return Store.TryGetValue(key, out v) ? v : null; } }
        public void Set(string key, string value) { lock (Store) Store[key] = value; }
        public void Remove(string key) { lock (Store) Store.Remove(key); }
        public bool Holds(string text) { lock (Store) return Store.Values.Any(v => v.Contains(text)); }

        object Read(string key) { string v; if (!Store.TryGetValue(key, out v)) return null; try { return Json.Parse(v); } catch (Exception) { return null; } }

        public Task<string> Turn(string ops, bool hub, bool client)
        {
            if (Gone) return Task.FromResult<string>(null);
            lock (Store) {
                Turns++;
                foreach (var op in Json.Array(Json.Parse(ops))) {
                    var x = Json.Array(op);
                    var name = (string)x[0];
                    var key = x.Count > 1 ? x[1] as string : null;
                    if (name == "set") Store[key] = (string)x[2];
                    else if (name == "del") Store.Remove(key);
                    else if (name == "stamp") { var v = Json.Object(x[2]); v["at"] = Now(); Store[key] = Json.Write(v); }
                    else if (name == "push") {
                        var list = Json.Array(Read(key)) ?? new List<object>();
                        list.Add(x[2]);
                        var limit = (int)(double)x[3];
                        if (list.Count > limit) list = list.Skip(list.Count - limit).ToList();
                        Store[key] = Json.Write(list);
                    } else if (name == "put") {
                        var map = Json.Object(Read(key)) ?? new Dictionary<string, object>();
                        var v = Json.Object(x[3]);
                        v["at"] = Now();
                        map[(string)x[2]] = v;
                        Store[key] = Json.Write(map);
                    } else if (name == "drop") {
                        var map = Json.Object(Read(key));
                        if (map != null && Json.Array(x[2]).Count(id => map.Remove((string)id)) > 0) Store[key] = Json.Write(map);
                    } else if (name == "event") Events++;
                    else throw new Exception("unknown op " + name);
                }
                var read = new Dictionary<string, object> { { "now", Now() } };
                read["config"] = Take(HubShell.ConfigKey);
                if (hub) { read["out"] = Get(HubShell.OutKey); read["state"] = Get(HubShell.StateKey); }
                if (client) read["q"] = Take(HubShell.QueueKey);
                return Task.FromResult(Json.Write(read));
            }
        }

        string Take(string key) { string v; if (!Store.TryGetValue(key, out v)) return null; Store.Remove(key); return v; }
    }

    /// <summary>Stand-in for the sale page in the hub role (server.ts via channel.ts).</summary>
    internal sealed class HubPageSim
    {
        public readonly MemoryPage Page;
        public readonly List<Dictionary<string, object>> Entries = new List<Dictionary<string, object>>();
        public readonly List<Dictionary<string, object>> Items = new List<Dictionary<string, object>>();
        private readonly HashSet<string> applied = new HashSet<string>();
        public volatile bool Silent;
        public string Boot = "b1";
        public long Version = 1;

        public HubPageSim(MemoryPage page) { Page = page; page.Script = Step; }

        public void WriteState()
        {
            Page.Set(HubShell.StateKey, "{\"v\":1,\"boot\":\"" + Boot + "\",\"version\":" + Version + ",\"base\":1,\"hub\":{\"terminalId\":\"hub-1\",\"cloud\":\"offline\",\"pending\":" +
                Entries.Count + ",\"conflicts\":0},\"tickets\":[" + string.Join(",", Entries.Select((e, i) =>
                    "{\"id\":\"t-" + Json.Text(e, "opId") + "\",\"tableId\":null,\"label\":\"Ç-" + (i + 1) + "\",\"ver\":" + (i + 2) + "}")) + "],\"removed\":[]}");
        }

        void Step()
        {
            if (Silent) return;
            var raw = Page.Get(HubShell.InboxKey);
            if (raw == null) return;
            Page.Remove(HubShell.InboxKey);
            foreach (var item in Json.Array(Json.Parse(raw))) {
                var o = Json.Object(item);
                lock (Items) Items.Add(o);
                var path = Json.Text(o, "path");
                var body = Json.Object(Json.Get(o, "body"));
                string answer;
                if (path == "/v1/komut") {
                    var entry = Json.Object(Json.Get(body, "entry"));
                    bool first;
                    lock (Entries) { first = applied.Add(Json.Text(entry, "opId")); if (first) Entries.Add(entry); }
                    if (first) { Version++; WriteState(); }
                    answer = "{\"v\":1,\"app\":\"t\",\"opId\":\"" + Json.Text(entry, "opId") + "\",\"result\":\"" + (first ? "accepted" : "duplicate") +
                        "\",\"boot\":\"" + Boot + "\",\"stateVersion\":" + Version + "}";
                } else if (path == "/v1/merhaba") {
                    answer = "{\"v\":1,\"app\":\"t\",\"terminalId\":\"hub-1\",\"name\":\"Ana kasa\",\"now\":0,\"minV\":1,\"maxV\":1,\"boot\":\"" + Boot + "\",\"stateVersion\":" + Version + "}";
                } else {
                    answer = "{\"v\":1,\"app\":\"t\",\"ok\":true,\"ticketId\":\"t1\",\"lease\":null}";
                }
                var outMap = Json.Object(Page.Get(HubShell.OutKey) == null ? null : Json.Parse(Page.Get(HubShell.OutKey))) ?? new Dictionary<string, object>();
                outMap[Json.Text(o, "requestId")] = Json.Parse("{\"status\":200,\"body\":" + answer + ",\"at\":" + MemoryPage.Now() + "}");
                Page.Set(HubShell.OutKey, Json.Write(outMap));
            }
        }
    }

    /// <summary>Runs turns as the window's one-second timer does (faster here), plus the page's own script.</summary>
    sealed class Driver : IDisposable
    {
        private readonly CancellationTokenSource stop = new CancellationTokenSource();
        private readonly Task loop;
        public Driver(HubShell shell, MemoryPage page)
        {
            loop = Task.Run(async () => {
                while (!stop.IsCancellationRequested) {
                    await shell.Turn(page);
                    var script = page.Script;
                    if (script != null && !page.Gone) script();
                    try { await Task.Delay(10, stop.Token); } catch (OperationCanceledException) { }
                }
            });
        }
        public void Dispose() { stop.Cancel(); try { loop.Wait(5000); } catch (AggregateException) { } }
    }

    internal static HubShell Shell(List<string> log)
    {
        return new HubShell(line => { lock (log) log.Add(line); }) {
            HubPort = 0, ListenAddress = IPAddress.Loopback, DiscoveryPort = -1, App = "test",
            AddressAllowed = a => a == "127.0.0.1" || Policy.HubAddress(a), RetryStartMs = 50, ClientRetryMaxMs = 200,
            ServerPageTimeoutMs = 3000, ServerLongPollMs = 2000,
        };
    }

    /// <summary>A made-up operation key per till (in the cloud it is not derived from the branch secret).</summary>
    internal static byte[] OpKey(string self) { return HubCrypto.Hmac(Enumerable.Range(160, 32).Select(i => (byte)i).ToArray(), "shell-op:" + self); }

    internal static string HubConfig(long epoch, byte[] secret, string branch = "sube-1", long? prevEpoch = null, byte[] prevSecret = null)
    {
        return "{\"v\":1,\"terminalId\":\"hub-1\",\"branchId\":\"" + branch + "\",\"hub\":{\"role\":\"hub\",\"terminalId\":\"hub-1\",\"name\":\"Ana kasa\",\"epoch\":" + epoch +
            ",\"addresses\":[],\"port\":47820,\"secret\":\"" + HubCrypto.Base64Url(secret) + "\",\"opKey\":\"" + HubCrypto.Base64Url(OpKey("hub-1")) + "\"" +
            (prevEpoch != null ? ",\"prev\":{\"epoch\":" + prevEpoch.Value + ",\"secret\":\"" + HubCrypto.Base64Url(prevSecret) + "\"}" : "") + "}}";
    }

    static string ClientConfig(string self, long epoch, byte[] secret, int port, long? prevEpoch = null, byte[] prevSecret = null, bool withOpKey = true)
    {
        return "{\"v\":1,\"terminalId\":\"" + self + "\",\"hub\":{\"role\":\"client\",\"terminalId\":\"hub-1\",\"name\":\"Ana kasa\",\"epoch\":" + epoch +
            ",\"addresses\":[\"127.0.0.1\",\"8.8.8.8\"],\"port\":" + port + ",\"deviceKey\":\"" + HubCrypto.Base64Url(HubCrypto.DeviceKey(secret, self)) + "\"" +
            (withOpKey ? ",\"opKey\":\"" + HubCrypto.Base64Url(OpKey(self)) + "\"" : "") +
            (prevEpoch != null ? ",\"prev\":{\"epoch\":" + prevEpoch.Value + ",\"deviceKey\":\"" + HubCrypto.Base64Url(HubCrypto.DeviceKey(prevSecret, self)) + "\"}" : "") + "}}";
    }

    internal static string Uuid(int n) { return "6f1c1d2e-0000-4000-8000-" + n.ToString("000000000000"); }

    internal static Dictionary<string, object> SendEntry(string opId, string device)
    {
        return Json.Object(Json.Parse("{\"opId\":\"" + opId + "\",\"ticketId\":\"" + Uuid(900) + "\",\"kind\":\"COMMAND\"," +
            "\"cmd\":{\"type\":\"SEND\",\"note\":\"Acısız, \\\"çabuk\\\"\",\"lines\":[{\"lineId\":\"tmp-" + Uuid(901) + "\",\"quantity\":1.5}]}," +
            "\"membershipId\":\"" + Uuid(902) + "\",\"staffName\":\"Ayşe\",\"createdAt\":\"2026-12-20T10:00:00.000Z\"," +
            "\"origin\":{\"terminalId\":\"" + device + "\",\"deviceTime\":\"2026-12-20T10:00:00.000Z\"}}"));
    }

    /// <summary>The client page's side of channel.ts localStorageRelay: queue a record, wait for its result.</summary>
    static Dictionary<string, object> Relay(MemoryPage page, string opId, Dictionary<string, object> entry)
    {
        var start = MemoryPage.Now();
        var request = new Dictionary<string, object> { { "v", 1 }, { "app", "t" }, { "requestId", "q-" + opId.Substring(opId.Length - 4) }, { "entry", entry } };
        var queue = Json.Array(page.Get(HubShell.QueueKey) == null ? null : Json.Parse(page.Get(HubShell.QueueKey))) ?? new List<object>();
        queue.Add(new Dictionary<string, object> { { "opId", opId }, { "request", request }, { "timeoutMs", 5000 }, { "at", start } });
        page.Set(HubShell.QueueKey, Json.Write(queue));
        Dictionary<string, object> result = null;
        Until(() => {
            var map = Json.Object(page.Get(HubShell.ResultsKey) == null ? null : Json.Parse(page.Get(HubShell.ResultsKey)));
            result = Json.Object(Json.Get(map, opId));
            return result != null && Json.Number(result, "at") >= start;
        }, "relay result for " + opId);
        return result;
    }

    public static int Run()
    {
        count = 0;
        var log = new List<string>();
        var hubPage = new MemoryPage();
        var sim = new HubPageSim(hubPage);
        var hub = Shell(log);
        var events = new List<string>();
        hub.Changed += () => { lock (events) events.Add(hub.Code ?? "ok"); };
        var hubDriver = new Driver(hub, hubPage);
        try {
            // --- settings are taken from the page's storage at once and kept in memory only
            hub.PageUp(true);
            hubPage.Set(HubShell.ConfigKey, HubConfig(7, Secret));
            Until(() => hub.Role == HubRole.Hub && hub.ListeningPort > 0, "hub role from the page's record");
            Check(hubPage.Get(HubShell.ConfigKey) == null, "settings record removed from the page's storage");
            var secretText = HubCrypto.Base64Url(Secret);
            Check(!hubPage.Holds(secretText) && !hubPage.Holds(HubCrypto.Base64Url(OpKey("hub-1"))), "secret and opKey written nowhere in the page's storage");
            Until(() => hubPage.Get(HubShell.ShellKey) != null && Json.True(Json.Parse(hubPage.Get(HubShell.ShellKey)), "listening"), "till status for the page");
            var shellRecord = Json.Parse(hubPage.Get(HubShell.ShellKey));
            Check(Json.Text(shellRecord, "role") == "hub" && Json.Number(shellRecord, "port") == hub.ListeningPort && Json.Number(shellRecord, "at") != null, "status: role, port, page time");
            var port = hub.ListeningPort;
            var report = hub.Report();
            Check((int)report["port"] == 0 && Json.Get(report, "epoch") is long && (long)Json.Get(report, "epoch") == 7 && Json.Array(report["addresses"]) != null,
                "capabilities.hub report while listening");

            // --- page not ready: no state record yet, then page away
            var raw = new HubClient("127.0.0.1", port, "kasa-2", 7, HubCrypto.DeviceKey(Secret, "kasa-2"), "t") { OpKey = OpKey("kasa-2") };
            var early = Wait(raw.Hello(None));
            Check(early.Verified && early.Status == 503 && early.Code == "HUB_NOT_READY", "503 before the page wrote its state");
            sim.WriteState();
            Until(() => Wait(raw.Hello(None)).Ok, "ready once the page wrote its state");
            hub.PageUp(false);
            Check(Wait(raw.Hello(None)).Code == "HUB_NOT_READY", "503 while the page is away");
            hub.PageUp(true);
            Thread.Sleep(100);
            Check(Wait(raw.Hello(None)).Code == "HUB_NOT_READY", "a reloaded page's old record is not served");
            sim.Boot = "b2";
            sim.WriteState();
            Until(() => Wait(raw.Hello(None)).Ok, "served again after the new page wrote its own state");

            // --- a command reaches the page and its answer comes back
            var events0 = hubPage.Events;
            var entry = SendEntry(Uuid(1), "kasa-2");
            var accepted = Wait(raw.Command("r1", entry, 10000, None));
            Check(accepted.Ok && Json.Text(accepted.Data, "result") == "accepted", "command answered by the page: " + accepted.Code);
            Dictionary<string, object> item;
            lock (sim.Items) item = sim.Items.Last();
            Check(Json.Text(item, "requestId") == "r1" && Json.Text(item, "path") == "/v1/komut" && Json.Text(item, "device") == "kasa-2" && Json.Number(item, "at") != null &&
                Json.Text(Json.Get(Json.Get(Json.Get(item, "body"), "entry"), "origin"), "sig") == HubCrypto.OriginSig(OpKey("kasa-2"), entry),
                "inbox item: request id, path, device, time, the signed body");
            Check(hubPage.Events > events0, "ik-hub event raised in the page");
            Until(() => hubPage.Get(HubShell.OutKey) == "{}", "answer taken from the page's out map");
            var dup = Wait(raw.Command("r1", entry, 10000, None));
            Check(dup.Ok && Json.Text(dup.Data, "result") == "duplicate", "same operation again: duplicate");

            // The page takes the request but answers late: 503 after the wait, then the retry is answered.
            hub.Server.PageTimeoutMs = 300;
            var notReady = hub.Server.Count("HUB_NOT_READY");
            sim.Silent = true;
            var silent = raw.Command("r2", SendEntry(Uuid(2), "kasa-2"), 20000, None);
            Until(() => hub.Server.Count("HUB_NOT_READY") > notReady, "silent page: 503");
            sim.Silent = false;
            var late = Wait(silent);
            var lateResult = Json.Text(late.Data, "result");
            Check(late.Ok && (lateResult == "accepted" || lateResult == "duplicate") && late.Attempts >= 2 && sim.Entries.Count(e => Json.Text(e, "opId") == Uuid(2)) == 1,
                "answered after the page came back, applied once");
            hub.Server.PageTimeoutMs = 3000;

            // requestId comes from the sender: another till using the same one while it waits gets
            // neither the slot nor that request's answer.
            var raw3 = new HubClient("127.0.0.1", port, "kasa-3", 7, HubCrypto.DeviceKey(Secret, "kasa-3"), "t") { OpKey = OpKey("kasa-3") };
            sim.Silent = true;
            var owner = raw.Command("rx", SendEntry(Uuid(3), "kasa-2"), 20000, None);
            Until(() => (hubPage.Get(HubShell.InboxKey) ?? "").Contains(Uuid(3)), "first request waits in the page's inbox");
            var intruder = Wait(raw3.Command("rx", SendEntry(Uuid(4), "kasa-3"), 0, None));
            Check(intruder.Verified && intruder.Status == 503 && !(hubPage.Get(HubShell.InboxKey) ?? "").Contains(Uuid(4)), "same requestId from another till: refused, not queued");
            sim.Silent = false;
            var owned = Wait(owner);
            Check(owned.Ok && Json.Text(owned.Data, "opId") == Uuid(3), "the waiting request gets its own answer");

            // --- two tills in one process: the client signs a SEND and carries it to the hub
            var clientPage = new MemoryPage();
            var client = Shell(log);
            var clientDriver = new Driver(client, clientPage);
            try {
                client.PageUp(true);
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 7, Secret, port));
                Until(() => client.Role == HubRole.Client && client.Linked, "client linked to the hub: " + client.Status);
                Check(clientPage.Get(HubShell.ConfigKey) == null && !clientPage.Holds(HubCrypto.Base64Url(HubCrypto.DeviceKey(Secret, "KASA-3"))) &&
                    !clientPage.Holds(HubCrypto.Base64Url(OpKey("KASA-3"))), "device key and opKey taken and not kept in storage");
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 7, Secret, port, withOpKey: false));
                Until(() => { lock (log) return log.Any(l => l.Contains("işlem anahtarı geçersiz")); }, "client record without opKey refused");
                Check(client.Role == HubRole.Client && client.Linked, "the working settings stay");
                Until(() => clientPage.Get(HubShell.LinkKey) != null && Json.True(Json.Parse(clientPage.Get(HubShell.LinkKey)), "ok"), "link record written");
                var link = Json.Parse(clientPage.Get(HubShell.LinkKey));
                Check(Json.Text(link, "hubTerminalId") == "hub-1" && Json.Number(link, "at") != null, "link: hub and page time");
                Until(() => clientPage.Get(HubShell.RelayStateKey) != null, "broadcast mirrored for the page");
                var first = Json.Parse(clientPage.Get(HubShell.RelayStateKey));
                Check(Json.True(first, "full") && Json.Text(first, "boot") == "b2" && Json.Array(Json.Get(first, "removed")).Count == 0, "mirror written as a full picture");

                var opId = Uuid(10);
                var pageEntry = SendEntry(opId, "someone-else");
                var result = Relay(clientPage, opId, pageEntry);
                Check(Json.Text(result, "kind") == "response" && Json.Text(Json.Get(result, "body"), "result") == "accepted" && Json.Number(result, "latencyMs") != null,
                    "SEND carried end to end: " + Json.Write(result));
                Check(clientPage.Get(HubShell.QueueKey) == null, "relay queue taken");
                Dictionary<string, object> carried;
                lock (sim.Entries) carried = sim.Entries.Last();
                var origin = Json.Object(carried["origin"]);
                Check(Json.Text(carried, "opId") == opId && Json.Text(origin, "terminalId") == "KASA-3" && Json.Number(origin, "epoch") == 7,
                    "origin is the till's own terminal and generation, not the page's word");
                // The hub's queue will replay this to the cloud as { ...cmd, clientOpId, version, offline, clientAt };
                // the cloud's check (OpMessage, matched to hub.spec.ts above) must accept the signature.
                var cloudBody = Json.Object(Json.Parse(Json.Write(carried["cmd"])));
                cloudBody["clientOpId"] = opId;
                cloudBody["version"] = 4.0;
                cloudBody["offline"] = true;
                cloudBody["clientAt"] = "2026-12-20T10:00:00.000Z";
                var cloudMessage = HubCrypto.OpMessage(opId, Json.Text(carried, "ticketId"), "COMMAND", Json.Text(carried, "membershipId"), cloudBody);
                Check(HubCrypto.Same(HubCrypto.FromBase64Url(Json.Text(origin, "sig")), HubCrypto.Hmac(OpKey("KASA-3"), cloudMessage)),
                    "signature (opKey) checks out by the cloud's algorithm");
                Until(() => {
                    var mirror = Json.Parse(clientPage.Get(HubShell.RelayStateKey));
                    return Json.Number(mirror, "version") == sim.Version && Json.Array(Json.Get(mirror, "tickets")).Count == sim.Entries.Count;
                }, "broadcast after the command reached the client page");

                var bad = Relay(clientPage, Uuid(11), Json.Object(Json.Parse("{\"opId\":\"" + Uuid(11) + "\",\"kind\":\"PAY\"}")));
                Check(Json.Text(bad, "kind") == "error" && Json.Text(bad, "code") == "HUB_BAD_REQUEST", "unsignable record answered, not sent");

                // --- the cloud renews the secret: same listener, new key
                var renewed = Enumerable.Range(201, 32).Select(i => (byte)i).ToArray();
                var server = hub.Server;
                hubPage.Set(HubShell.ConfigKey, HubConfig(8, renewed));
                Until(() => hubPage.Get(HubShell.ConfigKey) == null, "renewed record taken");
                Thread.Sleep(50);
                Check(hub.Server == server && hub.ListeningPort == port, "rekeyed without restarting the listener");
                var stale = Wait(raw.Hello(None));
                Check(stale.Status == 401 && !stale.Ok, "old key generation refused after renewal");
                Check(Wait(new HubClient("127.0.0.1", port, "kasa-2", 8, HubCrypto.DeviceKey(renewed, "kasa-2"), "t").Hello(None)).Ok, "new key accepted");
                Until(() => !client.Linked, "client with the old key loses the link");
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 8, renewed, port));
                Until(() => client.Linked, "client follows the new key");
                var again = Relay(clientPage, Uuid(12), SendEntry(Uuid(12), "KASA-3"));
                Check(Json.Text(again, "kind") == "response" && Json.Text(Json.Get(again, "body"), "result") == "accepted", "relay after renewal");

                // --- generations out of step (§23.6): told to the page, never silent
                var gen9 = Enumerable.Range(60, 32).Select(i => (byte)i).ToArray();
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 9, gen9, port));
                Until(() => client.Code == "HUB_EPOCH", "client two generations apart: HUB_EPOCH, not 'unreachable': " + client.Code);
                Until(() => Json.Text(Json.Parse(clientPage.Get(HubShell.ShellKey)), "code") == "HUB_EPOCH", "the page is told HUB_EPOCH");
                Check(Json.Text(Json.Parse(clientPage.Get(HubShell.ShellKey)), "message").Contains("ana kasa 8") && !client.Linked, "status names both generations");
                var unsent = Relay(clientPage, Uuid(14), SendEntry(Uuid(14), "KASA-3"));
                Check(Json.Text(unsent, "kind") == "error" && Json.Text(unsent, "code") == "HUB_EPOCH", "relay answered HUB_EPOCH for the page");
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 9, gen9, port, 8, renewed));
                Until(() => client.Linked && client.Code == null, "renewed client uses its previous key with the hub not yet renewed");
                var ahead = Relay(clientPage, Uuid(15), SendEntry(Uuid(15), "KASA-3"));
                Dictionary<string, object> aheadEntry;
                lock (sim.Entries) aheadEntry = sim.Entries.Last();
                Check(Json.Text(ahead, "kind") == "response" && Json.Text(aheadEntry, "opId") == Uuid(15) && Json.Number(aheadEntry["origin"], "epoch") == 9,
                    "relay from the renewed client, origin.epoch its current generation");
                hubPage.Set(HubShell.ConfigKey, HubConfig(9, gen9, prevEpoch: 8, prevSecret: renewed));
                Until(() => hubPage.Get(HubShell.ConfigKey) == null, "hub's renewal with previous generation taken");
                Thread.Sleep(50);
                Check(hub.Server == server, "renewal with prev: same listener");
                Check(Wait(new HubClient("127.0.0.1", port, "kasa-2", 8, HubCrypto.DeviceKey(renewed, "kasa-2"), "t").Hello(None)).Ok, "hub accepts the previous generation");
                Check(Wait(new HubClient("127.0.0.1", port, "kasa-2", 9, HubCrypto.DeviceKey(gen9, "kasa-2"), "t").Hello(None)).Ok, "and the current one");
                Check(Wait(new HubClient("127.0.0.1", port, "kasa-2", 7, HubCrypto.DeviceKey(Secret, "kasa-2"), "t").Hello(None)).Code == "HUB_EPOCH", "two generations old refused");
                var settled = Relay(clientPage, Uuid(16), SendEntry(Uuid(16), "KASA-3"));
                Check(Json.Text(settled, "kind") == "response", "client keeps working across the hub's renewal");
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 8, renewed, port));
                hubPage.Set(HubShell.ConfigKey, HubConfig(8, renewed));
                Until(() => hubPage.Get(HubShell.ConfigKey) == null && clientPage.Get(HubShell.ConfigKey) == null, "back to generation 8");
                Until(() => client.Linked, "client linked on generation 8");

                // --- role change: this hub becomes a client and back; the port is freed and taken again
                hubPage.Set(HubShell.ConfigKey, ClientConfig("hub-1", 8, renewed, port));
                Until(() => hub.Role == HubRole.Client && hub.ListeningPort == 0, "hub role ended");
                Check(Wait(raw.Hello(None)).Code == "HUB_UNREACHABLE", "listener closed after the role change");
                Until(() => !client.Linked, "client notices");
                var down = Relay(clientPage, Uuid(13), SendEntry(Uuid(13), "KASA-3"));
                Check(Json.Text(down, "kind") == "error" && Json.Number(down, "status") == 0, "no hub: error for the page to retry");
                hubPage.Set(HubShell.ConfigKey, HubConfig(8, renewed));
                Until(() => hub.Role == HubRole.Hub && hub.ListeningPort > 0, "hub role again");
                port = hub.ListeningPort;
                clientPage.Set(HubShell.ConfigKey, ClientConfig("KASA-3", 8, renewed, port));
                sim.Boot = "b3";
                sim.WriteState();
                Until(() => client.Linked, "client back on the new listener");
                hubPage.Set(HubShell.ConfigKey, "{\"v\":1,\"terminalId\":\"hub-1\",\"hub\":null}");
                Until(() => hub.Role == HubRole.None && hub.ListeningPort == 0, "no hub chosen: nothing listens");
                hubPage.Set(HubShell.ConfigKey, "{bozuk");
                Until(() => hubPage.Get(HubShell.ConfigKey) == null, "broken record taken");
                Check(hub.Role == HubRole.None, "broken record ignored");
            } finally {
                clientDriver.Dispose();
                client.Dispose();
            }

            hubPage.Gone = true;
            hubPage.Set(HubShell.ConfigKey, "{\"v\":1,\"terminalId\":\"hub-1\",\"hub\":null}");
            Thread.Sleep(100);
            Check(hubPage.Get(HubShell.ConfigKey) != null, "nothing taken while no page is there");
            hubPage.Gone = false;
            Until(() => hubPage.Get(HubShell.ConfigKey) == null, "taken when the page is back");

            // --- port in use: reported, never fatal, tried again later
            var blocker = new TcpListener(IPAddress.Loopback, 0);
            blocker.Start();
            var taken = ((IPEndPoint)blocker.LocalEndpoint).Port;
            hub.HubPort = taken;
            hubPage.Set(HubShell.ConfigKey, HubConfig(8, Enumerable.Range(201, 32).Select(i => (byte)i).ToArray()));
            Until(() => hub.Code == "HUB_PORT_BUSY", "busy port reported: " + hub.Code);
            Check(hub.ListeningPort == 0 && hub.Role == HubRole.Hub, "not listening, still the hub");
            Until(() => Json.Text(Json.Parse(hubPage.Get(HubShell.ShellKey)), "code") == "HUB_PORT_BUSY", "the page is told");
            var busyRecord = Json.Parse(hubPage.Get(HubShell.ShellKey));
            Check(!Json.True(busyRecord, "listening") && Json.Text(busyRecord, "message").Contains("kapı kullanımda"), "status text: port in use");
            blocker.Stop();
            Until(() => hub.ListeningPort == taken, "listens once the port is free");
            Until(() => hub.Code == null, "status cleared");
        } finally {
            hubDriver.Dispose();
            hub.Dispose();
        }
        lock (log) {
            Check(!log.Any(l => l.Contains(HubCrypto.Base64Url(Secret)) || l.Contains(HubCrypto.Base64Url(HubCrypto.DeviceKey(Secret, "KASA-3"))) ||
                l.Contains(HubCrypto.Base64Url(OpKey("KASA-3"))) || l.Contains(HubCrypto.Base64Url(OpKey("hub-1")))), "no secret or opKey in the log");
        }

        // --- settings record: opKey and prev read, all cleared by Forget
        string problem;
        var prevSecret = Enumerable.Range(90, 32).Select(i => (byte)i).ToArray();
        var parsed = HubSettings.Parse(ClientConfig("KASA-3", 9, Secret, 47820, 8, prevSecret), a => true, out problem);
        Check(parsed != null && parsed.Role == HubRole.Client && HubCrypto.Same(parsed.OpKey, OpKey("KASA-3")) && parsed.PrevEpoch == 8 &&
            HubCrypto.Same(parsed.PrevKey, HubCrypto.DeviceKey(prevSecret, "KASA-3")), "client record: opKey, prev epoch and previous device key");
        var held = new[] { parsed.Key, parsed.OpKey, parsed.PrevKey };
        parsed.Forget();
        Check(held.All(k => k.All(b => b == 0)), "Forget clears the device key, opKey and previous key");
        var hubParsed = HubSettings.Parse(HubConfig(9, Secret, prevEpoch: 8, prevSecret: prevSecret), a => true, out problem);
        Check(hubParsed != null && hubParsed.Role == HubRole.Hub && hubParsed.PrevEpoch == 8 && HubCrypto.Same(hubParsed.PrevKey, prevSecret) && hubParsed.OpKey != null,
            "hub record: previous secret");
        hubParsed.Forget();
        var badPrev = HubSettings.Parse(HubConfig(9, Secret).Replace("\"port\":47820", "\"port\":47820,\"prev\":{\"epoch\":9,\"secret\":\"kisa\"}"), a => true, out problem);
        Check(badPrev != null && badPrev.PrevEpoch == null && badPrev.PrevKey == null, "malformed prev left out");
        badPrev.Forget();
        var nullPrev = HubSettings.Parse(ClientConfig("KASA-3", 9, Secret, 47820).Replace("\"port\":47820", "\"port\":47820,\"prev\":null"), a => true, out problem);
        Check(nullPrev != null && nullPrev.Role == HubRole.Client && nullPrev.PrevEpoch == null && nullPrev.OpKey != null, "prev: null (cloud's form) accepted");
        nullPrev.Forget();
        Check(Policy.HubAddress("192.168.1.20") && Policy.HubAddress("10.0.0.5") && Policy.HubAddress("172.31.2.3") && !Policy.HubAddress("172.32.0.1") &&
            !Policy.HubAddress("8.8.8.8") && !Policy.HubAddress("127.0.0.1") && !Policy.HubAddress("192.168.001.1") && !Policy.HubAddress("192.168.1.256") &&
            !Policy.HubAddress("192.168.1") && !Policy.HubAddress(" 192.168.1.2") && !Policy.HubAddress(null), "carrier addresses: private IPv4 only");
        return count;
    }
}
