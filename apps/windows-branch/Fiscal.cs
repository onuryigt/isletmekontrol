using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

// Yazar kasa (ÖKC, GMP3 eşleşmeli Hugin ve Ingenico) sürücü katmanı ve mali fiş iş akışı
// (docs/pos-yazarkasa.md §6). Panel tam tahsil edilmiş adisyon için emir açar; bu kasa emri
// köprüden alır, cihaza sırayla uygular ve sonucu bildirir.
//
// Kaçınılan hata çift fiştir. Emir "başladı" diye diske yazılmadan cihaza ilk komut gitmez.
// Yanıt alınamazsa emir "belirsiz" olur; aynı emir yeniden basılmadan önce cihazdan son fiş
// sorulur. Para ve KDV kuruş tamsayısıdır (long); kayan nokta kullanılmaz.
//
// Gerçek cihaz kütüphanesi yok. Üreticinin kütüphanesi yalnız HuginGmp3Device ve
// IngenicoGmp3Device sınıflarının gövdesine takılır (işaret: GMP3-TAKMA-NOKTASI).

internal enum FiscalFault
{
    NotInstalled, NotPaired, Offline, Timeout, PaperOut, CoverOpen, FiscalMemoryFull, FiscalMemoryError,
    VatRejected, Busy, ReceiptOpen, Rejected, Unknown,
}

internal enum FiscalLinkState { NotInstalled, Disconnected, Connected, Error }

internal enum FiscalPayment { Cash, Card, Other }

internal sealed class FiscalException : Exception
{
    public readonly FiscalFault Fault;
    /// <summary>The manufacturer's own error code, kept for the log; null when there is none.</summary>
    public readonly string DeviceCode;

    public FiscalException(FiscalFault fault, string message, string deviceCode = null) : base(message ?? FiscalFaults.Message(fault))
    {
        Fault = fault;
        DeviceCode = deviceCode;
    }

    public string Code { get { return FiscalFaults.Code(Fault); } }
    /// <summary>The device may have acted on the command although no answer came back.</summary>
    public bool Uncertain { get { return Fault == FiscalFault.Timeout || Fault == FiscalFault.Offline; } }
}

internal static class FiscalFaults
{
    public static string Code(FiscalFault fault)
    {
        switch (fault) {
            case FiscalFault.NotInstalled: return "NOT_INSTALLED";
            case FiscalFault.NotPaired: return "NOT_PAIRED";
            case FiscalFault.Offline: return "OFFLINE";
            case FiscalFault.Timeout: return "TIMEOUT";
            case FiscalFault.PaperOut: return "PAPER_OUT";
            case FiscalFault.CoverOpen: return "COVER_OPEN";
            case FiscalFault.FiscalMemoryFull: return "FISCAL_MEMORY_FULL";
            case FiscalFault.FiscalMemoryError: return "FISCAL_MEMORY_ERROR";
            case FiscalFault.VatRejected: return "VAT_REJECTED";
            case FiscalFault.Busy: return "BUSY";
            case FiscalFault.ReceiptOpen: return "RECEIPT_OPEN";
            case FiscalFault.Rejected: return "REJECTED";
            default: return "UNKNOWN";
        }
    }

    public static string Message(FiscalFault fault)
    {
        switch (fault) {
            case FiscalFault.NotInstalled: return "Yazar kasa üretici kütüphanesi takılı değil.";
            case FiscalFault.NotPaired: return "Yazar kasa bu kasayla eşleşmemiş.";
            case FiscalFault.Offline: return "Yazar kasaya bağlanılamıyor. Kabloyu ve cihazı denetleyin.";
            case FiscalFault.Timeout: return "Yazar kasa zamanında yanıt vermedi.";
            case FiscalFault.PaperOut: return "Yazar kasada kâğıt bitti. Ruloyu değiştirin.";
            case FiscalFault.CoverOpen: return "Yazar kasanın kapağı açık.";
            case FiscalFault.FiscalMemoryFull: return "Yazar kasanın mali hafızası doldu. Servisi arayın.";
            case FiscalFault.FiscalMemoryError: return "Yazar kasanın mali hafızasında hata var. Servisi arayın.";
            case FiscalFault.VatRejected: return "Yazar kasa KDV oranını ya da departmanı kabul etmedi.";
            case FiscalFault.Busy: return "Yazar kasa başka bir işlem yapıyor.";
            case FiscalFault.ReceiptOpen: return "Yazar kasada açık fiş var.";
            case FiscalFault.Rejected: return "Yazar kasa komutu reddetti.";
            default: return "Yazar kasa bilinmeyen bir hata verdi.";
        }
    }

    /// <summary>
    /// Turns a manufacturer's error code into the common fault with that manufacturer's table.
    /// A code missing from the table stays Unknown and is kept in the message, never guessed.
    /// </summary>
    public static FiscalException Translate(IDictionary<string, FiscalFault> table, string deviceCode, string deviceText)
    {
        FiscalFault fault;
        if (deviceCode == null || table == null || !table.TryGetValue(deviceCode, out fault)) fault = FiscalFault.Unknown;
        var message = Message(fault) + (fault == FiscalFault.Unknown ? " (" + (deviceCode ?? "kod yok") + (string.IsNullOrEmpty(deviceText) ? "" : ": " + deviceText) + ")" : "");
        return new FiscalException(fault, message, deviceCode);
    }
}

