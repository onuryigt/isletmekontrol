using System;
using System.IO;
internal static class LaunchTests {
    static int Main(string[] args) {
        var folder = Path.Combine(Path.GetDirectoryName(args[0]), "proof");
        Launch.Extract(args[0], folder, Package.Digest);
        foreach (string file in new[]{"apps/windows-local/bootstrap.mjs","scripts/pos-mac.mjs","apps/api/dist/main.js","apps/web/dist/index.html","package-lock.json"}) {
            if (!File.Exists(Path.Combine(folder,file))) throw new Exception("Missing " + file);
        }
        try {
            Launch.Verify(args[0], new string('0',64));
            throw new Exception("Invalid payload accepted");
        } catch(InvalidDataException) {}
        Console.WriteLine("Application extraction and integrity checks passed.");
        return 0;
    }
}
