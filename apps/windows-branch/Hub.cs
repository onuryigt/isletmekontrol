using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Local hub carrier (docs/pos-cevrimdisi.md §23). The till chosen as the branch
// hub listens on the local network with a small hand-written HTTP/1.1 server,
// checks every request's signature, time and nonce, and hands accepted requests
// to the sale page (IHubPage). Decisions stay in the page; this file only
// carries bytes. HubClient is the other end, used by a second till.
// Two keys, two jobs: the request (transport) signature uses the device key the
// hub can derive from the branch secret; an operation's origin.sig uses the
// device's own operation key (opKey), which the hub never has. The hub therefore
// does not check origin.sig and carries it unchanged; the cloud checks it.
// Secrets and keys are never written to the log.

internal static class HubProtocol
{
    public const int Version = 1;
    public const int MinV = 1;
    public const int MaxV = 1;
    public const int Port = 47820;
    public const int DiscoveryPort = 47821;
    public const int MaxBody = 64 * 1024;
    public const int MaxHead = 8 * 1024;
    public const int MaxConnections = 32;
    /// <summary>Connections one remote address may hold before its request is authenticated.</summary>
    public const int MaxUnverifiedPerAddress = 4;
    /// <summary>
    /// Unauthenticated connections from all addresses together: one machine with many
    /// address aliases cannot take every slot; the rest stays for verified clients.
    /// </summary>
    public const int MaxUnverifiedTotal = 16;
    /// <summary>The whole request head must arrive within this time, however slowly it trickles.</summary>
    public const int HeadTimeoutMs = 3000;
    /// <summary>Requests a client sends at once (long polls not counted); stays under MaxUnverifiedPerAddress.</summary>
    public const int ClientParallel = 3;
    public const int ReadTimeoutMs = 10000;
    public const int PageTimeoutMs = 4000;
    public const int LongPollMs = 20000;
    public const int CommandTimeoutMs = 5000;
    public const long ClockWindowMs = 90000;
    public const long NonceTtlMs = 5 * 60 * 1000;
    public const int MaxNonces = 200000;
}

internal sealed class HubException : Exception
{
    public readonly string Code;
    public HubException(string code, string message) : base(message) { Code = code; }
}

internal static class HubCrypto
{
    public static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    /// <summary>
    /// deviceKey = HMAC-SHA256(hubSecret, "dev:" + lower-case terminalId), exactly as the
    /// cloud derives it (apps/api/src/pos/hub.sign.ts deviceKey).
    /// </summary>
    public static byte[] DeviceKey(byte[] hubSecret, string terminalId)
    {
        return Hmac(hubSecret, "dev:" + terminalId.ToLowerInvariant());
    }

    public static byte[] Hmac(byte[] key, string text)
    {
        using (var mac = new HMACSHA256(key)) return mac.ComputeHash(Utf8.GetBytes(text));
    }

    public static string Sha256Hex(byte[] data)
    {
        using (var sha = SHA256.Create()) return Hex(sha.ComputeHash(data ?? new byte[0]));
    }

    public static string Hex(byte[] bytes)
    {
        var text = new StringBuilder(bytes.Length * 2);
        foreach (var b in bytes) text.Append(b.ToString("x2", CultureInfo.InvariantCulture));
        return text.ToString();
    }

    public static string Base64Url(byte[] bytes)
    {
        return Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
    }

    /// <summary>Strict base64url without padding; null when malformed.</summary>
    public static byte[] FromBase64Url(string text)
    {
        if (string.IsNullOrEmpty(text) || text.Length > 256 || text.Length % 4 == 1) return null;
        foreach (var c in text)
            if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_')) return null;
        var padded = text.Replace('-', '+').Replace('_', '/');
        padded += new string('=', (4 - padded.Length % 4) % 4);
        try { return Convert.FromBase64String(padded); } catch (FormatException) { return null; }
    }

    /// <summary>Constant-time comparison (the length is not secret).</summary>
    public static bool Same(byte[] a, byte[] b)
    {
        if (a == null || b == null || a.Length != b.Length) return false;
        var diff = 0;
        for (var i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
        return diff == 0;
    }

    public static string NewNonce()
    {
        var bytes = new byte[16];
        using (var random = RandomNumberGenerator.Create()) random.GetBytes(bytes);
        return Base64Url(bytes);
    }

    public static bool ValidNonce(string nonce)
    {
        var bytes = FromBase64Url(nonce);
        return bytes != null && bytes.Length == 16 && Base64Url(bytes) == nonce;
    }

    /// <summary>X-IK-Sig of a request: method, target (path and query), time, nonce, SHA-256 of the body.</summary>
    public static string RequestText(string method, string target, long time, string nonce, byte[] body)
    {
        return method + "\n" + target + "\n" + time.ToString(CultureInfo.InvariantCulture) + "\n" + nonce + "\n" + Sha256Hex(body);
    }

    /// <summary>X-IK-Sig of a response: bound to the request's method, target and nonce.</summary>
    public static string ResponseText(int status, string method, string target, long time, string nonce, byte[] body)
    {
        return "res\n" + status.ToString(CultureInfo.InvariantCulture) + "\n" + method + "\n" + target + "\n" +
            time.ToString(CultureInfo.InvariantCulture) + "\n" + nonce + "\n" + Sha256Hex(body);
    }

    /// <summary>Same bytes, same content (two copies of one secret).</summary>
    public static bool SameKey(byte[] a, byte[] b)
    {
        if (a == null || b == null) return a == b;
        return Same(a, b);
    }

    public static string DiscoveryText(string nonce, string address, int port, long epoch, string hubTerminalId)
    {
        return "disc\n" + nonce + "\n" + address + "\n" + port.ToString(CultureInfo.InvariantCulture) + "\n" +
            epoch.ToString(CultureInfo.InvariantCulture) + "\n" + hubTerminalId;
    }

    /// <summary>Top-level body fields left out of the operation signature (hub.sign.ts SIG_ENVELOPE_FIELDS).</summary>
    public static readonly string[] EnvelopeFields = { "clientOpId", "version", "offline", "clientAt", "localPrinted", "tempNumber" };

    /// <summary>Fields of `open` that reach the cloud's replay body (web sync.ts openBody), set ones only.</summary>
    private static readonly string[] OpenFields = { "tableId", "guestCount", "customerName" };

    /// <summary>
    /// Signed text of an operation, as the cloud checks it (hub.sign.ts opMessage):
    /// lower-case opId | ticketId | kind | lower-case membershipId | sha256hex(canonical body
    /// without the envelope fields).
    /// </summary>
    public static string OpMessage(string opId, string ticketId, string kind, string membershipId, Dictionary<string, object> body)
    {
        if (opId == null || ticketId == null || membershipId == null || body == null || (kind != "OPEN" && kind != "COMMAND"))
            throw new FormatException("İşlem alanları eksik.");
        var signed = new Dictionary<string, object>(body);
        foreach (var field in EnvelopeFields) signed.Remove(field);
        var digest = Sha256Hex(Utf8.GetBytes(Canonical(signed)));
        return opId.ToLowerInvariant() + "|" + ticketId.ToLowerInvariant() + "|" + kind + "|" + membershipId.ToLowerInvariant() + "|" + digest;
    }

    /// <summary>
    /// The text the cloud will check for a hub entry (§23.5 command format). The cloud
    /// sees the operation as the hub's queue replays it: a COMMAND's body is `cmd`; an
    /// OPEN's body is `{ id, tableId?, guestCount?, customerName? }` (fields JavaScript
    /// counts as set) and its ticket is `open.id`.
    /// </summary>
    public static string EntryMessage(Dictionary<string, object> entry)
    {
        var kind = Json.Text(entry, "kind");
        Dictionary<string, object> body;
        string ticketId;
        if (kind == "OPEN") {
            var open = Json.Object(Json.Get(entry, "open"));
            if (open == null) throw new FormatException("OPEN için open yok.");
            body = new Dictionary<string, object>();
            object id;
            if (open.TryGetValue("id", out id)) body["id"] = id;
            foreach (var name in OpenFields) {
                var value = Json.Get(open, name);
                if (Set(value)) body[name] = value;
            }
            ticketId = Json.Text(open, "id");
        } else if (kind == "COMMAND") {
            body = Json.Object(Json.Get(entry, "cmd"));
            if (body == null) throw new FormatException("COMMAND için cmd yok.");
            ticketId = Json.Text(entry, "ticketId");
        } else {
            throw new FormatException("İşlem türü OPEN ya da COMMAND olmalı.");
        }
        return OpMessage(Json.Text(entry, "opId"), ticketId, kind, Json.Text(entry, "membershipId"), body);
    }

    /// <summary>JavaScript truthiness of a parsed JSON value.</summary>
    private static bool Set(object value)
    {
        if (value == null) return false;
        if (value is bool) return (bool)value;
        if (value is string) return ((string)value).Length > 0;
        if (value is double) return (double)value != 0 && !double.IsNaN((double)value);
        return true;
    }

    /// <summary>base64url(HMAC-SHA256(opKey, signed text)) (hub.sign.ts signOp).</summary>
    public static string SignOp(byte[] opKey, string message)
    {
        return Base64Url(Hmac(opKey, message));
    }

    /// <summary>origin.sig of a hub entry, made by the sending device with its own opKey (never by the hub).</summary>
    public static string OriginSig(byte[] opKey, Dictionary<string, object> entry)
    {
        return SignOp(opKey, EntryMessage(entry));
    }

    /// <summary>First 8 bytes of SHA-256(branchId), hex: the only branch information discovery broadcasts.</summary>
    public static string BranchTag(string branchId)
    {
        return Sha256Hex(Utf8.GetBytes(branchId)).Substring(0, 16);
    }

    /// <summary>
    /// Canonical JSON: keys sorted by UTF-16 code unit, no whitespace, strings and
    /// numbers written as JavaScript's JSON.stringify writes them.
    /// </summary>
    public static string Canonical(object value)
    {
        var text = new StringBuilder();
        Canon(text, value, 0);
        return text.ToString();
    }

    private static void Canon(StringBuilder text, object value, int depth)
    {
        if (depth > 64) throw new FormatException("JSON çok derin.");
        if (value == null) { text.Append("null"); return; }
        if (value is bool) { text.Append((bool)value ? "true" : "false"); return; }
        if (value is string) { Quote(text, (string)value); return; }
        if (value is double) { text.Append(Finite((double)value)); return; }
        if (value is int) { text.Append(JsNumber((int)value)); return; }
        if (value is long) { text.Append(JsNumber((long)value)); return; }
        var map = value as Dictionary<string, object>;
        if (map != null) {
            var keys = new List<string>(map.Keys);
            keys.Sort(StringComparer.Ordinal);
            text.Append('{');
            for (var i = 0; i < keys.Count; i++) {
                if (i > 0) text.Append(',');
                Quote(text, keys[i]);
                text.Append(':');
                Canon(text, map[keys[i]], depth + 1);
            }
            text.Append('}');
            return;
        }
        var list = value as List<object>;
        if (list != null) {
            text.Append('[');
            for (var i = 0; i < list.Count; i++) {
                if (i > 0) text.Append(',');
                Canon(text, list[i], depth + 1);
            }
            text.Append(']');
            return;
        }
        throw new FormatException("JSON değeri desteklenmiyor.");
    }

    private static void Quote(StringBuilder text, string value)
    {
        text.Append('"');
        for (var i = 0; i < value.Length; i++) {
            var c = value[i];
            if (c == '"') text.Append("\\\"");
            else if (c == '\\') text.Append("\\\\");
            else if (c == '\b') text.Append("\\b");
            else if (c == '\f') text.Append("\\f");
            else if (c == '\n') text.Append("\\n");
            else if (c == '\r') text.Append("\\r");
            else if (c == '\t') text.Append("\\t");
            else if (c < 0x20) text.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
            else if (char.IsHighSurrogate(c) && i + 1 < value.Length && char.IsLowSurrogate(value[i + 1])) { text.Append(c).Append(value[i + 1]); i++; }
            else if (char.IsSurrogate(c)) text.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
            else text.Append(c);
        }
        text.Append('"');
    }

    /// <summary>Number formatted as ECMAScript Number.prototype.toString (Json.Number).</summary>
    public static string JsNumber(double value)
    {
        return Json.Number(value);
    }

    /// <summary>The cloud refuses NaN and infinities in a signed body; so does the hub.</summary>
    private static string Finite(double value)
    {
        if (double.IsNaN(value) || double.IsInfinity(value)) throw new FormatException("Kanonik gövdede sonlu olmayan sayı.");
        return Json.Number(value);
    }

    /// <summary>Terminal and boot identifiers: short, URL-safe.</summary>
    public static bool ValidId(string text, int max)
    {
        if (string.IsNullOrEmpty(text) || text.Length > max) return false;
        foreach (var c in text)
            if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == ':' || c == '~')) return false;
        return true;
    }

    public static long UnixMs()
    {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }
}

