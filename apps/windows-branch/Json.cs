using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

// Small strict JSON reader and writer. Objects are Dictionary<string, object>,
// arrays List<object>, numbers double. Input is bounded by the caller.
internal static class Json
{
    private const int MaxDepth = 32;

    public static object Parse(string text)
    {
        if (text == null) throw new FormatException("JSON yok.");
        var at = 0;
        var value = Value(text, ref at, 0);
        Space(text, ref at);
        if (at != text.Length) throw new FormatException("JSON sonunda fazladan veri var.");
        return value;
    }

    public static Dictionary<string, object> Object(object value)
    {
        return value as Dictionary<string, object>;
    }

    public static List<object> Array(object value)
    {
        return value as List<object>;
    }

    public static object Get(object value, string key)
    {
        var map = value as Dictionary<string, object>;
        object found;
        return map != null && map.TryGetValue(key, out found) ? found : null;
    }

    public static string Text(object value, string key)
    {
        return Get(value, key) as string;
    }

    public static double? Number(object value, string key)
    {
        var found = Get(value, key);
        if (found is double) return (double)found;
        return null;
    }

    public static bool True(object value, string key)
    {
        var found = Get(value, key);
        return found is bool && (bool)found;
    }

    public static string Write(object value)
    {
        var text = new StringBuilder();
        Write(text, value);
        return text.ToString();
    }

    private static void Write(StringBuilder text, object value)
    {
        if (value == null) { text.Append("null"); return; }
        if (value is bool) { text.Append((bool)value ? "true" : "false"); return; }
        if (value is string) { Quote(text, (string)value); return; }
        if (value is int) { text.Append(((int)value).ToString(CultureInfo.InvariantCulture)); return; }
        if (value is long) { text.Append(((long)value).ToString(CultureInfo.InvariantCulture)); return; }
        if (value is double) { text.Append(((double)value).ToString("R", CultureInfo.InvariantCulture)); return; }
        var map = value as Dictionary<string, object>;
        if (map != null) {
            text.Append('{');
            var first = true;
            foreach (var pair in map) {
                if (!first) text.Append(',');
                first = false;
                Quote(text, pair.Key);
                text.Append(':');
                Write(text, pair.Value);
            }
            text.Append('}');
            return;
        }
        var list = value as System.Collections.IEnumerable;
        if (list != null) {
            text.Append('[');
            var first = true;
            foreach (var item in list) {
                if (!first) text.Append(',');
                first = false;
                Write(text, item);
            }
            text.Append(']');
            return;
        }
        throw new ArgumentException("JSON türü desteklenmiyor.");
    }

    private static void Quote(StringBuilder text, string value)
    {
        text.Append('"');
        foreach (var c in value) {
            switch (c) {
                case '"': text.Append("\\\""); break;
                case '\\': text.Append("\\\\"); break;
                case '\n': text.Append("\\n"); break;
                case '\r': text.Append("\\r"); break;
                case '\t': text.Append("\\t"); break;
                default:
                    if (c < 0x20 || c == 0x2028 || c == 0x2029)
                        text.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else text.Append(c);
                    break;
            }
        }
        text.Append('"');
    }

    private static void Space(string s, ref int at)
    {
        while (at < s.Length && (s[at] == ' ' || s[at] == '\n' || s[at] == '\r' || s[at] == '\t')) at++;
    }

    private static object Value(string s, ref int at, int depth)
    {
        if (depth > MaxDepth) throw new FormatException("JSON çok derin.");
        Space(s, ref at);
        if (at >= s.Length) throw new FormatException("JSON erken bitti.");
        var c = s[at];
        if (c == '{') {
            at++;
            var map = new Dictionary<string, object>();
            Space(s, ref at);
            if (at < s.Length && s[at] == '}') { at++; return map; }
            for (;;) {
                Space(s, ref at);
                if (at >= s.Length || s[at] != '"') throw new FormatException("JSON anahtarı bekleniyordu.");
                var key = String(s, ref at);
                Space(s, ref at);
                if (at >= s.Length || s[at] != ':') throw new FormatException("JSON ':' bekleniyordu.");
                at++;
                map[key] = Value(s, ref at, depth + 1);
                Space(s, ref at);
                if (at < s.Length && s[at] == ',') { at++; continue; }
                if (at < s.Length && s[at] == '}') { at++; return map; }
                throw new FormatException("JSON nesnesi kapanmadı.");
            }
        }
        if (c == '[') {
            at++;
            var list = new List<object>();
            Space(s, ref at);
            if (at < s.Length && s[at] == ']') { at++; return list; }
            for (;;) {
                list.Add(Value(s, ref at, depth + 1));
                Space(s, ref at);
                if (at < s.Length && s[at] == ',') { at++; continue; }
                if (at < s.Length && s[at] == ']') { at++; return list; }
                throw new FormatException("JSON dizisi kapanmadı.");
            }
        }
        if (c == '"') return String(s, ref at);
        if (Word(s, ref at, "true")) return true;
        if (Word(s, ref at, "false")) return false;
        if (Word(s, ref at, "null")) return null;
        var start = at;
        while (at < s.Length && (s[at] == '-' || s[at] == '+' || s[at] == '.' || s[at] == 'e' || s[at] == 'E' || (s[at] >= '0' && s[at] <= '9'))) at++;
        double number;
        if (at == start || !double.TryParse(s.Substring(start, at - start), NumberStyles.Float, CultureInfo.InvariantCulture, out number))
            throw new FormatException("JSON değeri okunamadı.");
        return number;
    }

    private static bool Word(string s, ref int at, string word)
    {
        if (string.CompareOrdinal(s, at, word, 0, word.Length) != 0) return false;
        at += word.Length;
        return true;
    }

    private static string String(string s, ref int at)
    {
        at++;
        var text = new StringBuilder();
        while (at < s.Length) {
            var c = s[at++];
            if (c == '"') return text.ToString();
            if (c != '\\') { text.Append(c); continue; }
            if (at >= s.Length) break;
            c = s[at++];
            switch (c) {
                case 'n': text.Append('\n'); break;
                case 'r': text.Append('\r'); break;
                case 't': text.Append('\t'); break;
                case 'b': text.Append('\b'); break;
                case 'f': text.Append('\f'); break;
                case 'u':
                    int code;
                    if (at + 4 > s.Length || !int.TryParse(s.Substring(at, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out code))
                        throw new FormatException("JSON kaçış dizisi bozuk.");
                    text.Append((char)code);
                    at += 4;
                    break;
                default: text.Append(c); break;
            }
        }
        throw new FormatException("JSON metni kapanmadı.");
    }
}