internal sealed class FiscalItem
{
    public string Name;
    /// <summary>Thousandths of a unit: 1000 is one piece.</summary>
    public long Quantity;
    public long UnitPrice;
    /// <summary>Net line amount in kuruş as the ticket has it.</summary>
    public long Amount;
    /// <summary>Whole percent.</summary>
    public int VatRate;
    public int Department;
}

internal sealed class FiscalTender
{
    public FiscalPayment Type;
    public long Amount;
}

internal sealed class FiscalStatus
{
    public bool Ready { get; set; }
    public bool ReceiptOpen { get; set; }
    public string LastReceipt { get; set; }
    public string LastZ { get; set; }
}

internal sealed class FiscalReceipt
{
    public string Number { get; set; }
    public string ZNumber { get; set; }
    public long Total { get; set; }
}

internal sealed class FiscalReport
{
    public bool Z { get; set; }
    public string Number { get; set; }
    public long Total { get; set; }
}

internal sealed class FiscalDeviceSettings
{
    public string Id, Name, Brand, Model, Serial, Registration, Connection, Host;
    public int Port;

    public static FiscalDeviceSettings From(object raw)
    {
        var id = Json.Text(raw, "id");
        if (id == null || !Regex.IsMatch(id, @"\A[A-Za-z0-9-]{1,64}\z")) return null;
        var port = Json.Number(raw, "port");
        return new FiscalDeviceSettings {
            Id = id, Name = Json.Text(raw, "name") ?? id, Brand = Json.Text(raw, "brand") ?? "", Model = Json.Text(raw, "model") ?? "",
            Serial = Json.Text(raw, "serial") ?? "", Registration = Json.Text(raw, "registration") ?? "",
            Connection = Json.Text(raw, "connection") ?? "", Host = Json.Text(raw, "host"),
            Port = port != null && port >= 1 && port <= 65535 ? (int)port.Value : 0,
        };
    }

    public string Key { get { return string.Join("|", Brand, Serial, Connection, Host ?? "", Port.ToString()); } }
}

/// <summary>
/// One fiscal device (ÖKC) as the till sees it. Calls block and are made one at a time by FiscalWorker.
/// Errors are FiscalException with the common fault; a manufacturer's codes are translated with
/// FiscalFaults.Translate. Amounts are kuruş.
/// </summary>
internal interface IFiscalDevice
{
    string Brand { get; }
    FiscalLinkState State { get; }
    string StateMessage { get; }
    /// <summary>Opens the link to the device (and the pairing session where the protocol has one).</summary>
    void Connect();
    FiscalStatus Status();
    void Begin();
    void Item(FiscalItem item);
    void Discount(long amount, string note);
    /// <summary>The device's own running total of the open receipt.</summary>
    long Subtotal();
    void Pay(FiscalTender tender);
    FiscalReceipt Close();
    /// <summary>Cancels the open receipt; does nothing when none is open.</summary>
    void Cancel();
    /// <summary>The last closed receipt, or null when the device has none.</summary>
    FiscalReceipt LastReceipt();
    FiscalReport Report(bool z);
}

/// <summary>
/// Common body of the manufacturer drivers. Until a library is plugged in every call fails with
/// NotInstalled; nothing here talks to a device, and no protocol detail is assumed.
/// </summary>
internal abstract class Gmp3VendorDevice : IFiscalDevice
{
    private static readonly Dictionary<string, FiscalFault> None = new Dictionary<string, FiscalFault>();
    protected readonly FiscalDeviceSettings Settings;

    protected Gmp3VendorDevice(FiscalDeviceSettings settings) { Settings = settings; }

    public abstract string Brand { get; }
    /// <summary>Manufacturer error code → common fault. Filled from the manufacturer's error list; empty until then.</summary>
    protected virtual IDictionary<string, FiscalFault> Codes { get { return None; } }
    public virtual FiscalLinkState State { get { return FiscalLinkState.NotInstalled; } }
    public virtual string StateMessage { get { return Brand + " üretici kütüphanesi takılı değil. Entegratör başvurusu onaylanınca takılacak."; } }

    protected FiscalException Missing() { return new FiscalException(FiscalFault.NotInstalled, StateMessage); }

    public virtual void Connect() { throw Missing(); }
    public virtual FiscalStatus Status() { throw Missing(); }
    public virtual void Begin() { throw Missing(); }
    public virtual void Item(FiscalItem item) { throw Missing(); }
    public virtual void Discount(long amount, string note) { throw Missing(); }
    public virtual long Subtotal() { throw Missing(); }
    public virtual void Pay(FiscalTender tender) { throw Missing(); }
    public virtual FiscalReceipt Close() { throw Missing(); }
    public virtual void Cancel() { throw Missing(); }
    public virtual FiscalReceipt LastReceipt() { throw Missing(); }
    public virtual FiscalReport Report(bool z) { throw Missing(); }
}