internal sealed class HubWireException : Exception
{
    public readonly int Status;
    public readonly string Code;
    public HubWireException(int status, string code, string message) : base(message) { Status = status; Code = code; }
}

internal sealed class HttpHead
{
    public string Start;
    public readonly Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    public byte[] Extra;

    public string Header(string name)
    {
        string value;
        return Headers.TryGetValue(name, out value) ? value : null;
    }
}

/// <summary>Bounded HTTP/1.1 framing shared by the hub and its client. Content-Length only, no chunks.</summary>
internal static class HubWire
{
    /// <summary>Reads through the blank line. Null if the peer closed before sending a byte.</summary>
    public static async Task<HttpHead> ReadHead(Stream stream, int max)
    {
        var buffer = new byte[max];
        var filled = 0;
        while (true) {
            if (filled == buffer.Length) throw new HubWireException(431, "HUB_BAD_REQUEST", "Başlık çok büyük.");
            var read = await stream.ReadAsync(buffer, filled, buffer.Length - filled).ConfigureAwait(false);
            if (read <= 0) {
                if (filled == 0) return null;
                throw new HubWireException(400, "HUB_BAD_REQUEST", "İstek yarım kaldı.");
            }
            var from = Math.Max(0, filled - 3);
            filled += read;
            var end = Find(buffer, from, filled);
            if (end < 0) continue;
            var head = Parse(buffer, end);
            var extra = new byte[filled - end - 4];
            Buffer.BlockCopy(buffer, end + 4, extra, 0, extra.Length);
            head.Extra = extra;
            return head;
        }
    }

    private static int Find(byte[] bytes, int from, int to)
    {
        for (var i = from; i + 3 < to; i++)
            if (bytes[i] == 13 && bytes[i + 1] == 10 && bytes[i + 2] == 13 && bytes[i + 3] == 10) return i;
        return -1;
    }

    private static HttpHead Parse(byte[] bytes, int length)
    {
        var text = new StringBuilder(length);
        for (var i = 0; i < length; i++) {
            var b = bytes[i];
            if (b == 13) { if (i + 1 >= length || bytes[i + 1] != 10) throw Bad("Satır sonu bozuk."); }
            else if (b == 10) { if (i == 0 || bytes[i - 1] != 13) throw Bad("Satır sonu bozuk."); }
            else if ((b < 0x20 && b != 9) || b > 0x7e) throw Bad("Başlıkta geçersiz karakter.");
            text.Append((char)b);
        }
        var lines = text.ToString().Split(new[] { "\r\n" }, StringSplitOptions.None);
        var head = new HttpHead { Start = lines[0] };
        if (head.Start.Length == 0) throw Bad("İstek satırı yok.");
        for (var i = 1; i < lines.Length; i++) {
            var line = lines[i];
            var colon = line.IndexOf(':');
            if (colon <= 0) throw Bad("Başlık satırı bozuk.");
            var name = line.Substring(0, colon);
            foreach (var c in name)
                if (!((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || "!#$%&'*+-.^_`|~".IndexOf(c) >= 0))
                    throw Bad("Başlık adı bozuk.");
            if (head.Headers.ContainsKey(name)) throw Bad("Başlık iki kez var: " + name);
            head.Headers[name] = line.Substring(colon + 1).Trim(' ', '\t');
        }
        return head;
    }

    /// <summary>Declared body length; chunked bodies are refused.</summary>
    public static int ContentLength(HttpHead head, int max, bool required)
    {
        if (head.Header("Transfer-Encoding") != null) throw Bad("Parçalı gövde desteklenmez.");
        var text = head.Header("Content-Length");
        if (text == null) {
            if (required) throw Bad("Content-Length yok.");
            return 0;
        }
        if (text.Length == 0 || text.Length > 9) throw Bad("Content-Length bozuk.");
        foreach (var c in text) if (c < '0' || c > '9') throw Bad("Content-Length bozuk.");
        var length = int.Parse(text, NumberStyles.None, CultureInfo.InvariantCulture);
        if (length > max) throw new HubWireException(413, "HUB_TOO_LARGE", "Gövde çok büyük.");
        return length;
    }

    public static async Task<byte[]> ReadBody(Stream stream, HttpHead head, int length)
    {
        if (head.Extra.Length > length) throw Bad("Gövdeden sonra fazladan veri var.");
        var body = new byte[length];
        Buffer.BlockCopy(head.Extra, 0, body, 0, head.Extra.Length);
        var have = head.Extra.Length;
        while (have < length) {
            var read = await stream.ReadAsync(body, have, length - have).ConfigureAwait(false);
            if (read <= 0) throw Bad("Gövde yarım kaldı.");
            have += read;
        }
        return body;
    }

    public static string Reason(int status)
    {
        switch (status) {
            case 200: return "OK";
            case 400: return "Bad Request";
            case 401: return "Unauthorized";
            case 404: return "Not Found";
            case 405: return "Method Not Allowed";
            case 413: return "Payload Too Large";
            case 426: return "Upgrade Required";
            case 431: return "Request Header Fields Too Large";
            case 503: return "Service Unavailable";
            default: return "Status";
        }
    }

    private static HubWireException Bad(string message)
    {
        return new HubWireException(400, "HUB_BAD_REQUEST", message);
    }
}

/// <summary>A verified request handed to the sale page (`ik.pos.hub.in` item).</summary>
internal sealed class HubCall
{
    /// <summary>`/v1/komut`, `/v1/kilit` or `/v1/merhaba`.</summary>
    public string Path;
    /// <summary>Key of the answer (`ik.pos.hub.out[requestId]`): the body's requestId for commands, otherwise made here.</summary>
    public string RequestId;
    /// <summary>`entry.opId` of a command, otherwise null.</summary>
    public string OpId;
    /// <summary>Sending terminal, already authenticated.</summary>
    public string Device;
    /// <summary>The request body exactly as signed (a JSON object).</summary>
    public string Body;
}

/// <summary>The page's answer (`ik.pos.hub.out[requestId]` = { status, body }).</summary>
internal sealed class HubPageReply
{
    public readonly int Status;
    /// <summary>JSON object text.</summary>
    public readonly string Body;
    public HubPageReply(int status, string body) { Status = status; Body = body; }
}

/// <summary>The sale page as the hub sees it. Implemented over localStorage by the window (Kasa.cs).</summary>
internal interface IHubPage
{
    /// <summary>False while the sale page is closed, reloading or not in the hub role: requests get 503 HUB_NOT_READY.</summary>
    bool Ready { get; }

