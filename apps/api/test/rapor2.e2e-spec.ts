/**
 * Kardo üstünlük turu, rapor2: yeni rapor sorgularının gerçek veritabanında
 * çalıştığı ve hesap sınırını aşmadığı.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SalesDepthService } from '../src/sales/sales-depth.service';
import { as, createTestApp, signup, SignedUp } from './helpers';

describe('rapor2 · satış raporu derinlikleri', () => {
  let app: INestApplication;
  let owner: SignedUp;
  let other: SignedUp;
  const day = '2024-03-03';
  const range = { from: day, to: day };
  const api = (who = owner) => as(app, who.token, who.accountId);
  const report = async (slug: string, q: Record<string, string> = range, who = owner) => (await api(who).get('/sales-reports/' + slug).query(q).expect(200)).body;
  const card = (r: { cards: { key: string; value: unknown }[] }, key: string) => r.cards.find((c) => c.key === key)?.value;

  beforeAll(async () => {
    app = await createTestApp();
    app.get(SalesDepthService).now = () => new Date('2024-03-03T17:00:00Z');
    owner = await signup(app, 'rapor2 bir');
    other = await signup(app, 'rapor2 iki');
    await api().put('/modules/POS').send({ enabled: true }).expect(200);
    const { businessId, branchId } = owner;
    const source = await api().post('/sales-sources').send({ businessId, name: 'Deneme kasa', kind: 'API' }).expect(201);
    const key = await api().post('/sales-sources/' + source.body.id + '/keys').send({ branchId, name: 'Kasa' }).expect(201);
    const soldAt = day + 'T12:00:00+03:00';
    await request(app.getHttpServer()).post('/integrations/sales').set('Authorization', 'Bearer ' + key.body.key)
      .send({ sales: [
        { externalId: 'masa', soldAt, table: 'M1', total: 2.5, discountTotal: 0.5, items: [
          { name: 'Sade', unitPrice: 1, quantity: 3, total: 2.5, discount: 0.5 },
          { name: 'Silinen', unitPrice: 1, quantity: 1, removed: true },
        ] },
        { externalId: 'gel', soldAt, orderType: 'TAKEAWAY', total: 2, items: [{ name: 'Gel al', unitPrice: 2, quantity: 1 }] },
        { externalId: 'paket', soldAt, orderType: 'DELIVERY', total: 4, items: [{ name: 'Paket', unitPrice: 4, quantity: 1 }] },
      ] }).expect(200);
  });
  afterAll(async () => { await app?.close(); });

  it('kanal payları: salon, gel-al ve komisyonsuz paket; yığılmış günlük grafik', async () => {
    const r = await report('channels');
    expect(r.rows.map((x: { label: string }) => x.label)).toEqual(['Salon (masada)', 'Gel-al', 'Paket · komisyonsuz']);
    expect(r.totals.net).toBe(850);
    expect(card(r, 'delivery')).toBeCloseTo(47.1, 0);
    expect(r.chart).toMatchObject({ stacked: true, labels: [day] });
    // Başka hesabın raporu boş.
    expect((await report('channels', range, other)).rows).toEqual([]);
  });

  it('silinenler personel × gün, ikram maliyeti, elle indirim ve masa sütunları sorgulanır', async () => {
    const removed = await report('removed', { ...range, groupBy: 'matrix' });
    expect(removed.columns.map((c: { key: string }) => c.key)).toEqual(['label', `b_${day}`, 'count', 'total']);
    expect(removed.rows[0]).toMatchObject({ label: 'Silen bilgisi yok', [`b_${day}`]: 100, [`pair_b_${day}`]: 1 });
    const treats = await report('treats');
    expect(treats.rows).toEqual([]);
    const discounts = await report('discounts');
    expect(card(discounts, 'manual')).toBe(50);
    expect(discounts.sections[0].rows[1]).toMatchObject({ label: 'Elle indirim (adsız)', discount: 50 });
    const tables = await report('tables');
    expect(tables.columns.map((c: { key: string }) => c.key)).toEqual(expect.arrayContaining(['open', 'today']));
    expect(card(tables, 'openNow')).toBe(0);
  });

  it('saat ekseni, KDV kartı, gelir kaynakları ve gün başına Excel', async () => {
    const hourly = await report('matrix', { ...range, bucket: 'hour', dim: 'channel' });
    expect(hourly.columns[1].key).toBe('b_00');
    expect(hourly.notes.join(' ')).toContain("00:00'dan");
    const pay = await report('matrix', { ...range, dim: 'payment' });
    expect(pay.cards.map((c: { key: string }) => c.key)).toContain('tax');
    const register = await report('register');
    expect(register.cards.map((c: { key: string }) => c.key)).toContain('tax');
    expect(register.sections[0].title).toBe('Gelir kaynakları');
    expect(register.sections[0].rows.map((r: { label: string }) => r.label)).toContain('Cari tahsilatı');
    const file = await api().get('/sales-reports/matrix/export').query({ ...range, dim: 'product', format: 'xlsx', sheets: 'day' }).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(file.headers['content-disposition']).toContain('-gunluk.xlsx');
    expect((file.body as Buffer).toString('latin1')).toContain('sheet2.xml');
  });

  it('seçim grupları tarihsiz; dönem kullanımı istenince tarih ve sütunlar gelir', async () => {
    const plain = await report('option-groups', {});
    expect(plain.columns.map((c: { key: string }) => c.key)).not.toContain('quantity');
    const usage = await report('option-groups', { ...range, usage: 'yes' });
    expect(usage.columns.map((c: { key: string }) => c.key)).toContain('quantity');
  });

  it('çoklu personel ve cihaz süzgeci kabul edilir', async () => {
    const r = await report('sell-counts', { ...range, staffs: 'yok', devices: 'Kasa%201' });
    expect(r.rows).toEqual([]);
  });

  it('sadakat puanıyla satışlar boş dönemde sıfır döner, başka işletme reddedilir', async () => {
    const path = '/pos-admin/reports/loyalty-point-sales';
    const r = (await api().get(path).query({ businessId: owner.businessId, ...range }).expect(200)).body;
    expect(r).toMatchObject({ rows: [], products: [], totals: { points: 0, discount: 0 } });
    await api().get(path).query({ businessId: other.businessId, ...range }).expect((res) => expect([403, 404]).toContain(res.status));
  });
});