/// <summary>
/// GMP3-TAKMA-NOKTASI (Hugin). Hugin'in onaylı entegratöre verdiği kütüphane bu sınıfın gövdesine
/// takılır: Gmp3VendorDevice'ın yöntemleri burada geçersiz kılınır, State "Connected" döner, Codes
/// Hugin'in hata listesinden doldurulur. Bağlantı, eşleşme, şifreleme ve bayt düzeni kütüphanenin
/// işidir; burada hiçbiri varsayılmadı. Yapılacaklar docs/pos-yazarkasa.md §6.6.
/// </summary>
internal sealed class HuginGmp3Device : Gmp3VendorDevice
{
    public HuginGmp3Device(FiscalDeviceSettings settings) : base(settings) { }
    public override string Brand { get { return "Hugin"; } }
}

/// <summary>
/// GMP3-TAKMA-NOKTASI (Ingenico). Ingenico'nun onaylı entegratöre verdiği kütüphane bu sınıfın
/// gövdesine takılır; kurallar HuginGmp3Device'takiyle aynı. Yapılacaklar docs/pos-yazarkasa.md §6.6.
/// </summary>
internal sealed class IngenicoGmp3Device : Gmp3VendorDevice
{
    public IngenicoGmp3Device(FiscalDeviceSettings settings) : base(settings) { }
    public override string Brand { get { return "Ingenico"; } }
}

internal static class FiscalDevices
{
    /// <summary>The driver for a device the panel assigned to this till; null for an unsupported brand.</summary>
    public static IFiscalDevice Create(FiscalDeviceSettings settings)
    {
        switch (settings.Brand) {
            case "Hugin": return new HuginGmp3Device(settings);
            case "Ingenico": return new IngenicoGmp3Device(settings);
            default: return null;
        }
    }
}

/// <summary>A sale order from the panel, checked before anything reaches the device.</summary>
internal sealed class FiscalOrder
{
    public string Id, DeviceId;
    public long Amount;
    public readonly List<FiscalItem> Items = new List<FiscalItem>();
    public readonly List<KeyValuePair<string, long>> Discounts = new List<KeyValuePair<string, long>>();
    public readonly List<FiscalTender> Payments = new List<FiscalTender>();
    /// <summary>Why the order cannot go to the device; null when it can.</summary>
    public string Problem;

    /// <summary>A whole number in range; JSON numbers arrive as double and must have no fraction.</summary>
    private static bool Whole(object value, long min, long max, out long result)
    {
        result = 0;
        if (!(value is double)) return false;
        var d = (double)value;
        if (double.IsNaN(d) || d < min || d > max || Math.Floor(d) != d) return false;
        result = (long)d;
        return true;
    }

    public static FiscalOrder From(object raw)
    {
        var payload = Json.Get(raw, "payload");
        var order = new FiscalOrder { Id = Json.Text(raw, "number") ?? Json.Text(payload, "orderId"), DeviceId = Json.Text(raw, "deviceId") ?? Json.Text(payload, "deviceId") };
        if (order.Id == null || !Regex.IsMatch(order.Id, @"\A[A-Za-z0-9_-]{1,80}\z")) { order.Id = null; order.Problem = "Emir kimliği geçersiz."; return order; }
        order.Problem = Check(order, payload);
        return order;
    }

    private static string Check(FiscalOrder order, object payload)
    {
        long n;
        if (!Whole(Json.Get(payload, "amount"), 0, 100000000000L, out n)) return "Emir tutarı kuruş tamsayısı değil.";
        order.Amount = n;
        var lines = Json.Array(Json.Get(payload, "lines"));
        if (lines == null || lines.Count == 0 || lines.Count > 500) return "Fişe yazılacak satır yok.";
        foreach (var line in lines) {
            var name = (Json.Text(line, "name") ?? "").Trim();
            long quantity, unit, amount, vat, department;
            if (name.Length == 0) return "Satır adı boş.";
            if (!Whole(Json.Get(line, "quantity"), 1, 1000000, out quantity) || !Whole(Json.Get(line, "unitPrice"), 0, 10000000000L, out unit) ||
                !Whole(Json.Get(line, "amount"), 0, 100000000000L, out amount)) return name + ": miktar ya da tutar tamsayı değil.";
            if (!Whole(Json.Get(line, "vatRate"), 0, 100, out vat)) return name + ": KDV oranı tam yüzde değil.";
            if (!Whole(Json.Get(line, "department"), 1, 9999, out department)) return name + ": departman yok.";
            order.Items.Add(new FiscalItem { Name = name.Length > 60 ? name.Substring(0, 60) : name, Quantity = quantity, UnitPrice = unit, Amount = amount, VatRate = (int)vat, Department = (int)department });
        }
        foreach (var discount in Json.Array(Json.Get(payload, "discounts")) ?? new List<object>()) {
            if (!Whole(Json.Get(discount, "amount"), 0, 100000000000L, out n)) return "İndirim tutarı tamsayı değil.";
            order.Discounts.Add(new KeyValuePair<string, long>(Json.Text(discount, "note") ?? "", n));
        }
        var payments = Json.Array(Json.Get(payload, "payments"));
        if (payments == null || payments.Count == 0 || payments.Count > 50) return "Ödeme yok.";
        foreach (var payment in payments) {
            FiscalPayment type;
            switch (Json.Text(payment, "type")) {
                case "CASH": type = FiscalPayment.Cash; break;
                case "CARD": type = FiscalPayment.Card; break;
                case "OTHER": type = FiscalPayment.Other; break;
                default: return "Ödeme türü tanınmadı.";
            }
            if (!Whole(Json.Get(payment, "amount"), 0, 100000000000L, out n)) return "Ödeme tutarı tamsayı değil.";
            order.Payments.Add(new FiscalTender { Type = type, Amount = n });
        }
        if (order.Items.Sum(i => i.Amount) - order.Discounts.Sum(d => d.Value) != order.Amount) return "Satırlar emir tutarını tutmuyor.";
        if (order.Payments.Sum(p => p.Amount) != order.Amount) return "Ödemeler emir tutarını tutmuyor.";
        return null;
    }
}

