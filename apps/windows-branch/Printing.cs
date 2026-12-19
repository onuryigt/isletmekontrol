using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

// Windows side of the in-app bridge: raw bytes to a print queue or to a
// network printer, and the HTTPS link to the panel.

internal sealed class WindowsPorts : IPrinterPorts
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DocInfo
    {
        [MarshalAs(UnmanagedType.LPWStr)] public string Name;
        [MarshalAs(UnmanagedType.LPWStr)] public string Output;
        [MarshalAs(UnmanagedType.LPWStr)] public string Type;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool OpenPrinter(string name, out IntPtr printer, IntPtr defaults);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr printer);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int StartDocPrinter(IntPtr printer, int level, ref DocInfo info);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr printer);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr printer);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr printer);
    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr printer, byte[] bytes, int count, out int written);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool EnumPrinters(int flags, string name, int level, IntPtr buffer, int size, out int needed, out int returned);

    private const int Local = 2, Connections = 4;

    public IList<string> Installed()
    {
        var names = new List<string>();
        int needed, returned;
        EnumPrinters(Local | Connections, null, 4, IntPtr.Zero, 0, out needed, out returned);
        if (needed <= 0) return names;
        var buffer = Marshal.AllocHGlobal(needed);
        try {
            if (!EnumPrinters(Local | Connections, null, 4, buffer, needed, out needed, out returned)) return names;
            // PRINTER_INFO_4: name, server name, attributes.
            var size = IntPtr.Size * 2 + 8;
            if (IntPtr.Size == 4) size = 12;
            for (var i = 0; i < returned; i++) {
                var name = Marshal.PtrToStringUni(Marshal.ReadIntPtr(buffer, i * size));
                if (!string.IsNullOrEmpty(name)) names.Add(name);
            }
        } finally {
            Marshal.FreeHGlobal(buffer);
        }
        names.Sort(StringComparer.CurrentCultureIgnoreCase);
        return names;
    }

    /// <summary>Printers that are not paper: never offered for receipts.</summary>
    public static bool Virtual(string name)
    {
        foreach (var word in new[] { "PDF", "XPS", "OneNote", "Fax", "Faks" })
            if (name.IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0) return true;
        return false;
    }

    public Task Queue(string printer, byte[] bytes, string title, CancellationToken stop)
    {
        return Task.Run(() => {
            IntPtr handle;
            if (!OpenPrinter(printer, out handle, IntPtr.Zero))
                throw new PrintException("NO_PRINTER", "Windows \"" + printer + "\" adlı yazıcıyı açamadı (" + new Win32Exception(Marshal.GetLastWin32Error()).Message + ").");
            var begun = false;
            try {
                // RAW: the driver must not touch the bytes.
                var info = new DocInfo { Name = title, Output = null, Type = "RAW" };
                if (StartDocPrinter(handle, 1, ref info) == 0) throw Failure("Yazdırma işi başlatılamadı", false);
                try {
                    if (!StartPagePrinter(handle)) throw Failure("Sayfa başlatılamadı", false);
                    var sent = 0;
                    while (sent < bytes.Length) {
                        var part = new byte[Math.Min(8192, bytes.Length - sent)];
                        Buffer.BlockCopy(bytes, sent, part, 0, part.Length);
                        int written;
                        if (!WritePrinter(handle, part, part.Length, out written) || written <= 0) throw Failure("Yazıcıya yazılamadı", begun);
                        begun = true;
                        sent += written;
                    }
                    if (!EndPagePrinter(handle)) throw Failure("Sayfa kapatılamadı", true);
                } finally {
                    EndDocPrinter(handle);
                }
            } finally {
                ClosePrinter(handle);
            }
        });
    }

    private static PrintException Failure(string what, bool begun)
    {
        return new PrintException(begun ? "DELIVERY_UNKNOWN" : "OFFLINE", what + " (" + new Win32Exception(Marshal.GetLastWin32Error()).Message + ").");
    }

    public async Task Network(string host, int port, byte[] bytes, CancellationToken stop)
    {
        using (var client = new TcpClient()) {
            var where = host + ":" + port;
            try {
                var connect = client.ConnectAsync(host, port);
                if (await Task.WhenAny(connect, Task.Delay(3000, stop)).ConfigureAwait(false) != connect)
                    throw new PrintException("OFFLINE", "Yazıcı 3 sn içinde yanıt vermedi (" + where + ").");
                await connect.ConfigureAwait(false);
            } catch (SocketException e) {
                throw new PrintException("OFFLINE", "Yazıcıya bağlanılamadı (" + where + "): " + e.SocketErrorCode);
            }
            client.NoDelay = true;
            client.SendTimeout = 10000;
            var stream = client.GetStream();
            Task<int> waiting;
            // Ask for cover and paper first. A printer that stays silent is printed to anyway.
            try {
                var query = new byte[] { 0x10, 0x04, 0x02, 0x10, 0x04, 0x04 };
                await stream.WriteAsync(query, 0, query.Length, stop).ConfigureAwait(false);
                var answer = new byte[2];
                var got = 0;
                waiting = null;
                var until = DateTime.UtcNow.AddMilliseconds(800);
                while (got < 2 && DateTime.UtcNow < until) {
                    var read = stream.ReadAsync(answer, got, 2 - got, stop);
                    var left = until - DateTime.UtcNow;
                    if (await Task.WhenAny(read, Task.Delay(left > TimeSpan.Zero ? left : TimeSpan.Zero, stop)).ConfigureAwait(false) != read) { waiting = read; break; }
                    var n = await read.ConfigureAwait(false);
                    if (n <= 0) break;
                    got += n;
                }
                var fault = EscPos.Status(answer, got);
                if (fault != null) throw fault;
            } catch (IOException e) {
                throw new PrintException("OFFLINE", "Yazıcı bağlantıyı kapattı (" + where + "): " + e.Message);
            }
            try {
                await stream.WriteAsync(bytes, 0, bytes.Length, stop).ConfigureAwait(false);
                await stream.FlushAsync(stop).ConfigureAwait(false);
            } catch (IOException e) {
                throw new PrintException("DELIVERY_UNKNOWN", "Yazıcı bağlantıyı kesti (" + where + "): " + e.Message);
            }
            // Let the printer take the bytes before the socket closes.
            client.Client.Shutdown(SocketShutdown.Send);
            var none = new byte[16];
            try {
                // Only one read may be outstanding on the socket.
                var read = waiting ?? stream.ReadAsync(none, 0, none.Length, stop);
                await Task.WhenAny(read, Task.Delay(400, stop)).ConfigureAwait(false);
            } catch (Exception) { }
        }
    }

    [DllImport("iphlpapi.dll", ExactSpelling = true)]
    private static extern int SendARP(int destination, int source, byte[] mac, ref int length);

    /// <summary>Hardware address of a device on the local network; null when it does not answer.</summary>
    public string Mac(string host)
    {
        try {
            IPAddress ip;
            if (!IPAddress.TryParse(host, out ip) || ip.AddressFamily != AddressFamily.InterNetwork) return null;
            var mac = new byte[6];
            var length = mac.Length;
            if (SendARP(BitConverter.ToInt32(ip.GetAddressBytes(), 0), 0, mac, ref length) != 0 || length != 6 || mac.All(b => b == 0)) return null;
            return BitConverter.ToString(mac);
        } catch (Exception) {
            return null;
        }
    }

    public async Task<bool> Reachable(string host, int port, CancellationToken stop)
    {
        try {
            using (var client = new TcpClient()) {
                var connect = client.ConnectAsync(host, port);
                if (await Task.WhenAny(connect, Task.Delay(1500, stop)).ConfigureAwait(false) != connect) return false;
                await connect.ConfigureAwait(false);
                return client.Connected;
            }
        } catch (Exception) {
            return false;
        }
    }

    /// <summary>The /24 prefixes of this PC's private IPv4 addresses.</summary>
    public IList<string> Networks()
    {
        var prefixes = new List<string>();
        try {
            foreach (var adapter in NetworkInterface.GetAllNetworkInterfaces()) {
                if (adapter.OperationalStatus != OperationalStatus.Up || adapter.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var address in adapter.GetIPProperties().UnicastAddresses) {
                    if (address.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var b = address.Address.GetAddressBytes();
                    var local = b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168);
                    var prefix = b[0] + "." + b[1] + "." + b[2];
                    if (local && !prefixes.Contains(prefix) && prefixes.Count < 3) prefixes.Add(prefix);
                }
            }
        } catch (Exception) { }
        return prefixes;
    }

    public Task<List<string>> Discover(CancellationToken stop)
    {
        return Discover(Networks(), stop);
    }

    /// <summary>Looks for printers answering on port 9100 in the /24 networks this PC is on.</summary>
    public static async Task<List<string>> Discover(IEnumerable<string> prefixes, CancellationToken stop)
    {
        var found = new List<string>();
        var checks = new List<Task>();
        var gate = new SemaphoreSlim(48);
        foreach (var prefix in prefixes) {
            for (var last = 1; last < 255; last++) {
                var address = prefix + "." + last;
                await gate.WaitAsync(stop).ConfigureAwait(false);
                checks.Add(Task.Run(async () => {
                    try {
                        using (var client = new TcpClient()) {
                            var connect = client.ConnectAsync(address, 9100);
                            if (await Task.WhenAny(connect, Task.Delay(600, stop)).ConfigureAwait(false) == connect && client.Connected)
                                lock (found) found.Add(address);
                        }
                    } catch (Exception) {
                    } finally {
                        gate.Release();
                    }
                }));
            }
        }
        await Task.WhenAll(checks).ConfigureAwait(false);
        found.Sort(StringComparer.Ordinal);
        return found;
    }
}

