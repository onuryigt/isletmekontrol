/** Aynı dönemin KDV'si Satış analizleri, gün defteri ve kasa özetinde aynıdır; kasanın fişe yazdığı KDV esas alınır. */
import request from 'supertest';

import { merkezKit, type MerkezKit } from './merkez-kit';
import { istDayAgo } from './saat-kit';

jest.setTimeout(120_000);

describe('KDV tek hesap', () => {
  const day = istDayAgo(2), other = istDayAgo(3);
  let k: MerkezKit;

  beforeAll(async () => {
    k = await merkezKit('KDV Hesabı');
    const a = k.api(k.A);
    const source = (await a.post('/sales-sources').send({ businessId: k.A.businessId, name: 'Kasa', kind: 'API' }).expect(201));
    const key = (await a.post(`/sales-sources/${source.body.id}/keys`).send({ branchId: k.A.branchId, name: 'Kasa' }).expect(201)).body.key;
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

  it('toplam, oran satırları ve dosya gün defteriyle aynıdır', async () => {
    const a = k.api(k.A);
    const q = { from: other, to: day };
    const b = (await a.get('/sales/breakdown').query(q).expect(200)).body;
    const by = Object.fromEntries(b.tax.map((t: any) => [t.label, t]));
    expect(by['%10']).toMatchObject({ gross: 80_000, tax: 7_280 });
    expect(by['%20']).toMatchObject({ gross: 4_000, base: 3_333, tax: 667 });
    expect(by['Fiş KDV farkı']).toEqual({ rateBp: null, label: 'Fiş KDV farkı', gross: 0, base: 2, tax: -2 });
    expect(by['Oranı bilinmiyor']).toMatchObject({ gross: 500, base: null, tax: null });
    expect(b.taxTotals).toEqual({ gross: 84_500, base: 84_000 - 7_945, tax: 7_945, unknownGross: 500 });

    const ledger = (await a.get('/sales-reports/ledger').query(q).expect(200)).body;
    const sum = (key: string) => ledger.rows.reduce((s: number, r: any) => s + r[key], 0);
    expect([sum('tax'), sum('taxBase'), sum('taxUnknown')]).toEqual([b.taxTotals.tax, b.taxTotals.base, b.taxTotals.unknownGross]);

    const csv = (await a.get('/sales/export').query({ ...q, table: 'tax' }).expect(200)).text;
    expect(csv).toContain('%10;800;727,20;72,80');
  });
});