internal sealed class FiscalEntry
{
    public const string Started = "STARTED", Uncertain = "UNCERTAIN", Done = "DONE", Failed = "FAILED", Unknown = "UNKNOWN";
    public string Id, State, BeforeReceipt, BeforeZ, ReceiptNo, ZNo, Code, Message;
    public long Amount, Total;
    public bool Reported, Recovered;

    /// <summary>DONE, FAILED and UNKNOWN are final: the order is never sent to the device again.</summary>
    public bool Final { get { return State == Done || State == Failed || State == Unknown; } }

    public FiscalEntry Copy() { return (FiscalEntry)MemberwiseClone(); }

    public Dictionary<string, object> ToJson()
    {
        var o = new Dictionary<string, object> { { "id", Id }, { "state", State }, { "amount", (double)Amount }, { "total", (double)Total },
            { "reported", Reported }, { "recovered", Recovered } };
        foreach (var pair in new[] { new KeyValuePair<string, string>("beforeReceipt", BeforeReceipt), new KeyValuePair<string, string>("beforeZ", BeforeZ),
            new KeyValuePair<string, string>("receiptNo", ReceiptNo), new KeyValuePair<string, string>("zNo", ZNo),
            new KeyValuePair<string, string>("code", Code), new KeyValuePair<string, string>("message", Message) })
            if (pair.Value != null) o[pair.Key] = pair.Value;
        return o;
    }

    public static FiscalEntry From(object raw)
    {
        var id = Json.Text(raw, "id");
        var state = Json.Text(raw, "state");
        if (id == null || state == null) throw new FormatException("Mali kayıt satırı eksik.");
        return new FiscalEntry {
            Id = id, State = state, BeforeReceipt = Json.Text(raw, "beforeReceipt"), BeforeZ = Json.Text(raw, "beforeZ"),
            ReceiptNo = Json.Text(raw, "receiptNo"), ZNo = Json.Text(raw, "zNo"), Code = Json.Text(raw, "code"), Message = Json.Text(raw, "message"),
            Amount = (long)(Json.Number(raw, "amount") ?? 0), Total = (long)(Json.Number(raw, "total") ?? 0),
            Reported = Json.True(raw, "reported"), Recovered = Json.True(raw, "recovered"),
        };
    }
}

/// <summary>
/// The per-device record of orders, one JSON line per change, the last line for an order wins.
/// Written and flushed to disk before the device is told anything. A torn last line (power cut
/// while writing) is ignored; any other unreadable line blocks the device, as a lost record could
/// mean a second receipt.
/// </summary>
internal sealed class FiscalJournal
{
    private readonly string path;
    private readonly Dictionary<string, FiscalEntry> entries = new Dictionary<string, FiscalEntry>(StringComparer.Ordinal);
    private readonly List<string> order = new List<string>();
    public bool Unreadable { get; private set; }

    public FiscalJournal(string path)
    {
        this.path = path;
        try {
            if (Directory.Exists(path)) { Unreadable = true; return; }
            if (!File.Exists(path)) return;
            var text = File.ReadAllText(path, Encoding.UTF8);
            var cut = text.LastIndexOf('\n') + 1;
            if (cut < text.Length) {
                // Drop the torn tail so the next line starts clean.
                using (var file = new FileStream(path, FileMode.Open, FileAccess.Write, FileShare.Read)) {
                    file.SetLength(Encoding.UTF8.GetByteCount(text.Substring(0, cut)));
                    file.Flush(true);
                }
            }
            var lines = text.Split('\n');
            // The part after the last newline was never completed.
            for (var i = 0; i < lines.Length - 1; i++) {
                if (lines[i].Length == 0) continue;
                Remember(FiscalEntry.From(Json.Parse(lines[i])));
            }
        } catch (Exception) {
            Unreadable = true;
        }
    }

    private void Remember(FiscalEntry e)
    {
        if (!entries.ContainsKey(e.Id)) order.Add(e.Id);
        entries[e.Id] = e;
    }

