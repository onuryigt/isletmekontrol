using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
internal static class ReleaseTests
{
    static void Assert(bool ok) { if (!ok) throw new Exception("Release check failed"); }
    public static void VerifyPackage(string manifest, string package)
    {
        using (var key = RSA.Create()) {
            key.ImportParameters(new RSAParameters { Modulus = Convert.FromBase64String(UpdateKey.Modulus), Exponent = new byte[] { 1, 0, 1 } });
            var release = Release.Verify(File.ReadAllText(manifest), key);
            Assert(release != null && release.Number.ToString() == Release.Current);
            Assert(release.Matches(File.ReadAllBytes(package)));
            Console.WriteLine("Release manifest and installer verified.");
        }
    }
    public static void Run()
    {
        using (var key = RSA.Create())
        using (var sha = SHA256.Create()) {
            key.KeySize = 2048;
            var data = Encoding.ASCII.GetBytes("MZtest");
            Func<string, string> signed = version => {
                var fields = "ik-kasa-win-x64-v1\n" + version + "\n6\n" + BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "").ToLowerInvariant() + "\n";
                return fields + Convert.ToBase64String(key.SignData(Encoding.ASCII.GetBytes(fields), HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)) + "\n";
            };
            var newer = signed("98.0.0.0");
            Assert(Release.Verify(newer, key).IsNewer);
            Assert(!Release.Verify(signed(Release.Current), key).IsNewer);
            Assert(!Release.Verify(signed("1.0.0.0"), key).IsNewer);
            Assert(Release.Verify(newer.Replace("98.", "99."), key) == null);
            Assert(Release.Verify(newer.Replace("win-x64","arm"), key) == null);
            Assert(Release.Verify(signed("../malformed"), key) == null);
            Assert(Release.Verify("<!doctype html>", key) == null);
            Assert(Release.Verify(newer, key).Matches(data));
            data[3]++;
            Assert(!Release.Verify(newer, key).Matches(data));
            Assert(!Release.Verify(newer, key).Matches(new byte[0]));
            Assert(!Release.Installed(Path.Combine(Path.GetTempPath(),"KasaSube.exe")));
            using (var other = RSA.Create()) Assert(Release.Verify(newer, other) == null);
        }
        Console.WriteLine("Passed release verification checks.");
    }
}
