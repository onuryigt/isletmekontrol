using System;
using System.IO;

internal static class UiTests
{
    private static void Check(bool ok, string name)
    {
        if (!ok) throw new Exception(name);
    }

    private static void Reject(byte[] data)
    {
        try { UiBundle.Verify(data); }
        catch (InvalidDataException) { return; }
        throw new Exception("Invalid UI was accepted");
    }

    public static void Test(string path, string version)
    {
        var original = File.ReadAllBytes(path);
        var ui = UiBundle.Verify(original);
        Check(ui.Open("index.html") != null && ui.Version == version, "version");
        Check(ui.Open("Kasa.exe") == null && ui.Open("../index.html") == null, "static files only");
        var staged = path + ".test";
        ui.Stage(staged);
        ui.Stage(staged);
        Check(UiBundle.Read(staged).Version == version, "offline read");
        File.Delete(staged);
        foreach (int index in new[] {0, 18, original.Length/2, original.Length-1})
        {
            var corrupt = (byte[])original.Clone();
            corrupt[index] ^= 1;
            Reject(corrupt);
        }
        Reject(new byte[UiBundle.Limit+1]);
        Reject(new byte[20]);
        Console.WriteLine("Signed UI {0} OK. Stage, offline read, tamper and limit checks passed.", ui.Version);
    }
}