    public FiscalEntry Get(string id) { lock (entries) { FiscalEntry e; return entries.TryGetValue(id, out e) ? e.Copy() : null; } }

    public List<FiscalEntry> All() { lock (entries) return order.Select(id => entries[id].Copy()).ToList(); }

    public void Save(FiscalEntry e)
    {
        if (Unreadable) throw new IOException("Mali kayıt okunamadı.");
        lock (entries) {
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            using (var file = new FileStream(path, FileMode.Append, FileAccess.Write, FileShare.Read)) {
                var bytes = Encoding.UTF8.GetBytes(Json.Write(e.ToJson()) + "\n");
                file.Write(bytes, 0, bytes.Length);
                file.Flush(true);
            }
            Remember(e.Copy());
        }
    }
}

/// <summary>What became of an order: DONE, FAILED or UNKNOWN (also BLOCKED: not tried, not reported).</summary>
internal sealed class FiscalOutcome
{
    public string OrderId, Status, ReceiptNo, ZNo, Code, Message;
    public long Amount;
    public bool Recovered, Duplicate;

    public static FiscalOutcome Of(FiscalEntry e)
    {
        return new FiscalOutcome { OrderId = e.Id, Status = e.State == FiscalEntry.Done ? "DONE" : e.State == FiscalEntry.Failed ? "FAILED" : "UNKNOWN",
            ReceiptNo = e.ReceiptNo, ZNo = e.ZNo, Code = e.Code, Message = e.Message, Amount = e.Total, Recovered = e.Recovered };
    }

    public Dictionary<string, object> Body()
    {
        var body = new Dictionary<string, object> { { "status", Status } };
        if (Status == "DONE") {
            body["amount"] = (double)Amount;
            if (ReceiptNo != null) body["receiptNo"] = ReceiptNo.Length > 40 ? ReceiptNo.Substring(0, 40) : ReceiptNo;
            if (ZNo != null) body["zNo"] = ZNo.Length > 40 ? ZNo.Substring(0, 40) : ZNo;
        }
        if (Code != null) body["code"] = Code;
        if (Message != null) body["message"] = Message.Length > 300 ? Message.Substring(0, 300) : Message;
        if (Recovered) body["recovered"] = true;
        return body;
    }
}

/// <summary>
/// Applies orders to one device, one receipt at a time. Rules:
///  - an order already final in the journal is never sent again (same order twice: one receipt);
///  - the journal says "started" before the first command; no answer means "uncertain";
///  - before printing again, and before any later order, the device is asked for its last receipt;
///  - a device total that differs from the ticket by a kuruş cancels the receipt before closing;
///  - a receipt left open (crash, cable) is cancelled when the till starts and the order reported.
/// </summary>
internal sealed class FiscalWorker
{
    private readonly object gate = new object();
    private readonly FiscalJournal journal;
    private readonly Action<string> log;
    public readonly IFiscalDevice Device;

    public FiscalWorker(IFiscalDevice device, FiscalJournal journal, Action<string> log)
    {
        Device = device;
        this.journal = journal;
        this.log = log ?? (_ => { });
    }

    public FiscalJournal Journal { get { return journal; } }

    private static FiscalOutcome Blocked()
    {
        return new FiscalOutcome { Status = "BLOCKED", Code = "JOURNAL", Message = "Mali kayıt okunamadı. Çift fişi önlemek için yazar kasa durduruldu." };
    }

    private void Ensure()
    {
        if (Device.State != FiscalLinkState.Connected) Device.Connect();
    }

    private FiscalOutcome Finish(FiscalEntry e)
    {
        // A changed outcome has to reach the panel again.
        e.Reported = false;
        journal.Save(e);
        var outcome = FiscalOutcome.Of(e);
        if (e.State != FiscalEntry.Done) log("Mali fiş " + e.Id + ": " + outcome.Status + " " + (e.Code ?? "") + " " + (e.Message ?? ""));
        return outcome;
    }

    private FiscalOutcome Fail(FiscalEntry e, string code, string message)
    {
        e.State = FiscalEntry.Failed;
        e.Code = code;
        e.Message = message;
        return Finish(e);
    }

    private void CancelQuietly()
    {
        try { Device.Cancel(); } catch (FiscalException e) { log("Açık fiş iptal edilemedi: " + e.Message); }
    }

