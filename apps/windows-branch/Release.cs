using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

// Web releases are served by /satis. This separate channel upgrades only the installed
// per-user shell, never portable or machine-managed binaries. No pairing token is sent.
internal sealed class Release
{
    internal const string Current = "1.1.0.0";
    internal const string Channel = Policy.Live + "/windows/kasa/";
    internal const string DirectoryName = @"Programs\IsletmeKontrol\Kasa";
    private const int Limit = 32 * 1024 * 1024;
    internal readonly Version Number;
    private readonly string digest;
    private readonly int length;
    private Release(Version version, string hash, int size) { Number = version; digest = hash; length = size; }

    // The signature covers the product, platform, canonical four-field version, length and SHA-256.
    internal static Release Verify(string manifest, RSA key)
    {
        if (string.IsNullOrEmpty(manifest) || manifest.Length > 2048) return null;
        var m = Regex.Match(manifest, @"\A(ik-kasa-win-x64-v1\n([0-9]{1,5}(?:\.[0-9]{1,5}){3})\n([1-9][0-9]{0,7})\n([a-f0-9]{64})\n)([A-Za-z0-9+/=]{256,700})\n?\z");
        if (!m.Success) return null;
        Version version;
        int size;
        if (!Version.TryParse(m.Groups[2].Value, out version) || version.ToString() != m.Groups[2].Value ||
            !int.TryParse(m.Groups[3].Value, out size) || size > Limit) return null;
        try {
            if (!key.VerifyData(Encoding.ASCII.GetBytes(m.Groups[1].Value), Convert.FromBase64String(m.Groups[5].Value),
                HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) return null;
        } catch (FormatException) { return null; }
        return new Release(version, m.Groups[4].Value, size);
    }

    internal bool Matches(byte[] body)
    {
        if (body == null || body.Length != length || length < 2 || body[0] != 'M' || body[1] != 'Z') return false;
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(body)).Replace("-", "").ToLowerInvariant() == digest;
    }

    internal static bool Installed(string exe)
    {
        var expected = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            DirectoryName, "app", "KasaSube.exe");
        return string.Equals(Path.GetFullPath(exe), expected, StringComparison.OrdinalIgnoreCase);
    }

    internal bool IsNewer { get { return Number > new Version(Current); } }
    private byte[] payload;
    internal static async Task<Release> Check(CancellationToken token)
    {
        using (var http = new HttpClient(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false }) {
            Timeout = TimeSpan.FromSeconds(45), MaxResponseContentBufferSize = 2048
        })
        using (var rsa = RSA.Create()) {
            rsa.ImportParameters(new RSAParameters { Modulus = Convert.FromBase64String(UpdateKey.Modulus), Exponent = new byte[] { 1, 0, 1 } });
            http.DefaultRequestHeaders.CacheControl = new System.Net.Http.Headers.CacheControlHeaderValue { NoCache = true };
            using (var res = await http.GetAsync(Channel + "latest.txt", token).ConfigureAwait(false)) {
                res.EnsureSuccessStatusCode();
                var candidate = Verify(await res.Content.ReadAsStringAsync().ConfigureAwait(false), rsa);
                if (candidate == null) throw new InvalidDataException();
                if (!candidate.IsNewer) return null;
                using (var client = new HttpClient(new HttpClientHandler { UseCookies = false, AllowAutoRedirect = false }) {
                    Timeout = TimeSpan.FromMinutes(2), MaxResponseContentBufferSize = candidate.length
                })
                using (var file = await client.GetAsync(Channel + "Kasa-" + candidate.Number + ".exe", token).ConfigureAwait(false)) {
                    file.EnsureSuccessStatusCode();
                    candidate.payload = await file.Content.ReadAsByteArrayAsync().ConfigureAwait(false);
                    if (!candidate.Matches(candidate.payload)) throw new InvalidDataException();
                    return candidate;
                }
            }
        }
    }

    // Called only after normal user-confirmed shutdown. No remotely supplied path or arguments.
    internal void Apply()
    {
        if (!IsNewer || !Matches(payload)) return;
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), DirectoryName, "updates");
        Directory.CreateDirectory(dir);
        foreach (var old in Directory.GetFiles(dir, "Kasa-*.exe")) {
            try { File.Delete(old); } catch (IOException) { }
        }
        var path = Path.Combine(dir, "Kasa-" + Guid.NewGuid().ToString("N") + ".exe");
        using (var target = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            target.Write(payload, 0, payload.Length);
        using (var locked = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read)) {
            if (locked.Length != length || !Matches(File.ReadAllBytes(path))) throw new InvalidDataException();
            using (Process.Start(new ProcessStartInfo(path, "/S") { UseShellExecute = false, WorkingDirectory = dir })) { }
        }
    }
}