    /// <summary>
    /// Hand a verified request to the page and complete with its answer. Called on a
    /// pool thread. The hub stops waiting after PageTimeoutMs (503 HUB_NOT_READY) and
    /// then cancels <paramref name="cancel"/>; the client retries with the same opId.
    /// </summary>
    Task<HubPageReply> Deliver(HubCall call, CancellationToken cancel);
}

/// <summary>Broadcast state the page writes to `ik.pos.hub.state` (server.ts HubStateRecord).</summary>
internal sealed class HubStateRecord
{
    public string Boot;
    public long Version;
    public long Base;
    public object Hub;
    public readonly List<KeyValuePair<long, Dictionary<string, object>>> Tickets = new List<KeyValuePair<long, Dictionary<string, object>>>();
    public readonly List<KeyValuePair<long, string>> Removed = new List<KeyValuePair<long, string>>();

    public static HubStateRecord Parse(string text)
    {
        object parsed;
        try { parsed = Json.Parse(text); } catch (Exception) { return null; }
        var o = Json.Object(parsed);
        if (o == null || Json.Number(o, "v") != HubProtocol.Version) return null;
        var record = new HubStateRecord { Boot = Json.Text(o, "boot"), Hub = Json.Object(Json.Get(o, "hub")) };
        long version, start;
        if (!HubCrypto.ValidId(record.Boot, 128) || record.Hub == null || !Whole(Json.Number(o, "version"), out version) ||
            !Whole(Json.Number(o, "base"), out start) || start > version) return null;
        record.Version = version;
        record.Base = start;
        var tickets = Json.Array(Json.Get(o, "tickets"));
        var removed = Json.Array(Json.Get(o, "removed"));
        if (tickets == null || removed == null) return null;
        foreach (var item in tickets) {
            var ticket = Json.Object(item);
            long ver;
            if (ticket == null || !Whole(Json.Number(ticket, "ver"), out ver)) return null;
            var copy = new Dictionary<string, object>();
            foreach (var pair in ticket) if (pair.Key != "ver") copy[pair.Key] = pair.Value;
            record.Tickets.Add(new KeyValuePair<long, Dictionary<string, object>>(ver, copy));
        }
        foreach (var item in removed) {
            long ver;
            var id = Json.Text(item, "id");
            if (id == null || !Whole(Json.Number(item, "ver"), out ver)) return null;
            record.Removed.Add(new KeyValuePair<long, string>(ver, id));
        }
        return record;
    }

    private static bool Whole(double? value, out long whole)
    {
        whole = 0;
        if (value == null || value.Value < 0 || value.Value > 9e15 || Math.Floor(value.Value) != value.Value) return false;
        whole = (long)value.Value;
        return true;
    }

    /// <summary>Same rule as server.ts answerState: different boot, no since, outside the window → full picture.</summary>
    public bool Full(long? since, string boot)
    {
        return since == null || boot != Boot || since.Value < Base || since.Value > Version;
    }

    public string Answer(long? since, string boot, string app)
    {
        var full = Full(since, boot);
        var body = new Dictionary<string, object> {
            { "v", HubProtocol.Version }, { "app", app }, { "boot", Boot }, { "version", Version }, { "hub", Hub }, { "full", full },
        };
        if (!full) body["from"] = since.Value;
        var tickets = new List<object>();
        foreach (var pair in Tickets) if (full || pair.Key > since.Value) tickets.Add(pair.Value);
        var gone = new List<object>();
        if (!full) foreach (var pair in Removed) if (pair.Key > since.Value) gone.Add(pair.Value);
        body["tickets"] = tickets;
        body["removed"] = gone;
        return Json.Write(body);
    }
}

internal sealed class HubConfig
{
    public readonly string TerminalId;
    public readonly long Epoch;
    public readonly byte[] Secret;
    /// <summary>The previous generation (`prev: { epoch, secret }` of the settings record), still accepted; null when none.</summary>
    public long? PrevEpoch;
    public byte[] PrevSecret;
    public string App = "kasa";
    /// <summary>Discovery answers only queries carrying this branch's tag; null turns discovery off.</summary>
    public string BranchId = null;
    /// <summary>
    /// Terminals of the branch (`terminals` of `GET /pos/hub`: paired, not revoked).
    /// Null: the cloud has not sent a list yet; any terminal holding a key derived from the
    /// secret is accepted. A list (even empty) is enforced; others get HUB_DEVICE_REVOKED.
    /// </summary>
    public ICollection<string> Terminals = null;

    /// <summary>From `GET /pos/hub` for the hub: { terminalId, epoch, secret }.</summary>
    public HubConfig(string terminalId, long epoch, byte[] secret)
    {
        TerminalId = terminalId;
        Epoch = epoch;
        Secret = secret == null ? null : (byte[])secret.Clone();
    }

    public IPAddress Address = IPAddress.Any;
    public int Port = HubProtocol.Port;
    /// <summary>Negative: no discovery responder.</summary>
    public int DiscoveryPort = HubProtocol.DiscoveryPort;
    public int MaxConnections = HubProtocol.MaxConnections;
    public int MaxUnverifiedPerAddress = HubProtocol.MaxUnverifiedPerAddress;
    public int MaxUnverifiedTotal = HubProtocol.MaxUnverifiedTotal;
    public int MaxBody = HubProtocol.MaxBody;
    public int MaxHead = HubProtocol.MaxHead;
    public long ClockWindowMs = HubProtocol.ClockWindowMs;
    public long NonceTtlMs = HubProtocol.NonceTtlMs;
    public int MaxNonces = HubProtocol.MaxNonces;
    public Func<long> Clock = HubCrypto.UnixMs;
}

/// <summary>The hub's listener: request-response and long polling over TcpListener, plus UDP discovery.</summary>
internal sealed class HubServer : IDisposable
{
    private sealed class Keys
    {
        public readonly long Epoch;
        public readonly byte[] Secret;
        /// <summary>Previous generation, still accepted (PrevSecret null when none).</summary>
        public readonly long PrevEpoch;
        public readonly byte[] PrevSecret;

        public Keys(long epoch, byte[] secret, long? prevEpoch, byte[] prevSecret)
        {
            Epoch = epoch;
            Secret = (byte[])secret.Clone();
            if (prevEpoch != null && prevSecret != null && prevEpoch.Value != epoch) {
                if (prevSecret.Length < 16) throw new ArgumentException("Önceki şube sırrı geçersiz.");
                PrevEpoch = prevEpoch.Value;
                PrevSecret = (byte[])prevSecret.Clone();
            }
        }

        /// <summary>Secret of the given generation, or null when it is neither the current nor the previous one.</summary>
        public byte[] For(long epoch)
        {
            if (epoch == Epoch) return Secret;
            return PrevSecret != null && epoch == PrevEpoch ? PrevSecret : null;
        }

        public void Clear()
        {
            Array.Clear(Secret, 0, Secret.Length);
            if (PrevSecret != null) Array.Clear(PrevSecret, 0, PrevSecret.Length);
        }
    }

    private sealed class Request
    {
        public string Method, Target, Path, Query;
        public HttpHead Head;
        public byte[] Body;
        /// <summary>Called once the request's signature is checked: it no longer counts against its address.</summary>
        public Action Verified;
    }

    private sealed class Reply
    {
        public int Status;
        public string Code;
        public byte[] Body;
        public byte[] Key;
    }

    private readonly HubConfig config;
    private readonly IHubPage page;
    private readonly Action<string> log;
    /// <summary>Allowed terminals (lower case), replaced whole by SetTerminals; null accepts any.</summary>
    private volatile HashSet<string> terminals;
    private readonly object gate = new object();
    private readonly HashSet<TcpClient> clients = new HashSet<TcpClient>();
    private readonly CancellationTokenSource stop = new CancellationTokenSource();
    private readonly Dictionary<string, long> nonces = new Dictionary<string, long>();
    private readonly Queue<KeyValuePair<string, long>> nonceOrder = new Queue<KeyValuePair<string, long>>();
    private readonly Dictionary<string, Task<HubPageReply>> inflight = new Dictionary<string, Task<HubPageReply>>();
    private readonly Dictionary<string, int> counts = new Dictionary<string, int>();
    /// <summary>Connections per remote address whose request is not authenticated yet (under gate).</summary>
    private readonly Dictionary<string, int> unverified = new Dictionary<string, int>(StringComparer.Ordinal);
    private int unverifiedTotal;
    private readonly object stateLock = new object();
    private HubStateRecord state;
    private TaskCompletionSource<bool> changed = Signal();
    private volatile Keys keys;
    private TcpListener listener;
    private UdpClient udp;
    private Task accepting;
    private bool started, disposed;
    private int waiting;

    /// <summary>How long a connection may take to send its request, and to take the answer.</summary>
    public int ReadTimeoutMs = HubProtocol.ReadTimeoutMs;
    /// <summary>How long a connection may take to send its request head (never more than ReadTimeoutMs).</summary>
    public int HeadTimeoutMs = HubProtocol.HeadTimeoutMs;
    public int PageTimeoutMs = HubProtocol.PageTimeoutMs;
    public int LongPollMs = HubProtocol.LongPollMs;

