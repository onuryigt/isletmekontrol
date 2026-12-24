using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;

// ESC/POS encoder for the panel's print document. Must stay byte-identical to
// apps/kasa-ajani/src/yazdirma/escpos.js (the tests compare a digest).
internal static class EscPos
{
    private const byte Esc = 0x1b, Gs = 0x1d, Lf = 0x0a;
    private const string Cp857High =
        "Ç80ü81é82â83ä84à85å86ç87ê88ë89è8aï8bî8cı8dÄ8eÅ8fÉ90æ91Æ92ô93ö94ò95û96ù97İ98Ö99Ü9aø9b£9cØ9dŞ9eş9fáa0ía1óa2úa3ña4Ña5Ğa6" +
        "ğa7¿a8½ab¼ac¡ad«ae»afÁb5Âb6Àb7©b8¢bd¥beãc6Ãc7¤cfºd0ªd1Êd2Ëd3Èd4€d5Íd6Îd7Ïd8ÌdeÓe0ße1Ôe2Òe3õe4Õe5µe6×e8Úe9Ûea" +
        "ÙebìecÿedeeeTMP´ef±f1¾f3¶f4§f5÷f6°f8¨f9·fa¹fb³fc²fd";
    private static readonly Dictionary<char, byte> Cp857 = Table();
    private static readonly Dictionary<char, string> Near = new Dictionary<char, string> {
        { '₺', "TL" }, { '‘', "'" }, { '’', "'" }, { '‚', "," }, { '“', "\"" }, { '”', "\"" }, { '„', "\"" },
        { '–', "-" }, { '—', "-" }, { '…', "..." }, { '•', "*" }, { '\u00a0', " " }, { '\t', " " }
    };

    private static Dictionary<char, byte> Table()
    {
        var table = new Dictionary<char, byte>();
        var source = Cp857High.Replace("eeeTMP", "¯ee");
        for (var i = 0; i + 2 < source.Length; i += 3)
            table[source[i]] = Convert.ToByte(source.Substring(i + 1, 2), 16);
        return table;
    }

    // The text as it comes out on paper: every character takes one column ("₺" becomes "TL").
    private static string Printable(string text)
    {
        var output = new StringBuilder();
        var before = '\0';
        foreach (var c in text ?? "") {
            string near;
            if ((c >= 0x20 && c < 0x7f) || c == '\n' || Cp857.ContainsKey(c)) output.Append(c);
            else if (Near.TryGetValue(c, out near)) output.Append(near);
            else if (c >= 0x20 && !char.IsSurrogatePair(before, c)) output.Append('?');
            before = c;
        }
        return output.ToString();
    }

    public static byte[] Text(string text)
    {
        var output = new MemoryStream();
        foreach (var c in Printable(text)) {
            byte high;
            output.WriteByte(Cp857.TryGetValue(c, out high) ? high : (byte)c);
        }
        return output.ToArray();
    }

    public static byte[] Init() { return new byte[] { Esc, 0x40 }; }
    public static byte[] Drawer() { return new byte[] { Esc, 0x70, 0x00, 0x19, 0xfa }; }
    public static byte[] Beep(int times, int length) { return new byte[] { Esc, 0x42, (byte)Clamp(times, 1, 9), (byte)Clamp(length, 1, 9) }; }
    private static byte[] Align(string a) { return new byte[] { Esc, 0x61, (byte)(a == "center" ? 1 : a == "right" ? 2 : 0) }; }
    private static byte[] Bold(bool on) { return new byte[] { Esc, 0x45, (byte)(on ? 1 : 0) }; }
    private static byte[] Size(int s) { var k = Clamp(s, 1, 3) - 1; return new byte[] { Gs, 0x21, (byte)((k << 4) | k) }; }
    private static byte[] Invert(bool on) { return new byte[] { Gs, 0x42, (byte)(on ? 1 : 0) }; }
    private static byte[] Font(bool small) { return new byte[] { Esc, 0x4d, (byte)(small ? 1 : 0) }; }
    private static byte[] Feed(int n) { return new byte[] { Esc, 0x64, (byte)Clamp(n, 0, 255) }; }
    private static byte[] Cut() { return new byte[] { Gs, 0x56, 0x42, 0x03 }; }

