/** Aynı dönemin KDV'si Satış analizleri, gün defteri ve kasa özetinde aynıdır; kasanın fişe yazdığı KDV esas alınır. */
import request from 'supertest';

import { taxParts } from '../src/sales/receipt-integrity';
import { merkezKit, type MerkezKit } from './merkez-kit';
import { istDayAgo } from './saat-kit';

jest.setTimeout(120_000);

describe('KDV tek hesap', () => {
  const day = istDayAgo(2), other = istDayAgo(3);
  let k: MerkezKit;
  let key: string;

  beforeAll(async () => {
    k = await merkezKit('KDV Hesabı');
    const a = k.api(k.A);
    const source = (await a.post('/sales-sources').send({ businessId: k.A.businessId, name: 'Kasa', kind: 'API' }).expect(201));
    key = (await a.post(`/sales-sources/${source.body.id}/keys`).send({ branchId: k.A.branchId, name: 'Kasa' }).expect(201)).body.key;
    const sale = (n: string, on: string, total: number, taxRate: number | undefined, extra: object = {}) => ({
      externalId: n, receiptNo: n, soldAt: `${on}T12:00:00+03:00`, total, items: [{ name: 'Çay', quantity: 1, unitPrice: total, ...(taxRate === undefined ? {} : { taxRate }) }], ...extra,
    });
    const sales = [
      // ₺20 ve %10: fişteki KDV 1,82; kırkının toplamı 72,80. Toplamdan tek bölmeyle 72,73 çıkardı.
      ...Array.from({ length: 40 }, (_, i) => sale(`T${i}`, day, 20, 10, { taxTotal: 1.82 })),
      { ...sale('R1', day, 20, 10, { type: 'RETURN', taxTotal: 1.82 }), total: -20 },
      // Kalemden 1,82 çıkar, kasa 1,80 yazmış.
      sale('F1', day, 20, 10, { taxTotal: 1.8 }),
      // KDV göndermeyen kasa: gün ve oran başına bir kez hesaplanır.
      sale('N1', other, 20, 20), sale('N2', other, 20, 20),
      sale('B1', other, 5, undefined),
    ];
    const r = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    expect(r.body.rejected ?? 0).toBeFalsy();
  });
  afterAll(() => k?.kapat());

  it('veritabanındaki KDV toplamı fiş fiş hesapla (servis ücreti dahil) kuruşu kuruşuna aynıdır', async () => {
    const on = istDayAgo(6);
    // Sabit tohumlu sayı üreteci: oranlar, sıfır ve oransız kalemler, eşit kesirler, iadeler karışık gelir.
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    const RATES = [0, 1, 10, 20, undefined];
    const sales = Array.from({ length: 150 }, (_, i) => {
      const items = Array.from({ length: pick(6) }, (_x, n) => {
        const total = pick(5) ? (pick(60) + 1) * (pick(2) ? 100 : 37) : 0;
        const taxRate = RATES[pick(5)];
        return { name: `Ürün ${n}`, quantity: 1, unitPrice: total / 100, total: total / 100, ...(taxRate === undefined ? {} : { taxRate }) };
      });
      const service = pick(3) ? pick(3_000) + 1 : 0;
      const total = items.reduce((sum, l) => sum + Math.round(l.total * 100), 0) + service + (pick(4) ? 0 : pick(500));
      return { externalId: `S${i}`, receiptNo: `S${i}`, soldAt: `${on}T12:00:00+03:00`, total: total / 100, serviceCharge: service / 100, taxTotal: pick(Math.ceil(total / 5) + 1) / 100, items, ...(pick(5) ? {} : { type: 'RETURN' }) };
    });
    const sent = await request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200);
    expect(sent.body.rejected ?? 0).toBeFalsy();
    const stored = (await k.db.query(`SELECT 'd' AS k, CASE WHEN s.type = 'RETURN' THEN -1 ELSE 1 END AS sign, s.total, s.tax_total AS tax, s.service_charge AS service,
        COALESCE((SELECT json_agg(x ORDER BY bp) FROM (SELECT i.tax_rate_bp AS bp, SUM(i.total) AS gross, COALESCE(SUM(i.total - ROUND(i.total::numeric * 10000 / (10000 + i.tax_rate_bp))), 0) AS vat
          FROM sale_items i WHERE i.sale_id = s.id GROUP BY 1) x), '[]') AS rates
      FROM sales s WHERE s.account_id = $1 AND s.business_date = $2::date`, [k.A.accountId, on])).rows;
    expect(stored).toHaveLength(150);
    const want = { gross: 0, tax: 0, unknown: 0, unallocated: 0, owned: 0, rate: {} as Record<string, number> };
    for (const s of stored) {
      const f = taxParts(s);
      want.gross += s.sign * s.total;
      want.tax += s.sign * s.tax;
      const unknown = f.parts.reduce((n, p) => n + (p.bp === null ? p.base : 0), 0);
      if (f.fromReceipt) want.owned += f.difference + unknown;
      else { want.unknown += unknown; want.unallocated += f.difference; }
      for (const p of f.parts) if (p.bp !== null) want.rate[p.bp] = (want.rate[p.bp] ?? 0) + p.tax;
    }
    expect(want.owned).not.toBe(0);
    const q = { from: on, to: on };
    const b = (await k.api(k.A).get('/sales/breakdown').query(q).expect(200)).body;
    const l = (await k.api(k.A).get('/sales-reports/ledger').query(q).expect(200)).body.rows[0];
    expect(Object.fromEntries(b.tax.filter((t: any) => t.rateBp !== null).map((t: any) => [t.rateBp, t.tax]))).toEqual(want.rate);
    expect(b.taxTotals).toEqual({ gross: want.gross, base: want.gross - want.tax - want.unknown - want.unallocated, tax: want.tax, unknownGross: want.unknown + want.unallocated, unknownLines: want.unknown });
    expect(l).toMatchObject({ receiptTotal: want.gross, tax: want.tax, taxUnknown: want.unknown, unallocated: want.unallocated });
  });

  it('kalemi ya da oranı gelmeyen fişin ve fiş başlığındaki indirimin KDV\'si fişten okunur; matrah eksi olmaz', async () => {
    const on = istDayAgo(5);
    const a = k.api(k.A);
    const at = { soldAt: `${on}T12:00:00+03:00` };
    const line = (total: number, taxRate?: number) => ({ name: 'Çay', quantity: 1, unitPrice: total, ...(taxRate === undefined ? {} : { taxRate }) });
    const send = (sales: object[]) => request(k.app.getHttpServer()).post('/integrations/sales').set('Authorization', `Bearer ${key}`).send({ sales }).expect(200).expect((r) => expect(r.body.rejected ?? 0).toBeFalsy());
    const read = async () => {
      const q = { from: on, to: on };
      const b = (await a.get('/sales/breakdown').query(q).expect(200)).body;
      const l = (await a.get('/sales-reports/ledger').query(q).expect(200)).body.rows[0];
      expect([l.taxBase, l.tax]).toEqual([b.taxTotals.base, b.taxTotals.tax]);
      expect(l.taxBase + l.tax + l.taxUnknown + l.unallocated).toBe(l.receiptTotal);
      expect(b.tax.reduce((n: number, t: any) => n + (t.base ?? 0), 0)).toBe(b.taxTotals.base);
      return b.taxTotals;
    };
    await send([{ externalId: 'K1', receiptNo: 'K1', ...at, total: 110, taxTotal: 10, items: [] }]);
    expect(await read()).toEqual({ gross: 11_000, base: 10_000, tax: 1_000, unknownGross: 0, unknownLines: 0 });
    await send([{ externalId: 'K2', receiptNo: 'K2', ...at, total: 220, taxTotal: 20, items: [line(220)] }]);
    expect(await read()).toEqual({ gross: 33_000, base: 30_000, tax: 3_000, unknownGross: 0, unknownLines: 0 });
    // Kalemler ₺110, fişte ₺11 indirim: ₺99 ve ₺9 KDV.
    await send([{ externalId: 'K3', receiptNo: 'K3', ...at, total: 99, taxTotal: 9, items: [line(110, 10)] }]);
    expect(await read()).toEqual({ gross: 42_900, base: 39_000, tax: 3_900, unknownGross: 0, unknownLines: 0 });
    // Kasanın KDV'sine katılmamış oransız kalem bilinmeyen kalır.
    await send([{ externalId: 'K4', receiptNo: 'K4', ...at, total: 160, taxTotal: 10, items: [line(110, 10), line(50)] }]);
    expect(await read()).toEqual({ gross: 58_900, base: 49_000, tax: 4_900, unknownGross: 5_000, unknownLines: 5_000 });
    // Kalemlere yazılmadan gelen servis ücretinin oranı tanımlanamaz: satır uyarısına girmez.
    await send([{ externalId: 'K5', receiptNo: 'K5', ...at, total: 120, serviceCharge: 10, items: [line(110, 10)] }]);
    expect(await read()).toEqual({ gross: 70_900, base: 59_000, tax: 5_900, unknownGross: 6_000, unknownLines: 5_000 });
  });

  it('toplam, oran satırları ve dosya gün defteriyle aynıdır', async () => {
    const a = k.api(k.A);
    const q = { from: other, to: day };
    const b = (await a.get('/sales/breakdown').query(q).expect(200)).body;
    const by = Object.fromEntries(b.tax.map((t: any) => [t.label, t]));
    expect(by['%10']).toMatchObject({ gross: 80_000, tax: 7_280 });
    expect(by['%20']).toMatchObject({ gross: 4_000, base: 3_333, tax: 667 });
    expect(by['Fiş KDV farkı']).toEqual({ rateBp: null, label: 'Fiş KDV farkı', gross: 0, base: 2, tax: -2 });
    expect(by['Oranı bilinmiyor']).toMatchObject({ gross: 500, base: null, tax: null });
    expect(b.taxTotals).toEqual({ gross: 84_500, base: 84_000 - 7_945, tax: 7_945, unknownGross: 500, unknownLines: 500 });

    const ledger = (await a.get('/sales-reports/ledger').query(q).expect(200)).body;
    const sum = (key: string) => ledger.rows.reduce((s: number, r: any) => s + r[key], 0);
    expect([sum('tax'), sum('taxBase'), sum('taxUnknown')]).toEqual([b.taxTotals.tax, b.taxTotals.base, b.taxTotals.unknownGross]);

    const csv = (await a.get('/sales/export').query({ ...q, table: 'tax' }).expect(200)).text;
    expect(csv).toContain('%10;800;727,20;72,80');
  });
});