    /// <summary>
    /// Asks the device what became of an order that got no answer. Returns DONE when the last receipt is
    /// new and has the order's total, UNKNOWN when the device cannot be asked or the last receipt does not
    /// fit, and null when no receipt was issued (an open receipt is cancelled first).
    /// </summary>
    private FiscalOutcome Resolve(FiscalEntry e)
    {
        FiscalStatus status;
        FiscalReceipt last;
        try {
            Ensure();
            status = Device.Status();
            last = Device.LastReceipt();
        } catch (FiscalException x) {
            e.State = FiscalEntry.Uncertain;
            e.Message = "Fişin kesilip kesilmediği cihaza sorulamadı: " + x.Message;
            e.Code = e.Code ?? x.Code;
            return Finish(e);
        }
        var changed = last != null && (last.Number != e.BeforeReceipt || last.ZNumber != e.BeforeZ);
        if (changed && last.Total == e.Amount) {
            e.State = FiscalEntry.Done;
            e.ReceiptNo = last.Number;
            e.ZNo = last.ZNumber;
            e.Total = last.Total;
            e.Recovered = true;
            e.Code = null;
            e.Message = "Yanıt alınamamıştı; cihazdaki son fiş bu emre ait.";
            log("Mali fiş " + e.Id + ": belirsiz sonuç cihazdan doğrulandı, fiş " + last.Number + ".");
            return Finish(e);
        }
        if (changed) {
            e.State = FiscalEntry.Unknown;
            e.Code = "LAST_RECEIPT_MISMATCH";
            e.Message = "Cihazdaki son fiş (" + last.Number + ", " + last.Total + " kuruş) bu emirle tutmuyor. Cihazı elle denetleyin.";
            return Finish(e);
        }
        if (status.ReceiptOpen) {
            try {
                Device.Cancel();
            } catch (FiscalException x) {
                e.State = FiscalEntry.Uncertain;
                e.Message = "Cihazda açık kalan fiş iptal edilemedi: " + x.Message;
                return Finish(e);
            }
            log("Mali fiş " + e.Id + ": cihazda yarım kalan fiş iptal edildi.");
        }
        return null;
    }

    /// <summary>Settles an unfinished order without printing it: DONE, UNKNOWN, or FAILED (no receipt).</summary>
    private FiscalOutcome Settle(FiscalEntry e)
    {
        var r = Resolve(e);
        if (r != null) return r;
        e.Recovered = true;
        return Fail(e, "NOT_ISSUED", "Fiş kesilmedi; yarım kalan işlem iptal edildi. Adisyonu yeniden eşleyin.");
    }

    /// <summary>On start: settles every order the journal left unfinished and cancels a receipt left open on the device.</summary>
    public List<FiscalOutcome> Recover()
    {
        lock (gate) {
            var done = new List<FiscalOutcome>();
            if (journal.Unreadable) return done;
            foreach (var e in journal.All().Where(x => !x.Final)) done.Add(Settle(e));
            if (done.Any(o => o.Status == "UNKNOWN" && o.Code != "LAST_RECEIPT_MISMATCH")) return done;
            try {
                Ensure();
                if (Device.Status().ReceiptOpen) {
                    Device.Cancel();
                    log("Yazar kasada kayıtsız yarım fiş vardı; iptal edildi.");
                }
            } catch (FiscalException x) {
                log("Yazar kasa açılışta denetlenemedi: " + x.Message);
            }
            return done;
        }
    }

    public FiscalOutcome Submit(FiscalOrder order)
    {
        lock (gate) {
            if (journal.Unreadable) return Blocked();
            if (order.Id == null) return new FiscalOutcome { Status = "FAILED", Code = "INVALID_ORDER", Message = order.Problem };
            var e = journal.Get(order.Id);
            if (e != null && e.Final) {
                var again = FiscalOutcome.Of(e);
                again.Duplicate = true;
                log("Mali fiş " + order.Id + " daha önce işlendi (" + again.Status + "); yeniden gönderilmedi.");
                return again;
            }
            // An earlier unsettled order is checked against the device's last receipt; a new receipt would change it.
            foreach (var other in journal.All().Where(x => !x.Final && x.Id != order.Id)) {
                Settle(other);
                if (journal.Get(other.Id).State == FiscalEntry.Uncertain)
                    return Fail(new FiscalEntry { Id = order.Id, Amount = order.Amount }, "PREVIOUS_UNCERTAIN",
                        "Önceki fişin durumu cihaza sorulamadı; bu fiş basılmadı.");
            }
            var recovered = false;
            if (e != null) {
                var known = Resolve(e);
                if (known != null) return known;
                recovered = true;
            }
            if (order.Problem != null)
                return Fail(new FiscalEntry { Id = order.Id, Amount = order.Amount, Recovered = recovered }, "INVALID_ORDER", order.Problem);
            return Print(order, recovered);
        }
    }

    private FiscalOutcome Print(FiscalOrder order, bool recovered)
    {
        var e = new FiscalEntry { Id = order.Id, Amount = order.Amount, Recovered = recovered };
        FiscalStatus before;
        try {
            Ensure();
            before = Device.Status();
            if (before.ReceiptOpen) {
                Device.Cancel();
                e.Recovered = true;
                log("Yazar kasada yarım kalmış fiş iptal edildi.");
                before = Device.Status();
            }
        } catch (FiscalException x) {
            return Fail(e, x.Code, x.Message);
        }
        e.State = FiscalEntry.Started;
        e.BeforeReceipt = before.LastReceipt;
        e.BeforeZ = before.LastZ;
        // From here a lost answer must not lead to a second receipt.
        journal.Save(e);
        try {
            Device.Begin();
            foreach (var item in order.Items) Device.Item(item);
            foreach (var discount in order.Discounts) Device.Discount(discount.Value, discount.Key);
            var subtotal = Device.Subtotal();
            if (subtotal != order.Amount) {
                CancelQuietly();
                return Fail(e, "TOTAL_MISMATCH", "Yazar kasa toplamı adisyonla tutmuyor (" + subtotal + " / " + order.Amount + " kuruş). Fiş kapatılmadan iptal edildi.");
            }
            foreach (var payment in order.Payments) Device.Pay(payment);
        } catch (FiscalException x) {
            if (x.Uncertain) return Unsure(e, x);
            CancelQuietly();
            return Fail(e, x.Code, x.Message);
        }
        FiscalReceipt receipt;
        try {
            receipt = Device.Close();
        } catch (FiscalException x) {
            // A device that fails while closing may still have written the receipt to fiscal memory.
            return Unsure(e, x);
        }
        e.State = FiscalEntry.Done;
        e.ReceiptNo = receipt.Number;
        e.ZNo = receipt.ZNumber;
        e.Total = receipt.Total;
        return Finish(e);
    }