    private static int Clamp(int value, int low, int high) { return Math.Min(high, Math.Max(low, value)); }

    private static void Add(Stream stream, params byte[][] parts)
    {
        foreach (var part in parts) stream.Write(part, 0, part.Length);
    }

    private static byte[] Qr(string value)
    {
        var data = Encoding.UTF8.GetBytes(value);
        var length = data.Length + 3;
        var output = new MemoryStream();
        Add(output, new byte[] { Gs, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00 },
            new byte[] { Gs, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 6 },
            new byte[] { Gs, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31 },
            new byte[] { Gs, 0x28, 0x6b, (byte)(length & 0xff), (byte)((length >> 8) & 0xff), 0x31, 0x50, 0x30 },
            data, new byte[] { Gs, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30 });
        return output.ToArray();
    }

    private static char Ean13Check(string digits)
    {
        var sum = 0;
        for (var i = 0; i < 12; i++) sum += (digits[i] - '0') * (i % 2 == 1 ? 3 : 1);
        return (char)('0' + (10 - sum % 10) % 10);
    }

    private static byte[] Barcode(string value)
    {
        var output = new MemoryStream();
        Add(output, new byte[] { Gs, 0x68, 80, Gs, 0x77, 2, Gs, 0x48, 2 });
        if (Regex.IsMatch(value, @"\A[0-9]{13}\z") && Ean13Check(value) == value[12]) {
            Add(output, new byte[] { Gs, 0x6b, 0x43, 13 }, Encoding.ASCII.GetBytes(value));
            return output.ToArray();
        }
        if (!Regex.IsMatch(value, @"\A[\x20-\x7e]{1,40}\z"))
            throw new PrintException("DRIVER_ERROR", "Barkod 1–40 yazdırılabilir ASCII karakteri olmalı.");
        var data = Encoding.ASCII.GetBytes("{B" + value.Replace("{", "{{"));
        Add(output, new byte[] { Gs, 0x6b, 0x49, (byte)data.Length }, data);
        return output.ToArray();
    }

    // Server rows are aligned with spaces. A row that fits is kept as is; on narrower paper the widest
    // gaps shrink first so the amount stays on the right. Null: words have to be split.
    private static string Fit(string row, int width)
    {
        var line = row.TrimEnd(' ');
        if (line.Length <= width) return line;
        var parts = Regex.Split(line, "( +)");
        var least = 0;
        foreach (var part in parts) least += part.StartsWith(" ", StringComparison.Ordinal) ? 1 : part.Length;
        if (least > width) return null;
        // A gap wider than the row has to shrink anyway; do not count it down one by one.
        var over = -width;
        for (var i = 0; i < parts.Length; i++) {
            if (parts[i].Length > width) parts[i] = parts[i].Substring(0, width);
            over += parts[i].Length;
        }
        for (; over > 0; over--) {
            var gap = -1;
            for (var i = 0; i < parts.Length; i++)
                if (parts[i].StartsWith(" ", StringComparison.Ordinal) && parts[i].Length > (gap < 0 ? 1 : parts[gap].Length)) gap = i;
            parts[gap] = parts[gap].Substring(1);
        }
        return string.Concat(parts);
    }

