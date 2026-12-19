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

/// <summary>How each printer's receipts are made. Kept on this PC.</summary>
internal sealed class PrintModes
{
    public const string Auto = "auto", Image = "image", Text = "text";
    private readonly Notes notes;

    public PrintModes(string folder) { notes = new Notes(Path.Combine(folder, "yazici-kip.txt")); }

    public string Get(string id)
    {
        var mode = notes.Get(id);
        return mode == Image || mode == Text ? mode : Auto;
    }

    public void Set(string id, string mode) { notes.Set(id, mode == Image || mode == Text ? mode : null); }

    /// <summary>Tickets for the kitchen stay text: they must come out fast and large.</summary>
    public static bool Drawn(string mode, string kind)
    {
        if (mode == Image) return true;
        if (mode == Text) return false;
        return kind != "KITCHEN" && kind != "VOID" && kind != "MOVE" && kind != "MESSAGE" && kind != "LABEL";
    }

    public EscPos.RowRenderer For(PanelPrinter printer, string kind)
    {
        return printer != null && Drawn(Get(printer.Id), kind) ? Raster.Row : (EscPos.RowRenderer)null;
    }
}
