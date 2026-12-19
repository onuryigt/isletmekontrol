using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// Draws receipt text as a one-colour image (GS v 0). Every printer prints it
// the same way, whatever code pages it knows; Turkish letters cannot break.
internal static class Raster
{
    /// <summary>Printable dots across: 80 mm paper 576, 58 mm paper 384.</summary>
    public static int Dots(int columns) { return columns >= 40 ? 576 : 384; }

    public static byte[] Row(string text, int columns, string align, bool bold, int size, bool invert)
    {
        var dots = Dots(columns);
        var cell = (float)dots / columns * size;
        // Consolas advances about 0.55 em; each character is drawn in its own cell so columns line up.
        var em = cell / 0.55f;
        var height = (int)Math.Ceiling(em * 1.2f);
        var shown = text.Length * cell > dots ? text.Substring(0, (int)(dots / cell)) : text;
        var left = align == "center" ? (dots - shown.Length * cell) / 2 : align == "right" ? dots - shown.Length * cell : 0;
        using (var bitmap = new Bitmap(dots, height, PixelFormat.Format32bppArgb))
        using (var g = Graphics.FromImage(bitmap))
        using (var font = new Font(Family(), em, bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel))
        using (var format = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoClip | StringFormatFlags.NoWrap })
        using (var ink = new SolidBrush(invert ? Color.White : Color.Black)) {
            g.Clear(invert ? Color.Black : Color.White);
            g.TextRenderingHint = TextRenderingHint.SingleBitPerPixelGridFit;
            for (var i = 0; i < shown.Length; i++)
                if (shown[i] != ' ')
                    g.DrawString(shown[i].ToString(), font, ink, new RectangleF(left + i * cell, 0, cell, height), format);
            return Image(bitmap);
        }
    }

    private static string family;
    private static string Family()
    {
        if (family != null) return family;
        foreach (var name in new[] { "Consolas", "Lucida Console", "Courier New" })
            using (var probe = new Font(name, 12))
                if (string.Equals(probe.Name, name, StringComparison.OrdinalIgnoreCase)) return family = name;
        return family = FontFamily.GenericMonospace.Name;
    }

    /// <summary>GS v 0: width in bytes, height in dots, one bit per dot, dark is 1.</summary>
    public static byte[] Image(Bitmap bitmap)
    {
        var stride = bitmap.Width / 8;
        var output = new MemoryStream();
        output.Write(new byte[] { 0x1d, 0x76, 0x30, 0, (byte)(stride & 0xff), (byte)(stride >> 8), (byte)(bitmap.Height & 0xff), (byte)(bitmap.Height >> 8) }, 0, 8);
        var data = bitmap.LockBits(new Rectangle(0, 0, bitmap.Width, bitmap.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try {
            var line = new byte[data.Stride];
            var bits = new byte[stride];
            for (var y = 0; y < bitmap.Height; y++) {
                Marshal.Copy(IntPtr.Add(data.Scan0, y * data.Stride), line, 0, line.Length);
                Array.Clear(bits, 0, bits.Length);
                for (var x = 0; x < stride * 8; x++)
                    if (line[x * 4] * 11 + line[x * 4 + 1] * 59 + line[x * 4 + 2] * 30 < 12800) bits[x >> 3] |= (byte)(0x80 >> (x & 7));
                output.Write(bits, 0, bits.Length);
            }
        } finally {
            bitmap.UnlockBits(data);
        }
        return output.ToArray();
    }

    /// <summary>Turns printer bytes made of images back into a picture, to look at a receipt without paper.</summary>
    public static Bitmap Preview(byte[] bytes, int dots)
    {
        var rows = new List<byte[]>();
        for (var i = 0; i + 8 <= bytes.Length; i++) {
            if (bytes[i] != 0x1d || bytes[i + 1] != 0x76 || bytes[i + 2] != 0x30) continue;
            int stride = bytes[i + 4] | bytes[i + 5] << 8, height = bytes[i + 6] | bytes[i + 7] << 8;
            if (stride * 8 != dots || i + 8 + stride * height > bytes.Length) continue;
            for (var y = 0; y < height; y++) {
                var row = new byte[stride];
                Buffer.BlockCopy(bytes, i + 8 + y * stride, row, 0, stride);
                rows.Add(row);
            }
            i += 7 + stride * height;
        }
        var bitmap = new Bitmap(dots, Math.Max(1, rows.Count), PixelFormat.Format32bppArgb);
        for (var y = 0; y < rows.Count; y++)
            for (var x = 0; x < dots; x++)
                bitmap.SetPixel(x, y, (rows[y][x >> 3] & (0x80 >> (x & 7))) != 0 ? Color.Black : Color.White);
        return bitmap;
    }
}

/// <summary>Which printers get their receipts drawn as images. Kept on this PC.</summary>
internal sealed class DrawnPrinters
{
    private readonly string path;
    private readonly HashSet<string> ids = new HashSet<string>(StringComparer.Ordinal);

    public DrawnPrinters(string folder)
    {
        path = Path.Combine(folder, "resimli-yazicilar.txt");
        try { if (File.Exists(path)) foreach (var line in File.ReadAllLines(path, Encoding.UTF8)) if (line.Length > 0) ids.Add(line); } catch (Exception) { }
    }

    public bool Has(string id) { lock (ids) return ids.Contains(id); }

    public void Set(string id, bool on)
    {
        lock (ids) {
            if (on ? !ids.Add(id) : !ids.Remove(id)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllLines(path, ids, Encoding.UTF8);
        }
    }

    public EscPos.RowRenderer For(PanelPrinter printer) { return printer != null && Has(printer.Id) ? Raster.Row : (EscPos.RowRenderer)null; }
}