    public HubServer(HubConfig config, IHubPage page, Action<string> log)
    {
        if (config == null || page == null) throw new ArgumentNullException(config == null ? "config" : "page");
        if (!HubCrypto.ValidId(config.TerminalId, 64)) throw new ArgumentException("Ana kasa terminal kimliği geçersiz.");
        if (config.Secret == null || config.Secret.Length < 16) throw new ArgumentException("Şube sırrı geçersiz.");
        this.config = config;
        this.page = page;
        this.log = log ?? (_ => { });
        terminals = TerminalSet(config.Terminals);
        keys = new Keys(config.Epoch, config.Secret, config.PrevEpoch, config.PrevSecret);
        // Keys holds its own copies; the config's copies are wiped so no old secret outlives a Rekey.
        Array.Clear(config.Secret, 0, config.Secret.Length);
        if (config.PrevSecret != null) Array.Clear(config.PrevSecret, 0, config.PrevSecret.Length);
    }

    private static HashSet<string> TerminalSet(IEnumerable<string> ids)
    {
        if (ids == null) return null;
        var set = new HashSet<string>(StringComparer.Ordinal);
        foreach (var id in ids) if (HubCrypto.ValidId(id, 64)) set.Add(id.ToLowerInvariant());
        return set;
    }

    /// <summary>
    /// New terminal list from the cloud (a terminal was revoked or paired). Null keeps the
    /// last known list: an outage must not reopen the hub to revoked devices.
    /// </summary>
    public void SetTerminals(IEnumerable<string> ids)
    {
        var next = TerminalSet(ids);
        if (next != null) terminals = next;
    }

    private bool Allowed(string device)
    {
        var set = terminals;
        return set == null || set.Contains(device.ToLowerInvariant());
    }

    /// <summary>Bound TCP port (useful with port 0).</summary>
    public int Port { get; private set; }
    /// <summary>Bound UDP discovery port, or -1 when discovery is off.</summary>
    public int DiscoveryPort { get; private set; }
    public int Connections { get { lock (gate) return clients.Count; } }
    public int Waiting { get { return Volatile.Read(ref waiting); } }
    public int NonceCount { get { lock (nonces) return nonces.Count; } }

    /// <summary>Responses by error code (and "ok", "refused", "timeout", "coalesced", "auth-*", "discovery-*").</summary>
    public int Count(string what)
    {
        int value;
        lock (counts) return counts.TryGetValue(what, out value) ? value : 0;
    }

    private void Bump(string what)
    {
        lock (counts) { int value; counts.TryGetValue(what, out value); counts[what] = value + 1; }
    }

    /// <summary>Binds and starts serving on pool threads. Throws HubException HUB_PORT_BUSY if the port is taken.</summary>
    public void Start()
    {
        lock (gate) {
            if (disposed) throw new ObjectDisposedException("HubServer");
            if (started) throw new InvalidOperationException("Ana kasa zaten dinliyor.");
            started = true;
        }
        var tcp = new TcpListener(config.Address, config.Port);
        try {
            // IPv6Any listens for IPv4 as well (one port, both families).
            if (config.Address.Equals(IPAddress.IPv6Any)) tcp.Server.DualMode = true;
            tcp.Start(config.MaxConnections);
        } catch (SocketException e) {
            try { tcp.Stop(); } catch (Exception) { }
            if (e.SocketErrorCode == SocketError.AddressAlreadyInUse || e.SocketErrorCode == SocketError.AccessDenied)
                throw new HubException("HUB_PORT_BUSY", "Ana kasa dinleyemiyor: kapı kullanımda (" + config.Port + ").");
            throw new HubException("HUB_LISTEN", "Ana kasa dinleyemiyor: " + e.SocketErrorCode + ".");
        }
        listener = tcp;
        Port = ((IPEndPoint)tcp.LocalEndpoint).Port;
        DiscoveryPort = -1;
        if (config.DiscoveryPort >= 0 && config.BranchId != null) {
            try {
                udp = new UdpClient(new IPEndPoint(config.Address, config.DiscoveryPort));
                DiscoveryPort = ((IPEndPoint)udp.Client.LocalEndPoint).Port;
                var tag = HubCrypto.BranchTag(config.BranchId);
                _ = Task.Run(() => Discovery(udp, tag));
            } catch (SocketException e) {
                log("Ana kasa keşif kapısı açılamadı: " + e.SocketErrorCode + ".");
            }
        }
        accepting = Task.Run(() => Accept(tcp));
        log("Ana kasa dinliyor: kapı " + Port + ".");
    }

    /// <summary>
    /// The cloud renewed the branch secret (new epoch). Requests of the given previous
    /// generation are still accepted; any other epoch is refused from now on.
    /// </summary>
    public void Rekey(long epoch, byte[] secret, long? prevEpoch = null, byte[] prevSecret = null)
    {
        if (secret == null || secret.Length < 16) throw new ArgumentException("Şube sırrı geçersiz.");
        var old = keys;
        keys = new Keys(epoch, secret, prevEpoch, prevSecret);
        // A request that read the old generation just before the swap fails its signature
        // check against the wiped bytes (401, retried by the client); it never passes.
        if (old != null) old.Clear();
    }

    /// <summary>
    /// New `ik.pos.hub.state` record from the page. Wakes long polls when the version
    /// or boot changed. False if the record is malformed (it is then ignored).
    /// </summary>
    public bool Publish(string recordJson)
    {
        var record = HubStateRecord.Parse(recordJson);
        if (record == null) { Bump("state-invalid"); return false; }
        TaskCompletionSource<bool> wake = null;
        lock (stateLock) {
            var old = state;
            state = record;
            if (old == null || old.Version != record.Version || old.Boot != record.Boot) {
                wake = changed;
                changed = Signal();
            }
        }
        if (wake != null) wake.TrySetResult(true);
        return true;
    }

    private static TaskCompletionSource<bool> Signal()
    {
        return new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
    }

    public void Dispose()
    {
        lock (gate) {
            if (disposed) return;
            disposed = true;
        }
        stop.Cancel();
        try { if (listener != null) listener.Stop(); } catch (Exception) { }
        try { if (udp != null) udp.Close(); } catch (Exception) { }
        List<TcpClient> open;
        lock (gate) open = new List<TcpClient>(clients);
        foreach (var client in open) Close(client);
        lock (stateLock) changed.TrySetResult(true);
        try { if (accepting != null) accepting.Wait(2000); } catch (AggregateException) { }
        var current = keys;
        if (current != null) current.Clear();
    }

    private static void Close(TcpClient client)
    {
        try { client.Close(); } catch (Exception) { }
    }

    private async Task Accept(TcpListener tcp)
    {
        while (!stop.IsCancellationRequested) {
            TcpClient client;
            try {
                client = await tcp.AcceptTcpClientAsync().ConfigureAwait(false);
            } catch (ObjectDisposedException) {
                break;
            } catch (InvalidOperationException) {
                break;
            } catch (SocketException) {
                if (stop.IsCancellationRequested) break;
                await Task.Delay(50).ConfigureAwait(false);
                continue;
            }
            var from = RemoteKey(client);
            string refused = null;
            lock (gate) {
                int held;
                unverified.TryGetValue(from, out held);
                if (disposed || clients.Count >= config.MaxConnections) refused = "refused";
                else if (held >= config.MaxUnverifiedPerAddress) refused = "refused-address";
                else if (unverifiedTotal >= config.MaxUnverifiedTotal) refused = "refused-unverified";
                else {
                    clients.Add(client);
                    unverified[from] = held + 1;
                    unverifiedTotal++;
                }
            }
            if (refused != null) {
                // Slow or idle connections from one address cannot take the slots others need.
                Bump(refused);
                Close(client);
                continue;
            }
            _ = Task.Run(() => Serve(client, from));
        }
    }

    /// <summary>Remote address as text; an IPv4 peer on a dual-mode socket counts as its IPv4 address.</summary>
    private static string RemoteKey(TcpClient client)
    {
        try {
            var address = ((IPEndPoint)client.Client.RemoteEndPoint).Address;
            if (address.IsIPv4MappedToIPv6) address = address.MapToIPv4();
            return address.ToString();
        } catch (Exception) {
            return "?";
        }
    }

    /// <summary>Takes one connection off its address's unauthenticated count (under gate).</summary>
    private void Release(string from)
    {
        int held;
        if (!unverified.TryGetValue(from, out held)) return;
        if (held <= 1) unverified.Remove(from); else unverified[from] = held - 1;
        if (unverifiedTotal > 0) unverifiedTotal--;
    }

    private async Task Serve(TcpClient client, string from)
    {
        var counted = true;
        Action verified = () => { lock (gate) { if (counted) { counted = false; Release(from); } } };
        try {
            client.NoDelay = true;
            var stream = client.GetStream();
            Request request = null;
            Reply reply = null;
            var timedOut = false;
            var watch = Stopwatch.StartNew();
            using (var deadline = new CancellationTokenSource()) {
                using (deadline.Token.Register(() => { timedOut = true; Close(client); })) {
                    // The head has a short limit of its own: a head trickled in byte by byte is cut off.
                    deadline.CancelAfter(Math.Min(HeadTimeoutMs, ReadTimeoutMs));
                    try {
                        request = await Read(stream, () => {
                            var left = ReadTimeoutMs - (int)watch.ElapsedMilliseconds;
                            try { deadline.CancelAfter(Math.Max(1, left)); } catch (ObjectDisposedException) { }
                        }).ConfigureAwait(false);
                    } catch (Exception) when (timedOut) {
                        // First: closing the socket may end the read as "request cut short" as well.
                        Bump("timeout");
                        return;
                    } catch (HubWireException e) {
                        reply = Error(e.Status, e.Code, e.Message, null);
                    }
                    if (request == null && reply == null && timedOut) Bump("timeout");
                }
            }
            if (request == null && reply == null) return;
            if (reply == null) {
                request.Verified = verified;
                reply = await Handle(request).ConfigureAwait(false);
            }
            Bump(reply.Code ?? "ok");
            await Answer(client, stream, reply, request).ConfigureAwait(false);
        } catch (Exception e) {
            if (!stop.IsCancellationRequested) log("Ana kasa bağlantısı kapandı: " + e.GetType().Name + ".");
        } finally {
            lock (gate) {
                clients.Remove(client);
                if (counted) { counted = false; Release(from); }
            }
            Close(client);
        }
    }

