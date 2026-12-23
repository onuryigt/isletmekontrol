import { DEFAULT_METHODS } from '../pos/payment-methods.service';
import { MENU, PAYMENT_LABELS } from './demo-data';
import { demoInternals } from './demo-seed';

describe('Demo mesai çıkışı', () => {
  const { demoClockOut } = demoInternals;
  const endAt = new Date('2026-12-14T19:00:00+03:00');

  it('vardiya bitse de gelecekteki çıkışı yazmaz', () => {
    const now = Date.parse('2026-12-14T19:01:00+03:00');
    expect(demoClockOut(endAt, 22, now)).toBeNull();
    expect(demoClockOut(endAt, 2, now)).toBeNull();
  });

  it('çıkış anı geldiğinde gecikmeyi, erken çıkışta gerçek saati korur', () => {
    const now = Date.parse('2026-12-14T19:22:00+03:00');
    expect(demoClockOut(endAt, 22, now)).toEqual(new Date('2026-12-14T16:22:00Z'));
    expect(demoClockOut(endAt, -4, now)).toEqual(new Date('2026-12-14T15:56:00Z'));
  });
});

describe('Demo ödeme adları', () => {
  it('nakit ve kart, satış ekranının hazır yöntemleriyle aynı addadır; raporda iki satır olmaz', () => {
    const name = (kind: string) => DEFAULT_METHODS.find((m) => m.kind === kind)?.name;
    expect([PAYMENT_LABELS.cash, PAYMENT_LABELS.card]).toEqual([name('CASH'), name('CARD')]);
  });
});

describe('Demo satış fişleri', () => {
  const { planSales, rng, addDays, localDay } = demoInternals;
  const sell = (now: Date, days: number, scale: number, seed = 20261213) => {
    const today = localDay(now);
    return planSales({ plan: [], r: rng(seed), scale, start: addDays(today, -days), today, nowMs: now.getTime() });
  };
  /** Uygulamanın satış ekranına önereceği ürünler: iptal ve iade sayılmaz. */
  const soldNames = ({ sales }: ReturnType<typeof sell>) =>
    new Set([...sales.values()].flat().filter((s) => s.type === 'SALE' && s.status === 'COMPLETED').flatMap((s) => s.items.map((i: { name: string }) => i.name)));

  it('az fişli kurulumda da hangi gün ve saatte kurulursa kurulsun menüdeki her ürün satılmıştır', () => {
    const missing: string[] = [];
    for (let h = 0; h < 7 * 24; h++) {
      const now = new Date(Date.parse('2026-12-21T00:13:30Z') + h * 3_600_000);
      const names = soldNames(sell(now, 3, 0.05));
      for (const m of MENU) if (!names.has(m.name)) missing.push(`${now.toISOString()} ${m.name}`);
    }
    expect(missing).toEqual([]);
  });

  it('eklenen fişler gün özetine girer, numarası ve kimliği yinelenmez, geleceğe yazılmaz', () => {
    const now = new Date('2026-12-22T00:13:30Z');
    for (let seed = 1; seed <= 50; seed++) {
      const { sales, daySales } = sell(now, 1, 0.01, seed);
      for (const [branch, list] of sales) {
        expect(new Set(list.map((s) => s.externalId)).size).toBe(list.length);
        expect(new Set(list.map((s) => s.receiptNo)).size).toBe(list.length);
        expect(list.every((s) => Date.parse(s.soldAt) <= now.getTime())).toBe(true);
        const net = list.filter((s) => s.status === 'COMPLETED').reduce((n, s) => n + s.total, 0);
        const days = [...daySales].filter(([k]) => k.startsWith(`${branch}|`)).reduce((n, [, d]) => n + d.net, 0);
        expect(days).toBeCloseTo(net, 2);
      }
    }
  });
});