    private FiscalOutcome Unsure(FiscalEntry e, FiscalException x)
    {
        e.State = FiscalEntry.Uncertain;
        e.Code = x.Code;
        e.Message = x.Message;
        e.Reported = false;
        journal.Save(e);
        log("Mali fiş " + e.Id + ": yanıt alınamadı (" + x.Code + "); cihazdan son fiş soruluyor.");
        var known = Resolve(e);
        if (known != null) return known;
        return Fail(e, x.Code, x.Message + " Fiş kesilmedi.");
    }

    /// <summary>X (z false) or Z report, between receipts.</summary>
    public FiscalReport Report(bool z)
    {
        lock (gate) {
            if (journal.Unreadable) throw new FiscalException(FiscalFault.Rejected, Blocked().Message);
            if (journal.All().Any(x => !x.Final)) throw new FiscalException(FiscalFault.ReceiptOpen, "Sonucu belirsiz fiş var; önce onu çözün.");
            Ensure();
            if (Device.Status().ReceiptOpen) throw new FiscalException(FiscalFault.ReceiptOpen, null);
            return Device.Report(z);
        }
    }
}

/// <summary>
/// Joins the till's devices to the panel through the bridge: asks for orders (reporting each device's
/// state), runs them on the device's worker and sends the results. A result stays in the journal as
/// unreported until the panel accepts it.
/// </summary>
internal sealed class FiscalHost
{
    private sealed class Lane
    {
        public FiscalDeviceSettings Settings;
        public FiscalWorker Worker;
        public bool Recovered;
    }

    private readonly IBridgeLink link;
    private readonly Func<FiscalDeviceSettings, IFiscalDevice> factory;
    private readonly string folder;
    private readonly Action<string> log;
    private readonly Dictionary<string, Lane> lanes = new Dictionary<string, Lane>(StringComparer.Ordinal);
    private readonly SemaphoreSlim wake = new SemaphoreSlim(0, 1);
    public int PollEveryMs = 15000;
    public bool Enabled { get; private set; }

    public FiscalHost(IBridgeLink link, Func<FiscalDeviceSettings, IFiscalDevice> factory, string folder, Action<string> log)
    {
        this.link = link;
        this.factory = factory;
        this.folder = folder;
        this.log = log ?? (_ => { });
    }

    public void Wake()
    {
        try { wake.Release(); } catch (SemaphoreFullException) { }
    }

    private static string Name(FiscalLinkState state)
    {
        switch (state) {
            case FiscalLinkState.NotInstalled: return "NOT_INSTALLED";
            case FiscalLinkState.Disconnected: return "DISCONNECTED";
            case FiscalLinkState.Connected: return "CONNECTED";
            default: return "ERROR";
        }
    }

    private static Dictionary<string, object> StateOf(Lane lane)
    {
        string state, message;
        if (lane.Worker == null) { state = "UNSUPPORTED"; message = "Bu marka kasaya bağlanamaz: " + lane.Settings.Brand; }
        else if (lane.Worker.Journal.Unreadable) { state = "ERROR"; message = "Mali kayıt okunamadı. Çift fişi önlemek için yazar kasa durduruldu."; }
        else { state = Name(lane.Worker.Device.State); message = lane.Worker.Device.StateMessage; }
        var o = new Dictionary<string, object> { { "id", lane.Settings.Id }, { "state", state } };
        if (message != null) o["message"] = message.Length > 300 ? message.Substring(0, 300) : message;
        return o;
    }

    /// <summary>Entries for `capabilities.ecr` in the bridge hello.</summary>
    public List<object> Report()
    {
        lock (lanes) return lanes.Values.Select(l => {
            var s = StateOf(l);
            s["serial"] = l.Settings.Serial;
            s["brand"] = l.Settings.Brand;
            s["protocol"] = "GMP3_LOCAL";
            return (object)s;
        }).ToList();
    }

    public async Task Run(CancellationToken stop)
    {
        while (!stop.IsCancellationRequested) {
            try {
                await Cycle(stop).ConfigureAwait(false);
            } catch (OperationCanceledException) {
                return;
            } catch (Exception e) {
                log("Yazar kasa emirleri alınamadı: " + e.Message);
            }
            try { await wake.WaitAsync(PollEveryMs, stop).ConfigureAwait(false); } catch (OperationCanceledException) { return; }
        }
    }