    private async Task<Request> Read(Stream stream, Action headDone)
    {
        var head = await HubWire.ReadHead(stream, config.MaxHead).ConfigureAwait(false);
        if (head == null) return null;
        headDone();
        var parts = head.Start.Split(' ');
        if (parts.Length != 3 || (parts[2] != "HTTP/1.1" && parts[2] != "HTTP/1.0"))
            throw new HubWireException(400, "HUB_BAD_REQUEST", "İstek satırı bozuk.");
        var request = new Request { Method = parts[0], Target = parts[1], Head = head };
        if (request.Method != "GET" && request.Method != "POST") throw new HubWireException(405, "HUB_BAD_REQUEST", "Yalnız GET ve POST.");
        if (!request.Target.StartsWith("/v1/", StringComparison.Ordinal) || request.Target.Length > 512)
            throw new HubWireException(404, "HUB_NOT_FOUND", "Yol yok.");
        var question = request.Target.IndexOf('?');
        request.Path = question < 0 ? request.Target : request.Target.Substring(0, question);
        request.Query = question < 0 ? null : request.Target.Substring(question + 1);
        var length = HubWire.ContentLength(head, config.MaxBody, request.Method == "POST");
        request.Body = await HubWire.ReadBody(stream, head, length).ConfigureAwait(false);
        return request;
    }

    private async Task Answer(TcpClient client, NetworkStream stream, Reply reply, Request request)
    {
        var time = config.Clock();
        var head = new StringBuilder();
        head.Append("HTTP/1.1 ").Append(reply.Status).Append(' ').Append(HubWire.Reason(reply.Status)).Append("\r\n");
        head.Append("Content-Type: application/json; charset=utf-8\r\n");
        head.Append("Content-Length: ").Append(reply.Body.Length).Append("\r\n");
        head.Append("Cache-Control: no-store\r\nConnection: close\r\n");
        head.Append("X-IK-Time: ").Append(time.ToString(CultureInfo.InvariantCulture)).Append("\r\n");
        var nonce = request == null ? null : request.Head.Header("X-IK-Nonce");
        if (reply.Key != null && nonce != null) {
            var sig = HubCrypto.Hmac(reply.Key, HubCrypto.ResponseText(reply.Status, request.Method, request.Target, time, nonce, reply.Body));
            head.Append("X-IK-Nonce: ").Append(nonce).Append("\r\n");
            head.Append("X-IK-Sig: ").Append(HubCrypto.Base64Url(sig)).Append("\r\n");
        }
        head.Append("\r\n");
        var start = Encoding.ASCII.GetBytes(head.ToString());
        var bytes = new byte[start.Length + reply.Body.Length];
        Buffer.BlockCopy(start, 0, bytes, 0, start.Length);
        Buffer.BlockCopy(reply.Body, 0, bytes, start.Length, reply.Body.Length);
        using (var deadline = new CancellationTokenSource()) {
            using (deadline.Token.Register(() => Close(client))) {
                deadline.CancelAfter(ReadTimeoutMs);
                await stream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
                await stream.FlushAsync().ConfigureAwait(false);
                // The answer carries its length: let the client close first, so the
                // closed connection's waiting state stays on its side, not on the hub's port.
                deadline.CancelAfter(Math.Min(2000, ReadTimeoutMs));
                try {
                    var sink = new byte[512];
                    var drained = 0;
                    while (drained < 65536) {
                        var read = await stream.ReadAsync(sink, 0, sink.Length).ConfigureAwait(false);
                        if (read <= 0) break;
                        drained += read;
                    }
                } catch (Exception) { }
            }
        }
    }

    private Reply Error(int status, string code, string message, byte[] key, Dictionary<string, object> extra = null)
    {
        var body = new Dictionary<string, object> { { "v", HubProtocol.Version }, { "app", config.App }, { "error", code }, { "message", message } };
        if (extra != null) foreach (var pair in extra) body[pair.Key] = pair.Value;
        return new Reply { Status = status, Code = code, Body = HubCrypto.Utf8.GetBytes(Json.Write(body)), Key = key };
    }

    private Reply Unauthorized(string why, string message)
    {
        Bump("auth-" + why);
        return Error(401, "HUB_AUTH", message, null);
    }

    private async Task<Reply> Handle(Request request)
    {
        // --- who is asking (§23.6); nothing reaches the page before this passes
        var head = request.Head;
        var device = head.Header("X-IK-Device");
        var epochText = head.Header("X-IK-Epoch");
        var timeText = head.Header("X-IK-Time");
        var nonce = head.Header("X-IK-Nonce");
        var sigText = head.Header("X-IK-Sig");
        if (device == null || epochText == null || timeText == null || nonce == null || sigText == null)
            return Unauthorized("missing", "İmza başlıkları eksik.");
        if (!HubCrypto.ValidId(device, 64)) return Unauthorized("device", "Bilinmeyen cihaz.");
        var current = keys;
        long epoch, time;
        if (epochText.Length > 15 || !long.TryParse(epochText, NumberStyles.None, CultureInfo.InvariantCulture, out epoch))
            return Unauthorized("epoch", "Anahtar dönemi bozuk.");
        // The current generation and the one before it are accepted (§23.6). Any other is
        // refused with the hub's epoch, unsigned: the hub has no key the asker could check.
        // The number is no secret; a client acts on it only by trying its own previous key.
        var secret = current.For(epoch);
        if (secret == null) {
            Bump("auth-epoch");
            return Error(401, "HUB_EPOCH", "Ana kasa anahtar dönemi farklı.", null, new Dictionary<string, object> { { "epoch", current.Epoch } });
        }
        if (!Allowed(device)) {
            // Revoked (or never paired) device: its old transport key must not write on the LAN.
            Bump("auth-revoked");
            return Error(401, "HUB_DEVICE_REVOKED", "Bu cihazın şubedeki erişimi kaldırılmış.", null, null);
        }
        if (timeText.Length > 15 || !long.TryParse(timeText, NumberStyles.None, CultureInfo.InvariantCulture, out time) || !HubCrypto.ValidNonce(nonce))
            return Unauthorized("sig", "İmza bozuk.");
        var key = HubCrypto.DeviceKey(secret, device);
        var expected = HubCrypto.Hmac(key, HubCrypto.RequestText(request.Method, request.Target, time, nonce, request.Body));
        if (!HubCrypto.Same(HubCrypto.FromBase64Url(sigText), expected)) return Unauthorized("sig", "İmza tutmuyor.");
        if (request.Verified != null) request.Verified();

        // From here every answer is signed with the device's key of the generation it used.
        var now = config.Clock();
        if (Math.Abs(now - time) > config.ClockWindowMs)
            return Error(401, "HUB_CLOCK", "Saat farkı çok büyük.", key, new Dictionary<string, object> { { "now", now } });
        var remembered = Remember(device + " " + nonce, now);
        if (remembered == 1) return Error(401, "HUB_REPLAY", "Bu istek daha önce geldi.", key);
        if (remembered == 2) return Error(503, "HUB_NOT_READY", "Ana kasa meşgul.", key);

        if (request.Path == "/v1/durum") {
            if (request.Method != "GET") return Error(405, "HUB_BAD_REQUEST", "Yalnız GET.", key);
            return await State(request.Query, key).ConfigureAwait(false);
        }
        if (request.Path != "/v1/komut" && request.Path != "/v1/kilit" && request.Path != "/v1/merhaba")
            return Error(404, "HUB_NOT_FOUND", "Yol yok.", key);
        if (request.Method != "POST") return Error(405, "HUB_BAD_REQUEST", "Yalnız POST.", key);
        if (request.Query != null) return Error(400, "HUB_BAD_REQUEST", "Sorgu beklenmiyor.", key);
        return await Post(request, device, key).ConfigureAwait(false);
    }

    /// <summary>0: new, 1: seen (replay), 2: store full.</summary>
    private int Remember(string id, long now)
    {
        lock (nonces) {
            while (nonceOrder.Count > 0 && nonceOrder.Peek().Value <= now) {
                var old = nonceOrder.Dequeue();
                long expiry;
                if (nonces.TryGetValue(old.Key, out expiry) && expiry == old.Value) nonces.Remove(old.Key);
            }
            if (nonces.ContainsKey(id)) return 1;
            if (nonces.Count >= config.MaxNonces) return 2;
            var until = now + config.NonceTtlMs;
            nonces[id] = until;
            nonceOrder.Enqueue(new KeyValuePair<string, long>(id, until));
            return 0;
        }
    }

