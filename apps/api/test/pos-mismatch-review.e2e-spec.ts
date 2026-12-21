/**
 * adisyon2 (denetim-b madde 20 ve 22): tutar hatalı adisyona "incelendi /
 * uzlaştırıldı" işareti, işaret süzgeci, tutar değişince işaretin düşmesi,
 * yetki ve kiracı yalıtımı, işlem kaydı; günlük hesap tablosunun PDF'i.
 * Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const binary = (res: any, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('Tutar hatalı adisyon işareti ve günlük hesap PDF', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let viewer: Person;
  let deviceToken: string;
  let sW: string;
  let itemId: string;
  let cash: { id: string };
  let bad: any;
  let good: any;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const report = (q: Record<string, string> = {}, who: { token: string } = A) => api(who).get('/pos-admin/reports/mismatch-count').query(q);
  const reviewPath = (id: string) => `/pos-admin/reports/mismatch-count/${id}/review`;

  async function paidTicket() {
    let tk = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    tk = (await cmd(W(), tk, { type: 'ADD_ITEM', menuItemId: itemId, quantity: 1 })).ticket;
    return (await cmd(W(), tk, { type: 'PAY', mode: 'FULL', paymentMethodId: cash.id })).ticket;
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Uzlaştırma Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).post('/roles').send({ name: 'Raporcu', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    viewer = await invite('Raporcu', [{ branchId: A.branchId }], 'Rıza Rapor');
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    itemId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    bad = await paidTicket();
    good = await paidTicket();
    // Tutarı bozulmuş kayıt (eksik ödenmiş görünür): yalnız bu testin verisi.
    await db.query('UPDATE pos_tickets SET total = total + 500 WHERE id = $1', [bad.id]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('işaretleme: incelendi → süzgeçler, uzlaştırmada not zorunlu, işlem kaydı', async () => {
    const before = (await report().expect(200)).body;
    expect(before.count).toBe(1);
    expect(before.rows[0]).toMatchObject({ ticketId: bad.id, diff: -500, review: null });
    expect(before.reviews).toEqual({ marked: 0, reviewed: 0, reconciled: 0, stale: 0, open: 1 });
    expect(before.canReview).toBe(true);

    const saved = (await api(A).post(reviewPath(bad.id)).send({ status: 'REVIEWED', note: '  Kasada sayıldı  ' }).expect(200)).body;
    expect(saved).toMatchObject({ status: 'REVIEWED', statusLabel: 'İncelendi', note: 'Kasada sayıldı', stale: false });

    const all = (await report().expect(200)).body;
    expect(all.rows[0].review).toMatchObject({ status: 'REVIEWED', note: 'Kasada sayıldı', stale: false, byName: expect.any(String) });
    expect(all.reviews).toMatchObject({ marked: 1, reviewed: 1, open: 0 });
    expect((await report({ review: 'open' }).expect(200)).body).toMatchObject({ count: 0, rows: [] });
    expect((await report({ review: 'marked' }).expect(200)).body.count).toBe(1);
    await report({ review: 'bogus' }).expect(400);

    await api(A).post(reviewPath(bad.id)).send({ status: 'RECONCILED' }).expect(400);
    await api(A).post(reviewPath(bad.id)).send({ status: 'NOPE', note: 'x' }).expect(400);
    const rec = (await api(A).post(reviewPath(bad.id)).send({ status: 'RECONCILED', note: 'Eksik 5 TL kasadan tamamlandı' }).expect(200)).body;
    expect(rec.statusLabel).toBe('Uzlaştırıldı');
    expect((await report().expect(200)).body.reviews).toMatchObject({ marked: 1, reviewed: 0, reconciled: 1 });

    const csv = await report({ format: 'csv' }).expect(200);
    expect(csv.text).toContain('İşaret;');
    expect(csv.text).toContain('Uzlaştırıldı');

    const logs = await db.query("SELECT action, meta FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'pos.mismatch_reviewed' ORDER BY created_at", [A.accountId, bad.id]);
    expect(logs.rows).toHaveLength(2);
    expect(logs.rows[1].meta).toMatchObject({ status: 'RECONCILED', diff: -500, previous: { status: 'REVIEWED' } });
  });

  it('tutar sonradan değişirse işaret düşer ve adisyon yeniden bekleyenlere döner', async () => {
    await db.query('UPDATE pos_tickets SET total = total + 100 WHERE id = $1', [bad.id]);
    try {
      const open = (await report({ review: 'open' }).expect(200)).body;
      expect(open.count).toBe(1);
      expect(open.rows[0].review).toMatchObject({ status: 'RECONCILED', stale: true });
      expect(open.reviews).toMatchObject({ marked: 0, stale: 1, open: 1 });
      expect((await report({ review: 'marked' }).expect(200)).body.count).toBe(0);
      // Yeniden işaretlenince yeni tutarlar saklanır.
      await api(A).post(reviewPath(bad.id)).send({ status: 'REVIEWED' }).expect(200);
      expect((await report({ review: 'open' }).expect(200)).body.count).toBe(0);
    } finally {
      await db.query('UPDATE pos_tickets SET total = total - 100 WHERE id = $1', [bad.id]);
    }
  });

  it('kaldırma, tutarı tutan adisyon, yetki ve kiracı yalıtımı', async () => {
    // Raporcu görür ama işaretleyemez.
    const seen = (await report({}, viewer).expect(200)).body;
    expect(seen.canReview).toBe(false);
    await api(viewer).post(reviewPath(bad.id)).send({ status: 'REVIEWED' }).expect(403);
    await api(viewer).delete(reviewPath(bad.id)).expect(403);
    // Tutarı tutan adisyon işaretlenmez.
    await api(A).post(reviewPath(good.id)).send({ status: 'REVIEWED' }).expect(409);
    await api(A).post(reviewPath(randomUUID())).send({ status: 'REVIEWED' }).expect(404);
    // Başka hesap göremez, işaretleyemez.
    const outsider = await signup(app, 'Başka Lokanta');
    await api(outsider, outsider).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(outsider, outsider).post(reviewPath(bad.id)).send({ status: 'REVIEWED' }).expect(404);
    await api(outsider, outsider).delete(reviewPath(bad.id)).expect(404);

    await api(A).delete(reviewPath(bad.id)).expect(200);
    await api(A).delete(reviewPath(bad.id)).expect(404);
    expect((await report({ review: 'open' }).expect(200)).body.count).toBe(1);
    const cleared = await db.query("SELECT 1 FROM audit_logs WHERE account_id = $1 AND entity_id = $2 AND action = 'pos.mismatch_review_cleared'", [A.accountId, bad.id]);
    expect(cleared.rowCount).toBe(1);
  });

  it('günlük hesap PDF: dosya, ad ve kayıt; başka raporda PDF yok', async () => {
    const res = await api(viewer).get('/pos-admin/reports/daily-methods').query({ format: 'pdf' }).buffer(true).parse(binary).expect(200);
    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/gunluk-hesap-.*\.pdf/);
    const body = res.body as Buffer;
    expect(body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(body.length).toBeGreaterThan(2_000);
    await api(A).get('/pos-admin/reports/payments').query({ format: 'pdf' }).expect(400);
    await api(A).get('/pos-admin/reports/daily-methods').query({ format: 'doc' }).expect(400);
    const logs = await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id = 'pos-daily-methods'", [A.accountId]);
    expect(logs.rows.some((r) => r.meta?.format === 'pdf')).toBe(true);
  });
});