    private void Configure(List<object> devices)
    {
        var wanted = (devices ?? new List<object>()).Select(FiscalDeviceSettings.From).Where(s => s != null).ToList();
        lock (lanes) {
            foreach (var id in lanes.Keys.Where(id => wanted.All(w => w.Id != id)).ToList()) lanes.Remove(id);
            foreach (var s in wanted) {
                Lane lane;
                if (lanes.TryGetValue(s.Id, out lane) && lane.Settings.Key == s.Key) continue;
                var device = factory(s);
                lanes[s.Id] = new Lane {
                    Settings = s,
                    Worker = device == null ? null : new FiscalWorker(device, new FiscalJournal(Path.Combine(folder, s.Id + ".jsonl")), log),
                };
            }
        }
    }

    private List<Lane> Lanes() { lock (lanes) return lanes.Values.ToList(); }

    /// <summary>One round: report states, take orders, run them, send results.</summary>
    public async Task Cycle(CancellationToken stop)
    {
        // Reconnects and start-up recovery talk to the device, so they stay off the caller's thread.
        await Task.Run(() => {
            foreach (var lane in Lanes().Where(l => l.Worker != null)) {
                if (lane.Worker.Device.State == FiscalLinkState.Disconnected) try { lane.Worker.Device.Connect(); } catch (FiscalException) { }
                // At start, and whenever an order is still unsettled, ask the device as soon as it answers.
                var pending = !lane.Worker.Journal.Unreadable && lane.Worker.Journal.All().Any(x => !x.Final);
                if ((!lane.Recovered || pending) && lane.Worker.Device.State == FiscalLinkState.Connected) {
                    lane.Worker.Recover();
                    lane.Recovered = true;
                }
            }
        }).ConfigureAwait(false);
        var reply = await link.Send("POST", "/fiscal/poll", new Dictionary<string, object> {
            { "devices", Lanes().Select(l => (object)StateOf(l)).ToList() },
        }, 15000, stop).ConfigureAwait(false);
        if (reply.Status != 200) throw new IOException("Panel yazar kasa emirlerini vermedi (" + reply.Status + ").");
        Enabled = Json.True(reply.Body, "enabled");
        Configure(Json.Array(Json.Get(reply.Body, "devices")));
        await Flush(stop).ConfigureAwait(false);
        foreach (var raw in Json.Array(Json.Get(reply.Body, "orders")) ?? new List<object>()) {
            var order = FiscalOrder.From(raw);
            Lane lane;
            lock (lanes) lanes.TryGetValue(order.DeviceId ?? "", out lane);
            if (lane == null || lane.Worker == null || order.Id == null) {
                if (order.Id != null && lane != null) await Send(order.Id, new FiscalOutcome { Status = "FAILED", Code = "UNSUPPORTED",
                    Message = "Bu marka kasaya bağlanamaz: " + lane.Settings.Brand }, null, stop).ConfigureAwait(false);
                continue;
            }
            var worker = lane.Worker;
            var outcome = await Task.Run(() => worker.Submit(order)).ConfigureAwait(false);
            if (outcome.Status == "BLOCKED") continue;
            await Send(order.Id, outcome, worker.Journal, stop).ConfigureAwait(false);
        }
        await Flush(stop).ConfigureAwait(false);
    }

    /// <summary>Sends results the panel has not accepted yet (after a lost connection or a restart).</summary>
    private async Task Flush(CancellationToken stop)
    {
        foreach (var lane in Lanes().Where(l => l.Worker != null && !l.Worker.Journal.Unreadable))
            foreach (var e in lane.Worker.Journal.All().Where(x => !x.Reported && (x.Final || x.State == FiscalEntry.Uncertain)))
                if (!await Send(e.Id, FiscalOutcome.Of(e), lane.Worker.Journal, stop).ConfigureAwait(false)) return;
    }

    private async Task<bool> Send(string id, FiscalOutcome outcome, FiscalJournal journal, CancellationToken stop)
    {
        BridgeReply reply;
        try {
            reply = await link.Send("POST", "/fiscal/orders/" + Uri.EscapeDataString(id) + "/result", outcome.Body(), 15000, stop).ConfigureAwait(false);
        } catch (IOException x) {
            log("Yazar kasa sonucu gönderilemedi (" + id + "): " + x.Message);
            return false;
        }
        // A 404 or 400 will not change on retry: the panel has no such order or refuses the body.
        var settled = reply.Status == 200 || reply.Status == 404 || reply.Status == 400 && Json.Text(reply.Body, "code") != "POS_BRIDGE_HELLO_REQUIRED";
        if (!settled) return false;
        if (reply.Status != 200) log("Yazar kasa sonucu panelce reddedildi (" + id + ", " + reply.Status + ").");
        var e = journal == null ? null : journal.Get(id);
        // An uncertain entry is reported, then reported again once it is settled.
        if (e != null && !e.Reported && FiscalOutcome.Of(e).Status == outcome.Status) {
            e.Reported = true;
            journal.Save(e);
        }
        return true;
    }
}
