using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

// Fake fiscal device for the checks only; it is not part of the till program (docs/pos-yazarkasa.md §6).

/// <summary>
/// Scriptable fake for the checks. Faults are queued per step; an "acted" fault means the device did the
/// step and only the answer was lost. An Offline fault leaves the device unplugged until Unplugged is cleared.
/// It is a model of the common interface, not of any manufacturer's device.
/// </summary>
internal sealed class FakeFiscalDevice : IFiscalDevice
{
    public enum Step { Connect, Status, Begin, Item, Discount, Subtotal, Pay, Close, Cancel, Last, Report }

    private sealed class Scripted { public Step Step; public FiscalFault Fault; public bool Acted; }
    public sealed class Printed
    {
        public string Number, Z;
        public long Total;
        public readonly List<FiscalItem> Items = new List<FiscalItem>();
        public readonly List<FiscalTender> Payments = new List<FiscalTender>();
        public long Discounts;
    }

    private readonly object gate = new object();
    private readonly List<Scripted> script = new List<Scripted>();
    public readonly List<Printed> Receipts = new List<Printed>();
    public readonly List<string> Calls = new List<string>();
    public readonly HashSet<int> RejectedRates = new HashSet<int>();
    public volatile bool Unplugged;
    public int DelayMs;
    /// <summary>Added to the device's subtotal: a device that rounds differently from the ticket.</summary>
    public long SubtotalSkew;
    public int Cancelled;
    public int MaxInside;
    private int inside, receiptNo, zNo = 1;
    private Printed open;

    public string Brand { get { return "Sahte"; } }
    public FiscalLinkState State { get { return Unplugged ? FiscalLinkState.Disconnected : FiscalLinkState.Connected; } }
    public string StateMessage { get { return Unplugged ? "Sahte yazar kasa bağlı değil." : null; } }
    public bool HasOpenReceipt { get { lock (gate) return open != null; } }

    public FakeFiscalDevice Fail(Step step, FiscalFault fault, bool acted = false)
    {
        lock (gate) script.Add(new Scripted { Step = step, Fault = fault, Acted = acted });
        return this;
    }

    private static string Format(int n) { return n.ToString("D4"); }

    private T Run<T>(Step step, Func<T> body)
    {
        var now = Interlocked.Increment(ref inside);
        try {
            Scripted fault;
            lock (gate) {
                MaxInside = Math.Max(MaxInside, now);
                Calls.Add(step.ToString());
                fault = script.FirstOrDefault(s => s.Step == step);
                if (fault != null) script.Remove(fault);
            }
            if (DelayMs > 0) Thread.Sleep(DelayMs);
            if (Unplugged) throw new FiscalException(FiscalFault.Offline, null);
            if (fault != null && fault.Fault == FiscalFault.Offline) Unplugged = true;
            if (fault != null && !fault.Acted) throw new FiscalException(fault.Fault, null, "SAHTE-" + FiscalFaults.Code(fault.Fault));
            T result;
            lock (gate) result = body();
            if (fault != null) throw new FiscalException(fault.Fault, null, "SAHTE-" + FiscalFaults.Code(fault.Fault));
            return result;
        } finally {
            Interlocked.Decrement(ref inside);
        }
    }

    private void Run(Step step, Action body) { Run(step, () => { body(); return 0; }); }

    private Printed Open()
    {
        if (open == null) throw new FiscalException(FiscalFault.Rejected, "Açık fiş yok.");
        return open;
    }

    private static long Line(FiscalItem item) { return (item.Quantity * item.UnitPrice + 500) / 1000; }
    private long Total(Printed p) { return p.Items.Sum(i => Line(i)) - p.Discounts + SubtotalSkew; }

    public void Connect() { Run(Step.Connect, () => { }); }

    public FiscalStatus Status()
    {
        return Run(Step.Status, () => new FiscalStatus {
            Ready = true, ReceiptOpen = open != null, LastReceipt = receiptNo > 0 ? Format(receiptNo) : null, LastZ = Format(zNo),
        });
    }

    public void Begin()
    {
        Run(Step.Begin, () => {
            if (open != null) throw new FiscalException(FiscalFault.ReceiptOpen, null);
            open = new Printed();
        });
    }

    public void Item(FiscalItem item)
    {
        Run(Step.Item, () => {
            var p = Open();
            if (RejectedRates.Contains(item.VatRate)) throw new FiscalException(FiscalFault.VatRejected, null, "SAHTE-KDV");
            p.Items.Add(item);
        });
    }

    public void Discount(long amount, string note) { Run(Step.Discount, () => { Open().Discounts += amount; }); }

    public long Subtotal() { return Run(Step.Subtotal, () => Total(Open())); }

    public void Pay(FiscalTender tender) { Run(Step.Pay, () => { Open().Payments.Add(tender); }); }

    public FiscalReceipt Close()
    {
        return Run(Step.Close, () => {
            var p = Open();
            var total = Total(p);
            if (p.Payments.Sum(x => x.Amount) < total) throw new FiscalException(FiscalFault.Rejected, "Ödeme fiş toplamını karşılamıyor.");
            receiptNo++;
            p.Number = Format(receiptNo);
            p.Z = Format(zNo);
            p.Total = total;
            Receipts.Add(p);
            open = null;
            return new FiscalReceipt { Number = p.Number, ZNumber = p.Z, Total = total };
        });
    }

    public void Cancel()
    {
        Run(Step.Cancel, () => {
            if (open == null) return;
            open = null;
            Cancelled++;
        });
    }

    public FiscalReceipt LastReceipt()
    {
        return Run(Step.Last, () => {
            var p = Receipts.LastOrDefault();
            return p == null ? null : new FiscalReceipt { Number = p.Number, ZNumber = p.Z, Total = p.Total };
        });
    }

    public FiscalReport Report(bool z)
    {
        return Run(Step.Report, () => {
            if (open != null) throw new FiscalException(FiscalFault.ReceiptOpen, null);
            var number = Format(zNo);
            var total = Receipts.Where(r => r.Z == number).Sum(r => r.Total);
            if (z) { zNo++; receiptNo = 0; }
            return new FiscalReport { Z = z, Number = number, Total = total };
        });
    }
}
