import { nextInvoicePreview } from './next-invoice';
import { pricingFromEnv, quote } from './pricing';

const c = pricingFromEnv({});
const start = new Date('2027-03-01T00:00:00Z');
const end = new Date('2027-04-01T00:00:00Z');
const label = (k: string) => ({ STOCK: 'Stok', FINANCE: 'Finans' })[k] ?? k;
const sub = { branchLimit: 2, period: 'MONTHLY', modules: ['STOCK'], currentPeriodStart: start, currentPeriodEnd: end };
const pay = (kind: string, totalKurus: number, at: string, status = 'SUCCEEDED') => ({ kind, status, totalKurus, createdAt: new Date(at) });

describe('sonraki fatura önizlemesi', () => {
  it('kalemlerin toplamı yenileme tutarına eşit; ek paketler ayrı satır', () => {
    const q = quote(c, 2, 'MONTHLY', ['STOCK']);
    const n = nextInvoicePreview(q, sub, [], label);
    expect(n.lines.map((l) => l.label)).toEqual(['Temel ücret (2 şube)', 'Stok']);
    expect(n.lines.reduce((s, l) => s + l.netKurus, 0)).toBe(q.netKurus);
    expect(n.totalKurus).toBe(q.netKurus + q.taxKurus);
    expect(n.dueAt).toBe(end.toISOString());
    expect(n.changes).toEqual([]);
  });

  it('yıllıkta da kalemler tutarı tutar; bekleyen değişiklikler yazılır', () => {
    const q = quote(c, 3, 'YEARLY', ['FINANCE']);
    const n = nextInvoicePreview(q, sub, [], label);
    expect(n.lines.reduce((s, l) => s + l.netKurus, 0)).toBe(q.netKurus);
    expect(n.changes).toEqual(['Şube sayısı 2 → 3', 'Ödeme dönemi aylık → yıllık', 'Eklenecek paket: Finans', 'Çıkacak paket: Stok']);
  });

  it('önceki abonelik ödemesini ve dönemdeki tek seferlik ödemeleri ayırır', () => {
    const q = quote(c, 2, 'MONTHLY', ['STOCK']);
    const n = nextInvoicePreview(
      q,
      sub,
      [
        pay('NEW', 1000, '2027-02-01T00:00:00Z'),
        pay('RENEWAL', 2000, '2027-03-01T00:00:00Z'),
        pay('RENEWAL', 9999, '2027-03-02T00:00:00Z', 'FAILED'),
        pay('AI_CREDITS', 300, '2027-03-05T00:00:00Z'),
        pay('AI_CREDITS', 700, '2027-02-20T00:00:00Z'),
        pay('UPGRADE', 450, '2027-03-10T00:00:00Z'),
        pay('CARD_UPDATE', 100, '2027-03-11T00:00:00Z'),
      ],
      label,
    );
    expect(n.previousTotalKurus).toBe(2000);
    expect(n.oneOff).toEqual({ aiCreditsKurus: 300, upgradesKurus: 450 });
  });
});
