/**
 * u-rapor-satis: satış derinlik raporlarında net tahsilat (ödeme kesinti
 * oranı), kuverde geçen haftanın aynı günüyle kişi başı kıyas, personel
 * başına indirim eşiği uyarısı ve personel matrisinde ortalamadan sapma.
 */
import { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp } from './helpers';

const DAY = 86_400_000;
const dayOf = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);
const ist = (day: string, time: string) => `${day}T${time}:00+03:00`;

describe('u-rapor-satis: satış raporu eşikleri', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  const D = dayOf(-3);
  const W = dayOf(-10); // bir hafta önceki aynı gün
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const report = async (slug: string, query: Record<string, unknown>, who: SignedUp = A) => (await api(who, who).get(`/sales-reports/${slug}`).query(query).expect(200)).body;
  const card = (body: any, key: string) => body.cards.find((c: any) => c.key === key);

  beforeAll(async () => {
    app = await createTestApp();
    A = await signup(app, 'Eşik Kafe');
    B = await signup(app, 'Başka Kafe');
    const src = await api(A).post('/sales-sources').send({ businessId: A.businessId, name: 'Kasa', kind: 'API' }).expect(201);
    const key = (await api(A).post(`/sales-sources/${src.body.id}/keys`).send({ branchId: A.branchId, name: 'Kasa' }).expect(201)).body.key as string;
    const ali = { id: 'G1', name: 'Ali Garson' };
    const veli = { id: 'G2', name: 'Veli Garson' };
    const can = { id: 'G3', name: 'Can Garson' };
    await request(app.getHttpServer())
      .post('/integrations/sales')
      .set('Authorization', `Bearer ${key}`)
      .send({
        sales: [
          // D: Ali 10 Latte, indirim 300 TL (indirim öncesi 1.300 TL → %23); kartla ödenir. 2 kişi.
          { externalId: 'E1', receiptNo: '1', soldAt: ist(D, '12:00'), total: 1000, discountTotal: 300, guestCount: 2, staff: ali, items: [{ name: 'Latte', quantity: 10, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Kredi Kartı', amount: 1000 }] },
          // D: Veli 1 Latte, indirim 10 TL; nakit. 2 kişi.
          { externalId: 'E2', receiptNo: '2', soldAt: ist(D, '13:00'), total: 100, discountTotal: 10, guestCount: 2, staff: veli, items: [{ name: 'Latte', quantity: 1, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 100 }] },
          // D: Can 1 Latte; nakit; kişi sayısı yok.
          { externalId: 'E3', receiptNo: '3', soldAt: ist(D, '14:00'), total: 100, staff: can, items: [{ name: 'Latte', quantity: 1, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 100 }] },
          // W (D − 7): 4 kişi, 1.100 TL → kişi başı 275 TL.
          { externalId: 'E4', receiptNo: '4', soldAt: ist(W, '12:00'), total: 1100, guestCount: 4, staff: ali, items: [{ name: 'Latte', quantity: 11, unitPrice: 100, category: 'Kahve' }], payments: [{ method: 'Nakit', amount: 1100 }] },
        ],
      })
      .expect(200);
  });
  afterAll(async () => {
    await app.close();
  });

  it('kuver: günlükte her gün bir hafta önceki aynı günün kişi başı cirosuyla kıyaslanır', async () => {
    const r = await report('covers', { from: D, to: D });
    expect(r.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['perGuest', 'prevPerGuest', 'change']));
    // D: 4 kişi, 1.100 TL → 275 TL; W: 4 kişi, 1.100 TL → 275 TL → değişim 0.
    expect(r.rows[0]).toMatchObject({ guests: 4, perGuest: 27_500, prevPerGuest: 27_500, change: 0 });
    expect(r.totals).toMatchObject({ perGuest: 27_500, prevPerGuest: 27_500, change: 0 });
    expect(card(r, 'perGuest').hint).toContain('Bir hafta önceki aynı günler');
    // Haftalık kırılımda bu sütun yok.
    expect((await report('covers', { from: W, to: D, bucket: 'week' })).columns.map((c: any) => c.key)).not.toContain('prevPerGuest');
    // Bir önceki haftası boş gün: kıyas boş.
    const w = await report('covers', { from: W, to: W });
    expect(w.rows[0]).toMatchObject({ perGuest: 27_500, prevPerGuest: null, change: null });
  });

  it('ödeme kesinti oranı: kasa özetinde ve zaman kırılımında net tahsilat sunucuda hesaplanır', async () => {
    const before = await report('register', { from: D, to: D, groupBy: 'payment' });
    expect(before.columns.map((c: any) => c.key)).toEqual(expect.arrayContaining(['feeRate', 'fee', 'netCollected']));
    expect(before.rows.every((r: any) => r.fee === null && r.netCollected === r.amount)).toBe(true);
    const labels = before.rows.map((r: any) => r.label);
    const card_ = labels.find((l: string) => /kart/i.test(l));
    expect(card_).toBeTruthy();
    await api(A).put('/sales-report-settings').send({ paymentFees: [{ label: card_.toUpperCase(), percent: 2.5 }] }).expect(200);
    const r = await report('register', { from: D, to: D, groupBy: 'payment' });
    const row = r.rows.find((x: any) => x.label === card_);
    expect(row).toMatchObject({ amount: 100_000, feeRate: 2.5, fee: 2_500, netCollected: 97_500 });
    expect(r.totals).toMatchObject({ fee: 2_500, netCollected: 117_500 });
    expect(card(r, 'netCollected')).toMatchObject({ value: 117_500 });
    expect(card(r, 'netCollected').hint).toContain('girilmemiş');
    expect(r.notes.join(' ')).toContain('Net tahsilat');
    // Ödeme dışı kırılımda sütun yok.
    expect((await report('register', { from: D, to: D, groupBy: 'staff' })).columns.map((c: any) => c.key)).not.toContain('netCollected');
    const m = await report('matrix', { from: D, to: D, dim: 'payment', bucket: 'day' });
    const sec = m.sections.find((s: any) => s.title === 'Kesinti sonrası net tahsilat');
    expect(sec.rows.find((x: any) => x.label === card_)).toMatchObject({ amount: 100_000, fee: 2_500, netCollected: 97_500 });
    expect(sec.rows.at(-1)).toMatchObject({ label: 'Toplam', amount: 120_000, fee: 2_500, netCollected: 117_500 });
    // Başka hesabın oranı uygulanmaz.
    expect((await report('register', { from: D, to: D, groupBy: 'payment' }, B)).rows).toEqual([]);
    expect((await api(B, B).get('/sales-report-settings').expect(200)).body.paymentFees).toEqual([]);
  });

  it('indirim: personel başına oran ya da tutar eşiğini aşan sunucuda işaretlenir', async () => {
    const none = await report('discounts', { from: D, to: D, groupBy: 'staff' });
    expect(none.columns.map((c: any) => c.key)).not.toContain('alert');
    expect(card(none, 'overLimit')).toMatchObject({ value: null });
    await api(A).put('/sales-report-settings').send({ paymentFees: [], discountStaffPercent: 20 }).expect(200);
    const r = await report('discounts', { from: D, to: D, groupBy: 'staff' });
    expect(r.rows.find((x: any) => x.label === 'Ali Garson').alert).toContain('Oran %23');
    expect(r.rows.find((x: any) => x.label === 'Veli Garson').alert).toBeNull();
    expect(card(r, 'overLimit')).toMatchObject({ value: 1 });
    expect(r.sections[0]).toMatchObject({ title: 'Eşiği aşan personel' });
    expect(r.sections[0].rows.map((x: any) => x.label)).toEqual(['Ali Garson']);
    // Ada göre kırılımda da personel uyarı bölümü çıkar.
    const byName = await report('discounts', { from: D, to: D });
    expect(byName.sections[0].rows.map((x: any) => x.label)).toEqual(['Ali Garson']);
    // Tutar eşiği: 5 TL ve üzeri → ikisi de.
    await api(A).put('/sales-report-settings').send({ paymentFees: [], discountStaffAmount: 500 }).expect(200);
    expect(card(await report('discounts', { from: D, to: D, groupBy: 'staff' }), 'overLimit')).toMatchObject({ value: 2 });
  });

  it('personel matrisi: hücre sütun ortalamasından sapmasıyla gelir; eşiği aşan hücre sayılır', async () => {
    const r = await report('staff-matrix', { from: D, to: D, measure: 'quantity' });
    const col = r.columns[1].key;
    // Ali 10, Veli 1, Can 1 → ortalama 4: Ali +%150, Veli −%75.
    expect(r.rows.find((x: any) => x.staff === 'Ali Garson')[`dev_${col}`]).toBe(150);
    expect(r.rows.find((x: any) => x.staff === 'Veli Garson')[`dev_${col}`]).toBe(-75);
    expect(card(r, 'outliers').value).toBeGreaterThanOrEqual(3);
    expect(r.notes.join(' ')).toContain('Hücre rengi');
  });
});