    public static List<string> Wrap(string text, int width)
    {
        var w = Math.Max(1, width);
        var lines = new List<string>();
        foreach (var paragraph in (text ?? "").Split('\n')) {
            var whole = Fit(paragraph, w);
            if (whole != null) { lines.Add(whole); continue; }
            var line = "";
            foreach (var word in paragraph.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)) {
                var rest = word;
                while (rest.Length > w) {
                    if (line.Length > 0) { lines.Add(line); line = ""; }
                    lines.Add(rest.Substring(0, w));
                    rest = rest.Substring(w);
                }
                if (line.Length == 0) line = rest;
                else if (line.Length + 1 + rest.Length <= w) line += " " + rest;
                else { lines.Add(line); line = rest; }
            }
            lines.Add(line);
        }
        return lines;
    }

    private static int Int(object line, string key, int fallback)
    {
        var number = Json.Number(line, key);
        if (number == null || double.IsNaN(number.Value) || number.Value == 0) return fallback;
        return (int)Math.Max(-100000, Math.Min(100000, number.Value));
    }

    public static int Columns(object document, int? columns)
    {
        var wanted = columns ?? Int(document, "columns", 42);
        return Clamp(wanted == 0 ? 42 : wanted, 16, 80);
    }

    /// <summary>Encodes the document. `imageError` is called for a logo that cannot be printed.</summary>
    /// <summary>Draws one row of text as printer bytes instead of sending characters.</summary>
    public delegate byte[] RowRenderer(string text, int columns, string align, bool bold, int size, bool invert);

    public static byte[] Document(object document, int? columns, int copies, Action imageError)
    {
        return Document(document, columns, copies, imageError, null);
    }

    /// <summary>Two bytes answering DLE EOT 2 and DLE EOT 4. null: no fault, or the printer did not answer.</summary>
    public static PrintException Status(byte[] answer, int count)
    {
        if (count < 2 || (answer[0] & 0x93) != 0x12 || (answer[1] & 0x93) != 0x12) return null;
        if ((answer[0] & 0x04) != 0) return new PrintException("COVER_OPEN", "Yazıcının kapağı açık.");
        if ((answer[0] & 0x20) != 0 || (answer[1] & 0x60) == 0x60) return new PrintException("PAPER_OUT", "Yazıcıda kâğıt bitti.");
        return null;
    }

    public static byte[] Document(object document, int? columns, int copies, Action imageError, RowRenderer draw)
    {
        var cols = Columns(document, columns);
        var one = new MemoryStream();
        Add(one, Init(), new byte[] { Esc, 0x74, 13 });
        foreach (var line in Json.Array(Json.Get(document, "lines")) ?? new List<object>()) {
            var kind = Json.Text(line, "kind") ?? "text";
            if (kind == "feed") { Add(one, Feed(1)); continue; }
            if (kind == "cut") { Add(one, Feed(3), Cut()); continue; }
            Add(one, Align(Json.Text(line, "align") ?? (kind == "qr" || kind == "barcode" ? "center" : "left")));
            var text = Json.Text(line, "text");
            var value = Json.Text(line, "value");
            var raster = Json.Object(Json.Get(line, "raster"));
            if (kind == "divider") {
                var symbol = Json.Text(line, "char");
                var rule = new string(string.IsNullOrEmpty(symbol) ? '-' : symbol[0], cols);
                if (draw != null) Add(one, draw(rule, cols, "left", false, 1, false));
                else Add(one, Text(rule), new[] { Lf });
            } else if (kind == "image" && raster != null) {
                var pixels = Raster(raster);
                if (pixels == null) { if (imageError != null) imageError(); continue; }
                Add(one, new byte[] { Gs, 0x76, 0x30, 0, (byte)Int(raster, "stride", 0), 0, (byte)Int(raster, "height", 0), 0 }, pixels, new[] { Lf });
            } else if (kind == "qr") {
                if (!string.IsNullOrEmpty(value)) Add(one, Qr(value), new[] { Lf });
                if (!string.IsNullOrEmpty(text)) {
                    if (draw != null) Add(one, draw(text, cols, "center", false, 1, false));
                    else Add(one, Text(text), new[] { Lf });
                }
            } else if (kind == "barcode") {
                if (!string.IsNullOrEmpty(value)) Add(one, Barcode(value), new[] { Lf });
            } else {
                if (kind == "image" && string.IsNullOrEmpty(text)) { if (imageError != null) imageError(); continue; }
                var size = Int(line, "size", 1);
                var small = Json.Text(line, "font") == "B";
                if (draw != null) {
                    var wide = small ? cols * 4 / 3 : cols;
                    foreach (var row in Wrap(text, Math.Max(1, wide / Clamp(size, 1, 3))))
                        Add(one, draw(row, wide, Json.Text(line, "align") ?? "left", Json.True(line, "bold"), Clamp(size, 1, 3), Json.True(line, "invert")));
                    continue;
                }
                if (small) Add(one, Font(true));
                Add(one, Bold(Json.True(line, "bold")), Size(size), Invert(Json.True(line, "invert")));
                var width = small ? cols * 4 / 3 : cols;
                foreach (var row in Wrap(Printable(text), Math.Max(1, width / Clamp(size, 1, 3)))) Add(one, Text(row), new[] { Lf });
                Add(one, Invert(false), Size(1), Bold(false));
                if (small) Add(one, Font(false));
            }
        }
        Add(one, Align("left"));
        if (Json.True(document, "beep")) Add(one, new byte[] { Esc, 0x42, 3, 2 });
        var cut = Json.Get(document, "cut");
        if (cut is bool && !(bool)cut) Add(one, Feed(2));
        else Add(one, Feed(4), Cut());
        var body = one.ToArray();
        var all = new MemoryStream();
        for (var i = 0; i < Clamp(copies, 1, 30); i++) Add(all, body);
        if (Json.True(document, "openDrawer")) Add(all, Drawer());
        return all.ToArray();
    }

    // Only complete bounded rows are accepted. A URL is never fetched.
    private static byte[] Raster(Dictionary<string, object> raster)
    {
        var stride = Json.Number(raster, "stride");
        var height = Json.Number(raster, "height");
        var bits = Json.Text(raster, "bits");
        if (stride == null || height == null || bits == null || stride != Math.Floor(stride.Value) || height != Math.Floor(height.Value) ||
            stride < 1 || stride > 40 || height < 1 || height > 160) return null;
        var size = (int)stride.Value * (int)height.Value;
        if (bits.Length != 4 * ((size + 2) / 3)) return null;
        try {
            var pixels = Convert.FromBase64String(bits);
            return pixels.Length == size && Convert.ToBase64String(pixels) == bits ? pixels : null;
        } catch (FormatException) {
            return null;
        }
    }

    public static Dictionary<string, object> FromText(string content, int columns)
    {
        var lines = new List<object>();
        foreach (var text in (content ?? "").Split('\n'))
            lines.Add(new Dictionary<string, object> { { "kind", "text" }, { "text", text } });
        return new Dictionary<string, object> { { "columns", (double)columns }, { "lines", lines }, { "cut", true } };
    }

    private static Dictionary<string, object> Line(string text, string align = null, bool bold = false, int size = 1, bool invert = false)
    {
        var line = new Dictionary<string, object> { { "kind", "text" }, { "text", text }, { "size", (double)size } };
        if (align != null) line["align"] = align;
        if (bold) line["bold"] = true;
        if (invert) line["invert"] = true;
        return line;
    }

    public static Dictionary<string, object> TestPage(string name, int columns, DateTime now)
    {
        var ruler = "12345678901234567890123456789012345678901234567890123456789012345678901234567890".Substring(0, columns);
        var lines = new List<object> {
            Line("DENEME FİŞİ", "center", true, 2),
            Line("Yazıcı: " + name, "center"),
            Line(now.ToString("dd.MM.yyyy HH:mm:ss"), "center"),
            new Dictionary<string, object> { { "kind", "divider" }, { "char", "=" } },
            Line("Türkçe: ğĞ üÜ şŞ ıİ öÖ çÇ"),
            Line("Ortalı", "center"),
            Line("Sağa dayalı", "right"),
            Line("Kalın yazı", null, true),
            Line("Ters renk bant", null, false, 1, true),
            new Dictionary<string, object> { { "kind", "divider" }, { "char", "-" } },
            Line(columns + " sütun: " + ruler),
        };
        return new Dictionary<string, object> { { "columns", (double)columns }, { "lines", lines }, { "cut", true } };
    }
}

internal sealed class PrintException : Exception
{
    public static readonly string[] Codes = { "DELIVERY_UNKNOWN", "PAPER_OUT", "OFFLINE", "TIMEOUT", "COVER_OPEN", "NO_PRINTER", "UNSUPPORTED", "DRIVER_ERROR" };
    public readonly string Code;
    public PrintException(string code, string message) : base(message)
    {
        Code = Array.IndexOf(Codes, code) >= 0 ? code : "DRIVER_ERROR";
    }
}
