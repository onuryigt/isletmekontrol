/**
 * POS-5: satış ekranı ödeme raporları uçtan uca — ödemeler (durum, silinmiş,
 * kaynak, yöntem süzgeçleri; CSV), bahşiş (TAKER ve POOL dağıtımı, kartla
 * alınan bahşişin kasadan nakit ödenecek tutarı), iadeler, ödenmez, bekleyen
 * ödemeler ve "POS fişleri: 0 hatalı" sayacı. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 ödeme raporları', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let manager: Person;
  let viewer: Person;
  let deviceToken: string;
  let sW: string;
  let sM: string;
  let kebapId: string;
  let cayId: string;
  let cash: { id: string };
  let card: { id: string };
  let unpaid: { id: string };
  let transfer: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const M = () => terminal(deviceToken, sM);
  const report = (name: string, q: Record<string, string> = {}, who: { token: string } = A) => api(who).get(`/pos-admin/reports/${name}`).query(q);

  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return tk;
  }

  let paidTicket: any;
  let cardTicket: any;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Rapor Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).post('/roles').send({ name: 'Raporcu', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    viewer = await invite('Raporcu', [{ branchId: A.branchId }], 'Rıza Rapor');
    for (const [p, pin] of [[waiter, '1357'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    card = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'Kart (elle)', terminalType: 'NONE', allowTip: true }).expect(201)).body;
    card = { id: card.id ?? (card as any).method?.id };
    unpaid = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'UNPAID', name: 'Ödenmez' }).expect(201)).body;
    unpaid = { id: unpaid.id ?? (unpaid as any).method?.id };
    transfer = { id: (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'OTHER', name: 'Havale', terminalType: 'NONE' }).expect(201)).body.id };
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sM = await login(deviceToken, manager.membershipId, '8642');

    // 1) Nakit tam ödeme (garson).
    paidTicket = await ticketWith(W(), [[kebapId, 1]]);
    paidTicket = (await cmd(W(), paidTicket, { type: 'PAY', mode: 'FULL', paymentMethodId: cash.id })).ticket;
    // 2) Kartla ödeme + 50 TL bahşiş (garson).
    cardTicket = await ticketWith(W(), [[kebapId, 1], [cayId, 1]]);
    cardTicket = (await cmd(W(), cardTicket, { type: 'PAY', mode: 'FULL', paymentMethodId: card.id, amount: cardTicket.total, externalCardConfirmed: true, tip: 5_000 })).ticket;
    // 3) Müdür: nakit kısmi + silinen ödeme, sonra kalan.
    let t3 = await ticketWith(M(), [[cayId, 3]]);
    t3 = (await cmd(M(), t3, { type: 'PAY', mode: 'AMOUNT', amount: 2_000, paymentMethodId: cash.id })).ticket;
    t3 = (await cmd(M(), t3, { type: 'PAYMENT_VOID', paymentId: t3.payments[0].id, reason: 'Yanlış tutar' })).ticket;
    t3 = (await cmd(M(), t3, { type: 'PAY', mode: 'FULL', paymentMethodId: transfer.id })).ticket;
    // 4) Ödenmez (müdür).
    let t4 = await ticketWith(M(), [[cayId, 1]]);
    t4 = (await cmd(M(), t4, { type: 'PAY', mode: 'FULL', paymentMethodId: unpaid.id, reason: 'İşletme hesabı' })).ticket;
    expect(t4.status).toBe('PAID');
    // 5) Tam iade (müdür).
    await cmd(M(), paidTicket, { type: 'REFUND', reason: 'Müşteri iade etti' });
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('ödemeler PDF: banka süzgeci ve onay kodu; dosya listeyle aynı ödemeleri taşır', async () => {
    const paid = (await report('payments', { methodId: card.id }).expect(200)).body.rows[0];
    await db.query(`UPDATE pos_ticket_payments SET bank_name = 'Garanti BBVA', auth_code = 'ONY483' WHERE id = $1`, [paid.id]);
    try {
      const byBank = (await report('payments', { bank: 'garanti' }).expect(200)).body;
      expect(byBank).toMatchObject({ count: 1, rows: [{ id: paid.id, bankName: 'Garanti BBVA', authCode: 'ONY483' }], totals: { SUCCESS: { count: 1, amount: 32_000, tip: 5_000 } } });
      expect(byBank.options.banks).toEqual(['Garanti BBVA']);
      expect((await report('payments', { bank: 'Akbank' }).expect(200)).body.count).toBe(0);
      expect((await report('payments', { q: 'ony483' }).expect(200)).body.rows.map((r: any) => r.id)).toEqual([paid.id]);
      const binary = (res: any, cb: any) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      };
      const pdf = await report('payments', { bank: 'garanti', format: 'pdf' }, viewer).buffer(true).parse(binary).expect(200);
      expect(pdf.headers['content-type']).toContain('application/pdf');
      expect(pdf.headers['content-disposition']).toMatch(/odemeler-.*\.pdf/);
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
      // Boş sonuç da dosyadır.
      await report('payments', { bank: 'Akbank', format: 'pdf' }).expect(200);
      const logs = await db.query("SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'report.exported' AND entity_id = 'pos-payments' ORDER BY created_at", [A.accountId]);
      expect(logs.rows.map((r) => r.meta).filter((m) => m.format === 'pdf').map((m) => m.count)).toEqual([1, 0]);
    } finally {
      await db.query(`UPDATE pos_ticket_payments SET bank_name = NULL, auth_code = NULL WHERE id = $1`, [paid.id]);
    }
    // Süzgeç hataları ve yetki PDF'te de aynıdır.
    await report('payments', { status: 'BOGUS', format: 'pdf' }).expect(400);
    await report('payments', { format: 'pdf' }, waiter).expect(403);
    const other = await signup(app, 'Ödeme Yabancı');
    await api(other, other).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(other, other).get('/pos-admin/reports/payments').query({ branchId: A.branchId, format: 'pdf' }).expect(404);
  });

  it('ödemeler: durum, silinmiş, kaynak ve yöntem süzgeçleri; terminal adı; sayfalama', async () => {
    const all = (await report('payments').expect(200)).body;
    expect(all.count).toBe(5);
    expect(all.rows[0]).toEqual(expect.objectContaining({ terminalName: 'Kasa', source: expect.any(String), statusLabel: expect.any(String) }));
    const voided = (await report('payments', { deleted: 'only' }).expect(200)).body;
    expect(voided.rows).toEqual([expect.objectContaining({ amount: 2_000, status: 'VOIDED', voidReason: 'Yanlış tutar', deleted: true })]);
    expect((await report('payments', { deleted: 'exclude' }).expect(200)).body.count).toBe(4);
    expect((await report('payments', { status: 'SUCCESS' }).expect(200)).body.count).toBe(4);
    expect((await report('payments', { status: 'FAILED,PENDING' }).expect(200)).body.count).toBe(0);
    await report('payments', { status: 'BOGUS' }).expect(400);
    const byCard = (await report('payments', { methodId: card.id }).expect(200)).body;
    expect(byCard.rows).toEqual([expect.objectContaining({ amount: 32_000, tip: 5_000, methodName: 'Kart (elle)' })]);
    expect((await report('payments', { kind: 'UNPAID' }).expect(200)).body.count).toBe(1);
    expect((await report('payments', { source: 'PANEL' }).expect(200)).body.count).toBe(0);
    const page = (await report('payments', { limit: '2', offset: '0' }).expect(200)).body;
    expect(page.rows).toHaveLength(2);
    expect(page.count).toBe(5);
    expect(all.totals.SUCCESS.count).toBe(4);
    expect(all.options.methods.map((m: any) => m.name).sort()).toEqual(['Havale', 'Kart (elle)', 'Nakit', 'Ödenmez'].sort());
    // Tarih aralığı dışı boş.
    expect((await report('payments', { from: '2020-01-01', to: '2020-01-31' }).expect(200)).body.count).toBe(0);
  });

  it('CSV dışa aktarma ve yetki: Raporcu görür; yetkisiz 403', async () => {
    const csv = await report('payments', { format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toMatch(/pos-payments-/);
    expect(csv.text).toContain('Ödeme yöntemi;');
    expect(csv.text).toContain('Kart (elle)');
    await report('tips', {}, viewer).expect(200);
    await report('nope').expect(404);
    const outsider = await signup(app, 'Başka Lokanta');
    await api(outsider, outsider).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(outsider, outsider).get('/pos-admin/reports/payments').query({ branchId: A.branchId }).expect(404);
  });

  it('bahşiş: alan personele (TAKER); kartla alınan kasadan nakit ödenir; POOL o gün ödeme alanlara eşit', async () => {
    const t = (await report('tips').expect(200)).body;
    expect(t.rows).toEqual([expect.objectContaining({ staffName: 'Ali Garson', methodName: 'Kart (elle)', tip: 5_000, cashPayout: 5_000, count: 1, rule: 'TAKER' })]);
    expect(t.totals).toEqual({ tip: 5_000, cashPayout: 5_000 });
    await db.query(
      `INSERT INTO pos_ops_policies (id, account_id, business_id, tip_distribution, updated_at) VALUES (gen_random_uuid(), $1, $2, 'POOL', now())
       ON CONFLICT (business_id) DO UPDATE SET tip_distribution = 'POOL'`,
      [A.accountId, A.businessId],
    );
    try {
      const pool = (await report('tips').expect(200)).body;
      expect(pool.rows.map((r: any) => [r.staffName, r.tip]).sort()).toEqual([['Ali Garson', 2_500], ['Mine Müdür', 2_500]]);
      expect(pool.totals.tip).toBe(5_000);
      const csv = await report('tips', { format: 'csv' }).expect(200);
      expect(csv.text).toContain('Kasadan nakit ödenecek (TL)');
    } finally {
      await db.query(`UPDATE pos_ops_policies SET tip_distribution = 'TAKER' WHERE business_id = $1`, [A.businessId]);
    }
  });

  it('iadeler: fiş, tutar, yöntem dağılımı, sebep, yapan', async () => {
    const r = (await report('refunds').expect(200)).body;
    expect(r.count).toBe(1);
    expect(r.rows[0]).toEqual(
      expect.objectContaining({ ticketId: paidTicket.id, amount: 30_000, kind: 'FULL', reason: 'Müşteri iade etti', byName: 'Mine Müdür', methods: [expect.objectContaining({ amount: 30_000 })] }),
    );
    expect(r.totals.amount).toBe(30_000);
    expect((await report('refunds', { format: 'csv' }).expect(200)).text).toContain('Müşteri iade etti');
  });

  it('ödenmez: sebep, liste değeri, yapan', async () => {
    const r = (await report('unpaid').expect(200)).body;
    expect(r.rows).toEqual([expect.objectContaining({ amount: 2_000, reason: 'İşletme hesabı', takenByName: 'Mine Müdür' })]);
    expect(r.totals.amount).toBe(2_000);
  });

  it('bekleyen ödemeler: şubede asılı olanlar', async () => {
    const t = await ticketWith(W(), [[cayId, 1]]);
    await db.query(
      `INSERT INTO pos_ticket_payments (id, account_id, ticket_id, payment_method_id, kind, name, amount, taken_by_name, status, requested_at, source)
       VALUES (gen_random_uuid(), $1, $2, $3, 'CARD', 'Kart (elle)', 2000, 'Ali Garson', 'PENDING', now() - interval '30 seconds', 'TERMINAL')`,
      [A.accountId, t.id, card.id],
    );
    const r = (await report('pending', { branchId: A.branchId }).expect(200)).body;
    expect(r.rows).toEqual([expect.objectContaining({ ticketId: t.id, amount: 2_000, status: 'PENDING', takenByName: 'Ali Garson' })]);
    expect(r.rows[0].ageSeconds).toBeGreaterThanOrEqual(29);
    await db.query(`DELETE FROM pos_ticket_payments WHERE ticket_id = $1 AND status = 'PENDING'`, [t.id]);
  });

  it('POS fişleri: 0 hatalı — kapanmış her adisyonda başarılı ödeme toplamı = toplam', async () => {
    const r = (await report('mismatch-count').expect(200)).body;
    expect(r).toMatchObject({ count: 0, rows: [] });
    expect(r.checked).toBeGreaterThanOrEqual(4);
    // Bozulmuş kayıt yakalanır (yalnız sayacın kanıtı için; geri alınır).
    await db.query(`UPDATE pos_tickets SET total = total + 1 WHERE id = $1`, [cardTicket.id]);
    try {
      const bad = (await report('mismatch-count').expect(200)).body;
      expect(bad.count).toBe(1);
      expect(bad.rows[0]).toMatchObject({ ticketId: cardTicket.id, diff: -1 });
    } finally {
      await db.query(`UPDATE pos_tickets SET total = total - 1 WHERE id = $1`, [cardTicket.id]);
    }
  });
});