    private async Task<Reply> Post(Request request, string device, byte[] key)
    {
        string text;
        Dictionary<string, object> body;
        try {
            text = HubCrypto.Utf8.GetString(request.Body);
            body = Json.Object(Json.Parse(text));
        } catch (Exception) {
            return Error(400, "HUB_BAD_REQUEST", "Gövde JSON değil.", key);
        }
        if (body == null) return Error(400, "HUB_BAD_REQUEST", "Gövde nesne olmalı.", key);
        var v = Json.Number(body, "v");
        if (v == null || Math.Floor(v.Value) != v.Value) return Error(400, "HUB_BAD_REQUEST", "v: tamsayı bekleniyor.", key);
        if (v.Value < HubProtocol.MinV || v.Value > HubProtocol.MaxV)
            return Error(426, "HUB_VERSION", "Ana kasa ile sürüm uyumsuz.", key,
                new Dictionary<string, object> { { "minV", HubProtocol.MinV }, { "maxV", HubProtocol.MaxV } });

        var call = new HubCall { Path = request.Path, Device = device, Body = text };
        if (request.Path == "/v1/komut") {
            call.RequestId = Json.Text(body, "requestId");
            var entry = Json.Object(Json.Get(body, "entry"));
            call.OpId = Json.Text(entry, "opId");
            var origin = Json.Object(Json.Get(entry, "origin"));
            var ticketId = Json.Text(entry, "ticketId");
            var kind = Json.Text(entry, "kind");
            var membershipId = Json.Text(entry, "membershipId");
            if (!HubCrypto.ValidId(call.RequestId, 128) || !HubCrypto.ValidId(call.OpId, 128) || origin == null ||
                ticketId == null || kind == null || membershipId == null)
                return Error(400, "HUB_BAD_REQUEST", "Komut alanları eksik.", key);
            // A device may only relay its own operations. origin.sig is made with the device's
            // opKey, which the hub does not have: it is not checked here and goes to the page
            // (and from there to the cloud, which checks it) exactly as received.
            if (Json.Text(origin, "terminalId") != device) return Error(401, "HUB_AUTH", "İşlem başka cihaza ait.", key);
        } else {
            var named = Json.Get(body, "terminalId");
            if (named != null && !device.Equals(named)) return Error(401, "HUB_AUTH", "İstek başka cihaza ait.", key);
            call.RequestId = "c" + Guid.NewGuid().ToString("N");
        }

        if (!page.Ready) return Error(503, "HUB_NOT_READY", "Ana kasa ekranı hazır değil.", key);
        Task<HubPageReply> task;
        var slot = call.OpId == null ? null : device + "|" + call.OpId;
        lock (inflight) {
            if (slot != null && inflight.TryGetValue(slot, out task)) {
                Bump("coalesced");
            } else {
                task = Ask(call);
                if (slot != null) inflight[slot] = task;
            }
        }
        var answer = await task.ConfigureAwait(false);
        if (slot != null) {
            // Forget the delivery before answering, so a retry reaches the page again.
            lock (inflight) {
                Task<HubPageReply> current;
                if (inflight.TryGetValue(slot, out current) && current == task) inflight.Remove(slot);
            }
        }
        if (answer == null || answer.Body == null || answer.Status < 200 || answer.Status > 599)
            return Error(503, "HUB_NOT_READY", "Ana kasa ekranı yanıt vermedi.", key);
        try {
            if (Json.Object(Json.Parse(answer.Body)) == null) throw new FormatException();
        } catch (Exception) {
            return Error(503, "HUB_NOT_READY", "Ana kasa ekranı bozuk yanıt verdi.", key);
        }
        return new Reply { Status = answer.Status, Code = answer.Status == 200 ? null : "page-" + answer.Status, Body = HubCrypto.Utf8.GetBytes(answer.Body), Key = key };
    }

    /// <summary>Page answer within PageTimeoutMs, or null.</summary>
    private async Task<HubPageReply> Ask(HubCall call)
    {
        using (var cancel = CancellationTokenSource.CreateLinkedTokenSource(stop.Token)) {
            Task<HubPageReply> work;
            try {
                work = page.Deliver(call, cancel.Token) ?? Task.FromResult<HubPageReply>(null);
            } catch (Exception) {
                return null;
            }
            var done = await Task.WhenAny(work, Task.Delay(PageTimeoutMs, cancel.Token)).ConfigureAwait(false);
            cancel.Cancel();
            if (done != work || work.Status != TaskStatus.RanToCompletion) {
                _ = work.ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                return null;
            }
            return work.Result;
        }
    }

    /// <summary>GET /v1/durum?since=&amp;boot=: long poll fed from the page's state record.</summary>
    private async Task<Reply> State(string query, byte[] key)
    {
        long? since = null;
        string boot = null;
        if (!string.IsNullOrEmpty(query)) {
            foreach (var part in query.Split('&')) {
                var eq = part.IndexOf('=');
                var name = eq < 0 ? part : part.Substring(0, eq);
                var value = eq < 0 ? "" : part.Substring(eq + 1);
                long number;
                if (name == "since" && since == null && value.Length > 0 && value.Length <= 15 &&
                    long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out number)) since = number;
                else if (name == "boot" && boot == null && HubCrypto.ValidId(value, 128)) boot = value;
                else return Error(400, "HUB_BAD_REQUEST", "Sorgu bozuk.", key);
            }
        }
        if (!page.Ready) return Error(503, "HUB_NOT_READY", "Ana kasa ekranı hazır değil.", key);
        var watch = Stopwatch.StartNew();
        Interlocked.Increment(ref waiting);
        try {
            while (true) {
                HubStateRecord record;
                Task wake;
                lock (stateLock) { record = state; wake = changed.Task; }
                if (record == null || stop.IsCancellationRequested) return Error(503, "HUB_NOT_READY", "Ana kasa durumu hazır değil.", key);
                var left = LongPollMs - watch.ElapsedMilliseconds;
                if (record.Full(since, boot) || since.Value != record.Version || left <= 0)
                    return new Reply { Status = 200, Body = HubCrypto.Utf8.GetBytes(record.Answer(since, boot, config.App)), Key = key };
                await Task.WhenAny(wake, Task.Delay((int)left, stop.Token)).ConfigureAwait(false);
            }
        } finally {
            Interlocked.Decrement(ref waiting);
        }
    }

    private async Task Discovery(UdpClient socket, string tag)
    {
        while (!stop.IsCancellationRequested) {
            UdpReceiveResult got;
            try {
                got = await socket.ReceiveAsync().ConfigureAwait(false);
            } catch (ObjectDisposedException) {
                break;
            } catch (SocketException) {
                // Windows reports an earlier unreachable reply here; keep listening.
                if (stop.IsCancellationRequested) break;
                await Task.Delay(10).ConfigureAwait(false);
                continue;
            }
            byte[] reply;
            try { reply = DiscoveryReply(got.Buffer, got.RemoteEndPoint, tag); } catch (Exception) { reply = null; }
            if (reply == null) { Bump("discovery-ignored"); continue; }
            try {
                await socket.SendAsync(reply, reply.Length, got.RemoteEndPoint).ConfigureAwait(false);
                Bump("discovery-answered");
            } catch (ObjectDisposedException) {
                break;
            } catch (SocketException) {
            }
        }
    }

    /// <summary>{ q: "ik-hub", b: branch tag, n: nonce, d: terminal, e?: its epoch } → signed { addr, port, epoch, terminalId, sig }.</summary>
    private byte[] DiscoveryReply(byte[] packet, IPEndPoint from, string tag)
    {
        if (packet.Length > 512) return null;
        var query = Json.Object(Json.Parse(HubCrypto.Utf8.GetString(packet)));
        if (query == null || Json.Text(query, "q") != "ik-hub" || Json.Text(query, "b") != tag) return null;
        var nonce = Json.Text(query, "n");
        var device = Json.Text(query, "d");
        if (!HubCrypto.ValidNonce(nonce) || !HubCrypto.ValidId(device, 64)) return null;
        if (!Allowed(device)) return null;
        string address;
        using (var probe = new Socket(from.AddressFamily, SocketType.Dgram, ProtocolType.Udp)) {
            // Picks the local address the reply leaves from; sends nothing.
            probe.Connect(from);
            address = ((IPEndPoint)probe.LocalEndPoint).Address.ToString();
        }
        var current = keys;
        // A till still on the previous generation ("e") gets an answer it can check, naming
        // that generation; everyone else gets the current one.
        var asked = Json.Number(query, "e");
        var epoch = current.Epoch;
        var secret = current.Secret;
        if (asked != null && current.PrevSecret != null && asked.Value == current.PrevEpoch) {
            epoch = current.PrevEpoch;
            secret = current.PrevSecret;
        }
        var sig = HubCrypto.Hmac(HubCrypto.DeviceKey(secret, device), HubCrypto.DiscoveryText(nonce, address, Port, epoch, config.TerminalId));
        var body = new Dictionary<string, object> {
            { "v", HubProtocol.Version }, { "terminalId", config.TerminalId }, { "addr", address }, { "port", Port },
            { "epoch", epoch }, { "sig", HubCrypto.Base64Url(sig) },
        };
        return HubCrypto.Utf8.GetBytes(Json.Write(body));
    }
}

/// <summary>Result of one hub exchange. Only Verified answers came from the real hub.</summary>
internal sealed class HubResponse
{
    /// <summary>HTTP status; 0 when nothing was received.</summary>
    public int Status;
    /// <summary>
    /// Error code of a verified answer, or HUB_UNREACHABLE / HUB_TIMEOUT / HUB_UNVERIFIED / HUB_CANCELLED,
    /// or HUB_EPOCH (unverified) when the hub holds neither of this till's key generations.
    /// </summary>
    public string Code;
    /// <summary>With HUB_EPOCH: the generation the hub said it holds (unsigned hint).</summary>
    public long? HubEpoch;
    public string Body;
    public object Data;
    public bool Verified;
    public int Attempts;
    public long LatencyMs;
    public bool Ok { get { return Verified && Status == 200; } }
}