/// <summary>Bridge calls go only to this site's own API with the terminal key.</summary>
internal sealed class PanelLink : IBridgeLink, IDisposable
{
    private readonly HttpClient http;
    private readonly string root;

    public PanelLink(string origin, string token)
    {
        root = origin + "/api/pos/bridge";
        http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false, UseCookies = false }) { Timeout = Timeout.InfiniteTimeSpan };
        http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("IsletmeKontrolKasa/1");
    }

    public async Task<BridgeReply> Send(string method, string path, object body, int timeoutMs, CancellationToken stop)
    {
        using (var limit = CancellationTokenSource.CreateLinkedTokenSource(stop))
        using (var request = new HttpRequestMessage(new HttpMethod(method), root + path)) {
            limit.CancelAfter(timeoutMs);
            if (body != null) request.Content = new StringContent(Json.Write(body), Encoding.UTF8, "application/json");
            try {
                using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseContentRead, limit.Token).ConfigureAwait(false)) {
                    var text = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    object parsed = null;
                    if (text.Length > 0 && text.Length < 4000000) try { parsed = Json.Parse(text); } catch (FormatException) { }
                    return new BridgeReply { Status = (int)response.StatusCode, Body = parsed };
                }
            } catch (OperationCanceledException) {
                if (stop.IsCancellationRequested) throw;
                throw new IOException("Panel zamanında yanıt vermedi.");
            } catch (HttpRequestException e) {
                throw new IOException("Panele ulaşılamadı: " + (e.InnerException ?? e).Message);
            }
        }
    }

    public async Task Stream(Action open, Action<string, string> message, CancellationToken stop)
    {
        using (var idle = CancellationTokenSource.CreateLinkedTokenSource(stop))
        using (var request = new HttpRequestMessage(HttpMethod.Get, root + "/stream")) {
            request.Headers.Accept.ParseAdd("text/event-stream");
            idle.CancelAfter(45000);
            try {
                using (var response = await http.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, idle.Token).ConfigureAwait(false)) {
                    if ((int)response.StatusCode != 200) throw new IOException("Panel canlı akışı açmadı (" + (int)response.StatusCode + ").");
                    open();
                    using (var body = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                    using (idle.Token.Register(() => body.Dispose()))
                    using (var reader = new StreamReader(body, Encoding.UTF8)) {
                        string name = "", line;
                        var data = new StringBuilder();
                        while ((line = await reader.ReadLineAsync().ConfigureAwait(false)) != null) {
                            // The panel pings every 15 s; a silent link is a dead link.
                            idle.CancelAfter(45000);
                            if (line.Length == 0) {
                                if (data.Length > 0) message(name.Length > 0 ? name : "message", data.ToString());
                                name = "";
                                data.Clear();
                            } else if (line.StartsWith("event:", StringComparison.Ordinal)) {
                                name = line.Substring(6).Trim();
                            } else if (line.StartsWith("data:", StringComparison.Ordinal)) {
                                if (data.Length > 0) data.Append('\n');
                                data.Append(line.Length > 5 && line[5] == ' ' ? line.Substring(6) : line.Substring(5));
                                if (data.Length > 4000000) throw new IOException("Akış olayı çok büyük.");
                            }
                        }
                    }
                }
            } catch (OperationCanceledException) {
                if (stop.IsCancellationRequested) throw;
                throw new IOException("Panel akışı sustu.");
            } catch (ObjectDisposedException) {
                if (stop.IsCancellationRequested) throw new OperationCanceledException();
                throw new IOException("Panel akışı sustu.");
            } catch (HttpRequestException e) {
                throw new IOException("Panele ulaşılamadı: " + (e.InnerException ?? e).Message);
            }
        }
    }

    public void Dispose()
    {
        http.Dispose();
    }
}
