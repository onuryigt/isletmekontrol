using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

// This format is never extracted. Even correctly signed bytes can only replace
// static UI resources served by Policy under the reserved local origin.
internal sealed class UiBundle
{
    public const string Endpoint = "https://deneme-kasasi-rc6.carefreeboar13.chatgpt.site/updates/karaali.bin";
    public const int Limit = 8 * 1024 * 1024;
    private const int SignatureLength = 384;
    private const string Header = "KARAALI-WEB-1\0";
    private readonly Dictionary<string, byte[]> files = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
    public readonly byte[] Bytes;
    public readonly int Revision;
    public string Version { get { return "1." + Revision.ToString(System.Globalization.CultureInfo.InvariantCulture); } }

    private UiBundle(byte[] data, int revision) { Bytes = data; Revision = revision; }

    public Stream Open(string path)
    {
        byte[] bytes;
        return files.TryGetValue(path, out bytes) ? new MemoryStream(bytes, false) : null;
    }

    private static byte[] Take(BinaryReader reader, int count)
    {
        if (count < 1 || count > reader.BaseStream.Length - reader.BaseStream.Position)
            throw new InvalidDataException();
        return reader.ReadBytes(count);
    }

    public static UiBundle Verify(byte[] data)
    {
        if (data == null || data.Length <= SignatureLength || data.Length > Limit)
            throw new InvalidDataException();
        int length = data.Length - SignatureLength;
        var signature = new byte[SignatureLength];
        Buffer.BlockCopy(data, length, signature, 0, signature.Length);
        using (var rsa = RSA.Create())
        {
            rsa.ImportParameters(new RSAParameters {
                Modulus = Convert.FromBase64String(PilotKey.Modulus), Exponent = new byte[] { 1, 0, 1 }
            });
            if (!rsa.VerifyData(data, 0, length, signature, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1))
                throw new InvalidDataException();
        }
        using (var reader = new BinaryReader(new MemoryStream(data, 0, length, false)))
        {
            if (Encoding.ASCII.GetString(Take(reader, Header.Length)) != Header) throw new InvalidDataException();
            int revision = reader.ReadInt32();
            int count = reader.ReadUInt16();
            if (revision < 1 || revision > 9999 || count < 2 || count > 128) throw new InvalidDataException();
            var bundle = new UiBundle(data, revision);
            for (int i = 0; i < count; ++i)
            {
                int n = reader.ReadUInt16();
                if (n > 180) throw new InvalidDataException();
                var path = Encoding.ASCII.GetString(Take(reader, n));
                if (!Regex.IsMatch(path, @"\A(?:index\.html|demo-menu\.webp|(?:icons|assets)/[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css|woff2?|webp|png|svg))\z") ||
                    path.Contains("..") || Policy.Mime(path) == null || bundle.files.ContainsKey(path))
                    throw new InvalidDataException();
                bundle.files.Add(path, Take(reader, reader.ReadInt32()));
            }
            if (reader.BaseStream.Position != length || !bundle.files.ContainsKey("index.html"))
                throw new InvalidDataException();
            string html = new UTF8Encoding(false, true).GetString(bundle.files["index.html"]);
            if (!html.Contains("data-pilot-version=\"" + bundle.Version + "\"") ||
                !html.Contains("Gerçek veri girme") || !html.Contains("<script"))
                throw new InvalidDataException();
            foreach (Match match in Regex.Matches(html, @"(?:src|href)=""/([^""]+)"""))
                if (!bundle.files.ContainsKey(match.Groups[1].Value)) throw new InvalidDataException();
            return bundle;
        }
    }

    public static async Task<UiBundle> Download()
    {
        // Fixed, anonymous request. ResponseContentRead bounds both length-delimited
        // and chunked responses via MaxResponseContentBufferSize and the timeout.
        using (var client = new HttpClient(new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false, UseProxy = false,
            UseDefaultCredentials = false, AutomaticDecompression = DecompressionMethods.None
        }) { MaxResponseContentBufferSize = Limit, Timeout = TimeSpan.FromSeconds(25) })
        using (var response = await client.GetAsync(Endpoint, HttpCompletionOption.ResponseContentRead).ConfigureAwait(false))
        {
            if (response.StatusCode != HttpStatusCode.OK || response.Content.Headers.ContentEncoding.Count > 0)
                throw new InvalidDataException();
            return Verify(await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false));
        }
    }

    public static UiBundle Read(string path)
    {
        using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read))
        using (var reader = new BinaryReader(file))
        {
            if (file.Length > Limit) throw new InvalidDataException();
            return Verify(Take(reader, (int)file.Length));
        }
    }

    public void Stage(string path)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(path));
        string temp = path + "." + Guid.NewGuid().ToString("N");
        try
        {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                file.Write(Bytes, 0, Bytes.Length);
                file.Flush(true);
            }
            if (File.Exists(path)) File.Replace(temp, path, null);
            else File.Move(temp, path);
        }
        finally { File.Delete(temp); }
    }
}