internal sealed class HubFound
{
    public string Address;
    public int Port;
    public long Epoch;
    public string TerminalId;
}

/// <summary>A till talking to the branch hub: signs requests, checks signed answers, retries commands with the same opId.</summary>
internal sealed class HubClient
{
    /// <summary>One key generation: the epoch and this device's key of it.</summary>
    private sealed class Generation
    {
        public readonly long Epoch;
        public readonly byte[] Key;
        public Generation(long epoch, byte[] key) { Epoch = epoch; Key = (byte[])key.Clone(); }
    }

    private readonly string host;
    private readonly int port;
    private readonly string terminalId;
    private readonly Generation main;
    private readonly Generation prev;
    private volatile Generation active;
    private readonly string app;
    private readonly SemaphoreSlim parallel = new SemaphoreSlim(HubProtocol.ClientParallel, HubProtocol.ClientParallel);
    private byte[] opKey;
    private long offset;
    private long hubEpoch = -1;

    public int TimeoutMs = HubProtocol.CommandTimeoutMs;
    public int LongPollMs = HubProtocol.LongPollMs;
    public int RetryBaseMs = 1000;
    public int RetryMaxMs = 15000;
    public int MaxResponse = 8 * 1024 * 1024;
    public Func<long> Clock = HubCrypto.UnixMs;

    /// <param name="epoch">This till's current key generation; <paramref name="deviceKey"/> is its device key.</param>
    /// <param name="prevEpoch">The previous generation (`prev` of the settings record), used only when the hub still holds it.</param>
    public HubClient(string host, int port, string terminalId, long epoch, byte[] deviceKey, string app, long? prevEpoch = null, byte[] prevDeviceKey = null)
    {
        if (string.IsNullOrEmpty(host) || port <= 0 || port > 65535) throw new ArgumentException("Ana kasa adresi geçersiz.");
        if (!HubCrypto.ValidId(terminalId, 64)) throw new ArgumentException("Terminal kimliği geçersiz.");
        if (deviceKey == null || deviceKey.Length < 16) throw new ArgumentException("Cihaz anahtarı geçersiz.");
        this.host = host;
        this.port = port;
        this.terminalId = terminalId;
        main = new Generation(epoch, deviceKey);
        if (prevEpoch != null && prevDeviceKey != null && prevEpoch.Value != epoch) {
            if (prevDeviceKey.Length < 16) throw new ArgumentException("Önceki cihaz anahtarı geçersiz.");
            prev = new Generation(prevEpoch.Value, prevDeviceKey);
        }
        active = main;
        this.app = app ?? "kasa";
    }

    /// <summary>
    /// This device's operation key (origin.sig). Not known to the hub. Memory only;
    /// <see cref="Forget"/> clears it with the device keys.
    /// </summary>
    public byte[] OpKey
    {
        set { opKey = value == null ? null : (byte[])value.Clone(); }
    }

    /// <summary>This till's current generation: origin.epoch of the operations it signs.</summary>
    public long Epoch { get { return main.Epoch; } }
    /// <summary>The generation requests are signed with now (the previous one while the hub has not renewed).</summary>
    public long ActiveEpoch { get { return active.Epoch; } }
    /// <summary>The generation the hub last named in a HUB_EPOCH refusal, or null.</summary>
    public long? HubEpoch { get { var e = Interlocked.Read(ref hubEpoch); return e < 0 ? (long?)null : e; } }

    /// <summary>Hub clock minus this clock, learnt from every verified answer.</summary>
    public long ClockOffsetMs { get { return Interlocked.Read(ref offset); } }

    /// <summary>Clears every key this client holds (role ended, till closing).</summary>
    public void Forget()
    {
        Array.Clear(main.Key, 0, main.Key.Length);
        if (prev != null) Array.Clear(prev.Key, 0, prev.Key.Length);
        var op = opKey;
        if (op != null) Array.Clear(op, 0, op.Length);
    }

    /// <summary>The hub named another generation: use it if it is one of ours. True when the next attempt may pass.</summary>
    private bool Follow(long? epoch)
    {
        if (epoch == null) return false;
        Interlocked.Exchange(ref hubEpoch, epoch.Value);
        var now = active;
        if (epoch.Value == main.Epoch && now != main) { active = main; return true; }
        if (prev != null && epoch.Value == prev.Epoch && now != prev) { active = prev; return true; }
        return false;
    }

    public Task<HubResponse> Hello(CancellationToken stop)
    {
        return Post("/v1/merhaba", new Dictionary<string, object> { { "terminalId", terminalId } }, stop);
    }

    /// <summary>One signed POST (v and app are added). Re-sent once at once if the hub corrected the clock.</summary>
    public Task<HubResponse> Post(string path, Dictionary<string, object> body, CancellationToken stop)
    {
        var all = new Dictionary<string, object> { { "v", HubProtocol.Version }, { "app", app } };
        foreach (var pair in body) if (pair.Key != "v" && pair.Key != "app") all[pair.Key] = pair.Value;
        return Send("POST", path, HubCrypto.Utf8.GetBytes(Json.Write(all)), TimeoutMs, stop);
    }

    /// <summary>
    /// POST /v1/komut. Signs entry.origin with the opKey (origin.epoch = this till's
    /// current generation), then sends the same bytes (same requestId and opId) until
    /// the hub answers or <paramref name="giveUpMs"/> passes; waits 1, 2, 4 … 15 s
    /// (RetryBaseMs, RetryMaxMs) between attempts. A HUB_EPOCH refusal is not retried.
    /// </summary>
    public async Task<HubResponse> Command(string requestId, Dictionary<string, object> entry, int giveUpMs, CancellationToken stop)
    {
        var op = opKey;
        if (op == null || op.Length < 16) throw new InvalidOperationException("İşlem anahtarı yok.");
        var origin = Json.Object(Json.Get(entry, "origin"));
        if (origin == null) {
            origin = new Dictionary<string, object> { { "terminalId", terminalId }, { "deviceTime", DateTime.UtcNow.ToString("o", CultureInfo.InvariantCulture) } };
            entry["origin"] = origin;
        }
        origin["terminalId"] = terminalId;
        origin["epoch"] = main.Epoch;
        origin["sig"] = HubCrypto.OriginSig(op, entry);
        var body = new Dictionary<string, object> { { "v", HubProtocol.Version }, { "app", app }, { "requestId", requestId }, { "entry", entry } };
        var bytes = HubCrypto.Utf8.GetBytes(Json.Write(body));
        var watch = Stopwatch.StartNew();
        var wait = RetryBaseMs;
        for (var attempt = 1; ; attempt++) {
            var reply = await Send("POST", "/v1/komut", bytes, TimeoutMs, stop).ConfigureAwait(false);
            reply.Attempts = attempt;
            var again = (!reply.Verified && reply.Code != "HUB_EPOCH") || reply.Status == 503 || reply.Code == "HUB_CLOCK";
            if (!again || stop.IsCancellationRequested || watch.ElapsedMilliseconds + wait > giveUpMs) return reply;
            try {
                await Task.Delay(wait, stop).ConfigureAwait(false);
            } catch (OperationCanceledException) {
                return reply;
            }
            wait = Math.Min(wait * 2, RetryMaxMs);
        }
    }

    /// <summary>GET /v1/durum: waits up to the hub's long poll for a change.</summary>
    public Task<HubResponse> State(long? since, string boot, CancellationToken stop)
    {
        var query = new List<string>();
        if (since != null) query.Add("since=" + since.Value.ToString(CultureInfo.InvariantCulture));
        if (boot != null) query.Add("boot=" + Uri.EscapeDataString(boot));
        var target = "/v1/durum" + (query.Count == 0 ? "" : "?" + string.Join("&", query));
        return Send("GET", target, new byte[0], LongPollMs + TimeoutMs, stop);
    }

    public async Task<HubResponse> Send(string method, string target, byte[] body, int timeoutMs, CancellationToken stop)
    {
        // Long polls wait on the hub for a long time and are not counted; every other request
        // shares a few slots, so this till never holds more unauthenticated connections than
        // the hub allows one address (HubProtocol.MaxUnverifiedPerAddress).
        var counted = method != "GET";
        if (counted) {
            try {
                await parallel.WaitAsync(stop).ConfigureAwait(false);
            } catch (OperationCanceledException) {
                return new HubResponse { Code = "HUB_CANCELLED" };
            }
        }
        try {
            var reply = await Once(method, target, body, timeoutMs, stop).ConfigureAwait(false);
            if (reply.Code == "HUB_EPOCH" && Follow(reply.HubEpoch)) {
                // The hub holds our other generation (it has not renewed yet, or we have not): sign with that one.
                reply = await Once(method, target, body, timeoutMs, stop).ConfigureAwait(false);
            }
            if (reply.Verified && reply.Code == "HUB_CLOCK") {
                // The answer carried the hub's time; the offset is corrected, try once more.
                reply = await Once(method, target, body, timeoutMs, stop).ConfigureAwait(false);
            }
            return reply;
        } finally {
            if (counted) parallel.Release();
        }
    }

