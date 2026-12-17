using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;

internal static class Launch {
    const string Node = "node-v22.22.0-win-x64";
    const string NodeArchiveSha = "c97fa376d2becdc8863fcd3ca2dd9a83a9f3468ee7ccf7a6d076ec66a645c77a";
    const string NodeExeSha = "bae898add4643fcf890a83ad8ae56e20dce7e781cab161a53991ceba70c99ffb";
#if FIRMA
    const string Mode = "Firma";
#else
    const string Mode = "Kasa";
#endif

    // Keep this process and descendants in one private job. Windows closes the
    // last non-inherited handle on process exit, including a closed console.
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint length);
    [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    static void Contain() {
        const int ExtendedLimitInformation = 9, KillOnClose = 0x2000;
        // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64.
        var job = CreateJobObject(IntPtr.Zero, null);
        var limits = new byte[144];
        Buffer.BlockCopy(BitConverter.GetBytes(KillOnClose), 0, limits, 16, 4);
        IntPtr block = Marshal.AllocHGlobal(limits.Length);
        try {
            Marshal.Copy(limits, 0, block, limits.Length);
            if (job == IntPtr.Zero || !SetInformationJobObject(job, ExtendedLimitInformation, block, (uint)limits.Length) ||
                !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle))
                throw new Exception("İşlemler yalıtılamadı. Kurulum başlatılmadı.");
        } finally { Marshal.FreeHGlobal(block); }
    }
    internal static void Verify(string path, string expected) {
        using (var file = File.OpenRead(path))
        using (var digest = SHA256.Create()) {
            var value = BitConverter.ToString(digest.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
            if (value != expected) throw new InvalidDataException("Dosya doğrulanamadı. Paketi yeniden indirin.");
        }
    }
    internal static void Extract(string zip, string target, string expected) {
        Verify(zip, expected);
        if (Directory.Exists(target)) return;
        var temp = Path.Combine(Path.GetDirectoryName(target), Guid.NewGuid().ToString("N").Substring(0,12));
        ZipFile.ExtractToDirectory(zip, temp);
        Directory.Move(temp, target);
    }
    static void Runtime(string root) {
        var target = Path.Combine(root, "runtime");
        if (!Directory.Exists(target)) {
            Console.WriteLine("Node.js hazırlanıyor. İlk kurulumda internet gerekir.");
            var file = Path.Combine(root,"node.zip");
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var req = (HttpWebRequest)WebRequest.Create("https://nodejs.org/dist/v22.22.0/" + Node + ".zip");
            req.AllowAutoRedirect = false;
            req.Timeout = 120000;
            using (var response = (HttpWebResponse)req.GetResponse()) {
                if (response.StatusCode != HttpStatusCode.OK) throw new Exception("Node.js indirilemedi.");
                using (var stream = File.Create(file)) response.GetResponseStream().CopyTo(stream);
            }
            Extract(file, target, NodeArchiveSha);
            File.Delete(file);
        }
    }
    static int Run() {
        if (Environment.OSVersion.Platform != PlatformID.Win32NT || !Environment.Is64BitProcess ||
            Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE") != "AMD64")
            throw new Exception("Windows 10/11 x64 gerekli.");
        if (new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator))
            throw new Exception("Yönetici olarak çalıştırmayın. Standart kullanıcı oturumunda açın.");
        Contain();
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (String.IsNullOrWhiteSpace(local) || local.StartsWith(@"\\") || local.IndexOfAny("&|<>^!%".ToCharArray()) >= 0)
            throw new Exception("Desteklenen bir yerel kullanıcı klasörü gerekiyor.");
        string root = Path.Combine(local, "IKDeneme", Package.Digest.Substring(0,12), Mode);
        if (root.Length > 112) throw new Exception("Kullanıcı klasörünün yolu çok uzun.");
        Directory.CreateDirectory(root);
        using (File.Open(Path.Combine(root, "lock"), FileMode.OpenOrCreate, FileAccess.Write, FileShare.None)) {
            var app = Path.Combine(root, "app");
            var archive = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Uygulama.zip");
            Extract(archive, app, Package.Digest);
            Runtime(root);
            var node = Path.Combine(root, "runtime", Node);
            var exe = Path.Combine(node, "node.exe");
            Verify(exe, NodeExeSha);
            var run = new ProcessStartInfo(exe, "apps/windows-local/bootstrap.mjs " + Mode);
            run.UseShellExecute = false;
            run.WorkingDirectory = app;
            var env = run.EnvironmentVariables;
            env.Clear();
            foreach (var k in new[]{"SystemRoot","TEMP","TMP","USERPROFILE","APPDATA","LOCALAPPDATA","PROCESSOR_ARCHITECTURE","PATHEXT"})
                env[k] = Environment.GetEnvironmentVariable(k);
            env["PATH"] = node + ";" + Environment.SystemDirectory;
            env["ComSpec"] = Path.Combine(Environment.SystemDirectory, "cmd.exe");
            env["CHECKPOINT_DISABLE"] = "1";
            env["PRISMA_HIDE_UPDATE_MESSAGE"] = "1";
            env["NPM_CONFIG_USERCONFIG"] = Path.Combine(root, "npmrc");
            Console.CancelKeyPress += (sender, e) => e.Cancel = true;
            using (var child = Process.Start(run)) {
                child.WaitForExit();
                return child.ExitCode;
            }
        }
    }
    static int Main() {
        Console.OutputEncoding = new UTF8Encoding(false);
        try { if (Run() == 0) return 0; }
        catch(Exception e) { Console.Error.WriteLine(e.Message); }
        Console.Error.WriteLine("Deneme kapatıldı. Çıkmak için Enter tuşuna basın.");
        if (!Console.IsInputRedirected) Console.ReadLine();
        return 1;
    }
}
