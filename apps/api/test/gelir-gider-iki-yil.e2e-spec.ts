/** Gelir-gider grafiği iki yılı açar; dosyası ekranla aynı toplamı taşır. */
import { INestApplication } from '@nestjs/common';
import { unzipSync } from 'fflate';

import { createTestApp, signup, SignedUp } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(120_000);

const day = (back: number) => {
  const now = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  return new Date(Date.parse(`${now}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);
};

describe('gelir-gider iki yıl', () => {
  let app: INestApplication;
  let A: SignedUp;
  const { api, invite } = posKit(() => app, () => A);
  const chart = (q: object, who: { token: string } = A) => api(who).get('/finance/reports/expenses').query({ businessId: A.businessId, groupBy: 'month', ...q });
  const file = (q: object, who: { token: string } = A) => api(who).get('/finance/reports/expenses/export').query({ businessId: A.businessId, groupBy: 'month', ...q });
  const range = { from: day(730), to: day(0) };

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'İki Yıl');
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    const categories = (await api(A).get('/finance/categories').query({ businessId: A.businessId }).expect(200)).body;
    const categoryId = (categories.items ?? categories)[0].id;
    const lines = (await api(A).get('/finance/payment-lines').query({ businessId: A.businessId }).expect(200)).body.items;
    const lineId = lines.find((l: any) => l.kind === 'CASH').id;
    for (const [back, amount] of [[730, 12_345], [400, 20_000], [0, 5_055]]) {
      await api(A).post('/finance/expenses').send({ branchId: A.branchId, businessDate: day(back), categoryId, amount, paymentMethod: 'CASH' }).expect(201);
      await api(A).put('/finance/manual-revenue').send({ branchId: A.branchId, businessDate: day(back), lines: [{ lineId, amount: amount * 3 }] }).expect(200);
    }
  });
  afterAll(() => app?.close());

  it('731 gün ay kırılımıyla açılır; bir gün fazlası nedeniyle reddedilir', async () => {
    const r = (await chart(range).expect(200)).body;
    expect(r.buckets.length).toBeGreaterThanOrEqual(24);
    expect(r.buckets[0]).toMatchObject({ key: range.from.slice(0, 7), total: 12_345, revenue: 37_035 });
    expect(r.total).toMatchObject({ amount: 37_400, revenue: 112_200 });
    expect((await chart({ ...range, groupBy: 'day' }).expect(200)).body.buckets).toHaveLength(731);
    expect((await chart({ from: day(731), to: day(0) }).expect(400)).body.message).toContain('731');
    // Öteki raporların sınırı değişmedi.
    await api(A).get('/finance/reports/profit').query(range).expect(400);
  });

  it('csv ve xlsx toplamı ekranla aynıdır', async () => {
    const r = (await chart(range).expect(200)).body;
    const csv = (await file({ ...range, format: 'csv' }).expect(200)).text.trim().split('\r\n').map((l) => l.replace(/^\uFEFF/, '').split(';'));
    expect(csv).toHaveLength(r.buckets.length + 2);
    const at = (h: string) => csv[0].indexOf(h);
    const last = csv[csv.length - 1];
    const num = (v: string) => Math.round(Number(v.replace(',', '.')) * 100);
    expect(last[0]).toBe('Toplam');
    expect([num(last[at('Giderler (TL)')]), num(last[at('Ciro (TL)')])]).toEqual([r.total.amount, r.total.revenue]);
    expect(csv.slice(1, -1).reduce((a, x) => a + num(x[at('Giderler (TL)')]), 0)).toBe(r.total.amount);
    const x = await file({ ...range, format: 'xlsx' }).buffer(true).parse((s, cb) => {
      const chunks: Buffer[] = [];
      s.on('data', (c: Buffer) => chunks.push(c));
      s.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    const xml = Buffer.from(unzipSync(new Uint8Array(x.body as Buffer))['xl/worksheets/sheet1.xml']).toString('utf8');
    const rows = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/gs)].map((m) => [...m[1].matchAll(/<(?:t|v)(?: [^>]*)?>(.*?)<\/(?:t|v)>/gs)].map((c) => c[1]));
    expect(rows[rows.length - 1].slice(0, 2)).toEqual(['Toplam', '1122']);
    expect(rows[rows.length - 1]).toContain('374');
  });

  it('yetkisiz kişi dosyayı alamaz; başka hesap bu işletmenin tutarını göremez', async () => {
    const staff = await invite('Personel', [{ branchId: A.branchId }], 'Yetkisiz');
    await file(range, staff).expect(403);
    const B = await signup(app, 'İki Yıl Yabancı');
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    // Başka hesabın işletmesi görünür şube vermez: grafikteki gibi dosya da boş döner, tutar sızmaz.
    const foreign = (await api(B, B).get('/finance/reports/expenses/export').query({ ...range, businessId: A.businessId, groupBy: 'year' }).expect(200)).text;
    expect(foreign).not.toMatch(/374|1122|123,45/);
    expect(foreign.trim().split('\r\n').pop()).toMatch(/^Toplam;0;0;0;0;0/);
  });
});