    private async Task<HubResponse> Once(string method, string target, byte[] body, int timeoutMs, CancellationToken stop)
    {
        var nonce = HubCrypto.NewNonce();
        var time = Clock() + ClockOffsetMs;
        var generation = active;
        var key = generation.Key;
        var sig = HubCrypto.Base64Url(HubCrypto.Hmac(key, HubCrypto.RequestText(method, target, time, nonce, body)));
        var head = method + " " + target + " HTTP/1.1\r\nHost: " + host + ":" + port.ToString(CultureInfo.InvariantCulture) +
            "\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: " + body.Length.ToString(CultureInfo.InvariantCulture) +
            "\r\nX-IK-Device: " + terminalId + "\r\nX-IK-Epoch: " + generation.Epoch.ToString(CultureInfo.InvariantCulture) +
            "\r\nX-IK-Time: " + time.ToString(CultureInfo.InvariantCulture) + "\r\nX-IK-Nonce: " + nonce + "\r\nX-IK-Sig: " + sig + "\r\n\r\n";
        var start = Encoding.ASCII.GetBytes(head);
        var bytes = new byte[start.Length + body.Length];
        Buffer.BlockCopy(start, 0, bytes, 0, start.Length);
        Buffer.BlockCopy(body, 0, bytes, start.Length, body.Length);
        var client = new TcpClient();
        var watch = Stopwatch.StartNew();
        var sent = Clock();
        using (var deadline = CancellationTokenSource.CreateLinkedTokenSource(stop)) {
            using (deadline.Token.Register(() => { try { client.Close(); } catch (Exception) { } })) {
                deadline.CancelAfter(timeoutMs);
                try {
                    await client.ConnectAsync(host, port).ConfigureAwait(false);
                    client.NoDelay = true;
                    var stream = client.GetStream();
                    await stream.WriteAsync(bytes, 0, bytes.Length).ConfigureAwait(false);
                    var answer = await HubWire.ReadHead(stream, HubProtocol.MaxHead).ConfigureAwait(false);
                    if (answer == null) return Failed("HUB_UNREACHABLE", watch);
                    var parts = answer.Start.Split(new[] { ' ' }, 3);
                    int status;
                    if (parts.Length < 2 || !parts[0].StartsWith("HTTP/1.", StringComparison.Ordinal) ||
                        !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out status))
                        return Failed("HUB_UNVERIFIED", watch);
                    var length = HubWire.ContentLength(answer, MaxResponse, true);
                    var data = await HubWire.ReadBody(stream, answer, length).ConfigureAwait(false);
                    var received = Clock();
                    var reply = new HubResponse { Status = status, LatencyMs = watch.ElapsedMilliseconds };
                    try { reply.Body = HubCrypto.Utf8.GetString(data); } catch (ArgumentException) { reply.Body = null; }
                    long hubTime;
                    var timeText = answer.Header("X-IK-Time");
                    if (answer.Header("X-IK-Nonce") == nonce && timeText != null && timeText.Length <= 15 &&
                        long.TryParse(timeText, NumberStyles.None, CultureInfo.InvariantCulture, out hubTime)) {
                        var expected = HubCrypto.Hmac(key, HubCrypto.ResponseText(status, method, target, hubTime, nonce, data));
                        if (HubCrypto.Same(HubCrypto.FromBase64Url(answer.Header("X-IK-Sig")), expected)) {
                            reply.Verified = true;
                            Interlocked.Exchange(ref offset, hubTime - (sent + received) / 2);
                        }
                    }
                    if (!reply.Verified) {
                        reply.Code = "HUB_UNVERIFIED";
                        // The only unsigned answer acted on: "not your key generation", naming the hub's.
                        // Trusting it can only make this till try its other key, which the hub must accept.
                        if (status == 401 && reply.Body != null && reply.Body.Length <= 1024) {
                            object refusal = null;
                            try { refusal = Json.Parse(reply.Body); } catch (FormatException) { }
                            var named = Json.Number(refusal, "epoch");
                            if (Json.Text(refusal, "error") == "HUB_EPOCH" && named != null && named.Value >= 0 && named.Value <= 9e15 && Math.Floor(named.Value) == named.Value) {
                                reply.Code = "HUB_EPOCH";
                                reply.HubEpoch = (long)named.Value;
                            }
                        }
                        return reply;
                    }
                    try { reply.Data = reply.Body == null ? null : Json.Parse(reply.Body); } catch (FormatException) { reply.Data = null; }
                    reply.Code = Json.Text(reply.Data, "error");
                    return reply;
                } catch (Exception) when (stop.IsCancellationRequested) {
                    return Failed("HUB_CANCELLED", watch);
                } catch (Exception) when (deadline.IsCancellationRequested) {
                    return Failed("HUB_TIMEOUT", watch);
                } catch (HubWireException) {
                    return Failed("HUB_UNVERIFIED", watch);
                } catch (Exception) {
                    return Failed("HUB_UNREACHABLE", watch);
                } finally {
                    try { client.Close(); } catch (Exception) { }
                }
            }
        }
    }

    private static HubResponse Failed(string code, Stopwatch watch)
    {
        return new HubResponse { Code = code, LatencyMs = watch.ElapsedMilliseconds };
    }

    /// <summary>
    /// UDP discovery (§23.10): asks the given addresses and returns the first answer
    /// signed with this device's key, or null.
    /// </summary>
    public static Task<HubFound> Discover(string branchId, string terminalId, byte[] deviceKey, IList<IPEndPoint> targets, int timeoutMs, CancellationToken stop)
    {
        return Discover(branchId, terminalId, null, deviceKey, null, null, targets, timeoutMs, stop);
    }

    /// <summary>
    /// Discovery with this till's generations: the query names <paramref name="epoch"/>, and an
    /// answer is checked with the key of the generation it names (current or previous).
    /// </summary>
    public static async Task<HubFound> Discover(string branchId, string terminalId, long? epoch, byte[] deviceKey, long? prevEpoch, byte[] prevKey,
        IList<IPEndPoint> targets, int timeoutMs, CancellationToken stop)
    {
        var nonce = HubCrypto.NewNonce();
        var query = new Dictionary<string, object> { { "q", "ik-hub" }, { "b", HubCrypto.BranchTag(branchId) }, { "n", nonce }, { "d", terminalId } };
        if (epoch != null) query["e"] = epoch.Value;
        Func<long, byte[]> keyFor = e => epoch == null || e == epoch.Value ? deviceKey : prevKey != null && prevEpoch != null && e == prevEpoch.Value ? prevKey : null;
        var packet = HubCrypto.Utf8.GetBytes(Json.Write(query));
        using (var socket = new UdpClient(new IPEndPoint(IPAddress.Any, 0))) {
            socket.EnableBroadcast = true;
            foreach (var target in targets) {
                try { await socket.SendAsync(packet, packet.Length, target).ConfigureAwait(false); } catch (SocketException) { }
            }
            var watch = Stopwatch.StartNew();
            while (true) {
                var left = timeoutMs - watch.ElapsedMilliseconds;
                if (left <= 0 || stop.IsCancellationRequested) return null;
                var receive = socket.ReceiveAsync();
                var done = await Task.WhenAny(receive, Task.Delay((int)left, stop)).ConfigureAwait(false);
                if (done != receive) {
                    _ = receive.ContinueWith(t => { _ = t.Exception; }, TaskContinuationOptions.OnlyOnFaulted);
                    return null;
                }
                if (receive.Status != TaskStatus.RanToCompletion) continue;
                var found = Verify(receive.Result, nonce, keyFor);
                if (found != null) return found;
            }
        }
    }

    private static HubFound Verify(UdpReceiveResult got, string nonce, Func<long, byte[]> keyFor)
    {
        try {
            if (got.Buffer.Length > 1024) return null;
            var o = Json.Object(Json.Parse(HubCrypto.Utf8.GetString(got.Buffer)));
            var address = Json.Text(o, "addr");
            var hub = Json.Text(o, "terminalId");
            var portValue = Json.Number(o, "port");
            var epochValue = Json.Number(o, "epoch");
            if (o == null || address == null || hub == null || portValue == null || epochValue == null) return null;
            if (address != got.RemoteEndPoint.Address.ToString()) return null;
            var found = new HubFound { Address = address, Port = (int)portValue.Value, Epoch = (long)epochValue.Value, TerminalId = hub };
            if (found.Port != portValue.Value || found.Port <= 0 || found.Port > 65535 || found.Epoch != epochValue.Value) return null;
            var deviceKey = keyFor(found.Epoch);
            if (deviceKey == null) return null;
            var expected = HubCrypto.Hmac(deviceKey, HubCrypto.DiscoveryText(nonce, address, found.Port, found.Epoch, hub));
            return HubCrypto.Same(HubCrypto.FromBase64Url(Json.Text(o, "sig")), expected) ? found : null;
        } catch (Exception) {
            return null;
        }
    }

    /// <summary>255.255.255.255 and the directed broadcast address of each IPv4 network this PC is on.</summary>
    public static List<IPEndPoint> BroadcastTargets(int port)
    {
        var targets = new List<IPEndPoint> { new IPEndPoint(IPAddress.Broadcast, port) };
        try {
            foreach (var card in NetworkInterface.GetAllNetworkInterfaces()) {
                if (card.OperationalStatus != OperationalStatus.Up || card.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var unicast in card.GetIPProperties().UnicastAddresses) {
                    if (unicast.Address.AddressFamily != AddressFamily.InterNetwork || unicast.IPv4Mask == null) continue;
                    var address = unicast.Address.GetAddressBytes();
                    var mask = unicast.IPv4Mask.GetAddressBytes();
                    if (mask.Length != 4 || (mask[0] | mask[1] | mask[2] | mask[3]) == 0) continue;
                    var broadcast = new byte[4];
                    for (var i = 0; i < 4; i++) broadcast[i] = (byte)(address[i] | (byte)~mask[i]);
                    var target = new IPEndPoint(new IPAddress(broadcast), port);
                    if (!targets.Exists(t => t.Equals(target))) targets.Add(target);
                }
            }
        } catch (Exception) {
        }
        return targets;
    }
}
