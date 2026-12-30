/**
 * POS-5: panelden adisyon düzeltme uçtan uca — fişten POS adisyonuna
 * (by-sale), panelden ödeme ekleme (kaynak PANEL, kalan sınırı) ve kapatma
 * (tutar eşitliği), kasa kapanışı onaylıyken 409 CLOSING_LOCKED, kalem
 * kaldırma (sebep zorunlu, ödenmiş kalem 409 LINE_PAID, kapanmış adisyonda
 * REOPEN → VOID_LINE → CLOSE zinciri, TICKET_OVERPAID, 14 gün sınırı) ve geri
 * alma, ödeme silme, yeniden açma (onay kuralı; POS_APPROVE muaf), yetkisiz
 * 403 ve olay günlüğü zaman çizelgesi. Gerçek PostgreSQL ile.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 panelden adisyon düzeltme', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let manager: Person;
  let viewer: Person;
  let cashier: Person;
  let deviceToken: string;
  let sW: string;
  let sM: string;
  let cayId: string;
  let kebapId: string;
  let cash: { id: string };
  let card: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const M = () => terminal(deviceToken, sM);
  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings }).expect(200);

  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const saleIdOf = async (ticketId: string) => (await db.query(`SELECT sale_id FROM pos_tickets WHERE id = $1`, [ticketId])).rows[0].sale_id as string;
  const panelGet = async (ticketId: string, who: { token: string } = A) => (await api(who).get(`/pos-admin/tickets/by-sale/${await saleIdOf(ticketId)}`).expect(200)).body;
  const post = (url: string, body: object = {}, who: { token: string } = A) => api(who).post(url).send(body);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Panel Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).post('/roles').send({ name: 'Raporcu', permissions: [{ permission: 'SALES_VIEW', scope: 'BRANCH' }] }).expect(201);
    await api(A)
      .post('/roles')
      .send({ name: 'Panel Kasası', permissions: ['SALES_VIEW', 'POS_TAKE_PAYMENT', 'POS_REOPEN', 'POS_VOID'].map((permission) => ({ permission, scope: 'BRANCH' })) })
      .expect(201);
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    viewer = await invite('Raporcu', [{ branchId: A.branchId }], 'Rıza Rapor');
    cashier = await invite('Panel Kasası', [{ branchId: A.branchId }], 'Kâmil Kasa');
    for (const [p, pin] of [[waiter, '1357'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    card = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'CARD', name: 'Kart (elle)', terminalType: 'NONE' }).expect(201)).body;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sM = await login(deviceToken, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('fişten adisyon: by-sale adisyonu, olay günlüğünü ve panel bilgisini döner; POS dışı fiş 404', async () => {
    const t = await ticketWith(W(), [[kebapId, 1], [cayId, 2]]);
    const d = await panelGet(t.id);
    expect(d.ticket).toMatchObject({ id: t.id, total: 34_000, status: 'OPEN' });
    expect(d.events.map((e: any) => e.type)).toEqual(['OPEN', 'ADD_ITEM', 'ADD_ITEM']);
    expect(d.events[0]).toMatchObject({ actorName: 'Ali Garson', terminalName: 'Kasa', panel: false, label: 'Adisyon açıldı' });
    // Kasadaki fiş geçmişiyle aynı kayıt: kim, ne zaman, kaçıncı siparişte girdi.
    expect(d.entries).toEqual(d.ticket.lines.map((l: any) => ({ lineId: l.id, byName: 'Ali Garson', at: expect.any(String), round: 1, deviceTime: false })));
    expect(d.entries).toHaveLength(2);
    expect(d.refunds).toEqual([]);
    expect(d.paymentMethods).toEqual(expect.arrayContaining([expect.objectContaining({ id: cash.id, kind: 'CASH', terminalType: expect.any(String) })]));
    expect(d.panel).toMatchObject({ closingLocked: false, editable: true, printable: false, can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true } });
    // Raporcu görür ama düzeltemez.
    const v = await panelGet(t.id, viewer);
    expect(v.panel.can).toEqual({ addPayment: false, close: false, removeLine: false, reopen: false, voidPayment: false, returnPayment: false, matchPayment: false, changeProduct: false });
    await api(A).get(`/pos-admin/tickets/by-sale/${randomUUID()}`).expect(404);
  });

  it('by-sale asıl satışın kayıtlı para birimini döner; iade fişinden gelindiğinde de satışınkini', async () => {
    const t = await ticketWith(W(), [[cayId, 1]]);
    expect((await panelGet(t.id)).currency).toBe('TRY');
    await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(200);
    const saleId = await saleIdOf(t.id);
    // İşletmenin para birimi sonradan değişse de satışınki kalır.
    await db.query("UPDATE sales SET currency = 'EUR' WHERE id = $1", [saleId]);
    expect((await panelGet(t.id)).currency).toBe('EUR');
    const refund = randomUUID();
    await db.query(
      `INSERT INTO sales(id, account_id, business_id, branch_id, source_id, external_id, sold_at, business_date, type, status, total, currency, updated_at)
       SELECT $1::uuid, account_id, business_id, branch_id, source_id, $1::uuid::text, sold_at, business_date, 'RETURN', 'COMPLETED', total, 'USD', now() FROM sales WHERE id = $2`, [refund, saleId]);
    await db.query(
      `INSERT INTO pos_refunds(id, account_id, business_id, branch_id, ticket_id, seq, kind, amount, reason, by_name, sale_id, lines, payments)
       SELECT $1, account_id, business_id, branch_id, id, 1, 'FULL', total, 'Deneme', 'Kasa', $2, '[]', '[]' FROM pos_tickets WHERE id = $3`, [randomUUID(), refund, t.id]);
    const back = (await api(A).get(`/pos-admin/tickets/by-sale/${refund}`).expect(200)).body;
    expect(back).toMatchObject({ currency: 'EUR', ticket: { id: t.id } });
  });

  it('panelden ödeme ekle → kalan sınırı, TICKET_UNBALANCED, kalanın tamamı → kapat; kaynak PANEL ve olay günlüğü sırası', async () => {
    await putSettings({ autoCloseOnPaid: false });
    try {
      const t = await ticketWith(W(), [[kebapId, 1], [cayId, 1]]);
      const over = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id, amount: 40_000 }).expect(422);
      expect(over.body.code).toBe('PAYMENT_EXCEEDS_REMAINING');
      const p1 = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id, amount: 12_000, note: 'Telefonla ödendi' }).expect(200);
      expect(p1.body.ticket).toMatchObject({ paidTotal: 12_000, status: 'OPEN' });
      expect((await post(`/pos-admin/tickets/${t.id}/close`).expect(409)).body.code).toBe('TICKET_UNBALANCED');
      const p2 = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: card.id }).expect(200);
      expect(p2.body.ticket).toMatchObject({ paidTotal: 32_000, status: 'OPEN' });
      const closed = await post(`/pos-admin/tickets/${t.id}/close`).expect(200);
      expect(closed.body.ticket.status).toBe('PAID');
      const pays = (await db.query(`SELECT amount, source, note, taken_by_name FROM pos_ticket_payments WHERE ticket_id = $1 ORDER BY created_at`, [t.id])).rows;
      expect(pays).toEqual([
        { amount: 12_000, source: 'PANEL', note: 'Telefonla ödendi', taken_by_name: 'Hesap Sahibi' },
        { amount: 20_000, source: 'PANEL', note: null, taken_by_name: 'Hesap Sahibi' },
      ]);
      const d = await panelGet(t.id);
      expect(d.events.map((e: any) => e.type)).toEqual(['OPEN', 'ADD_ITEM', 'ADD_ITEM', 'PAY', 'PAY', 'CLOSE']);
      const tail = d.events.slice(3);
      for (const e of tail) expect(e).toMatchObject({ terminalName: 'Panel', actorName: 'Hesap Sahibi', panel: true });
      const at = d.events.map((e: any) => Date.parse(e.at));
      expect([...at].sort((a, b) => a - b)).toEqual(at);
      // Panel işlemi düzenleme kirası bırakmaz.
      expect((await db.query(`SELECT lock_membership_id FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].lock_membership_id).toBeNull();
      expect(d.panel.editUntil).toBeTruthy();
    } finally {
      await putSettings({ autoCloseOnPaid: true });
    }
  });

  it('kasa kapanışı onaylıysa ödeme eklenemez ve kalem kaldırılamaz (409 CLOSING_LOCKED)', async () => {
    const t = await ticketWith(W(), [[cayId, 1]]);
    const day = (await db.query(`SELECT to_char(business_date, 'YYYY-MM-DD') AS d FROM pos_tickets WHERE id = $1`, [t.id])).rows[0].d;
    const closing = (
      await db.query(
        `INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, created_by_name, approved_at, approved_by_name, updated_at)
         VALUES (gen_random_uuid(), $1, $2, $3, $4::date, 'APPROVED', 'Hesap Sahibi', now(), 'Hesap Sahibi', now()) RETURNING id`,
        [A.accountId, A.businessId, A.branchId, day],
      )
    ).rows[0].id;
    try {
      const r = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(409);
      expect(r.body).toMatchObject({ code: 'CLOSING_LOCKED', businessDate: day });
      expect((await post(`/pos-admin/tickets/${t.id}/lines/${t.lines[0].id}/remove`, { reason: 'Yanlış giriş' }).expect(409)).body.code).toBe('CLOSING_LOCKED');
      expect((await panelGet(t.id)).panel).toMatchObject({ closingLocked: true, editable: false });
      // Onay geri alınınca serbest.
      await db.query(`UPDATE cash_closings SET status = 'REOPENED' WHERE id = $1`, [closing]);
      const ok = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(200);
      expect(ok.body.ticket.status).toBe('PAID');
    } finally {
      await db.query(`DELETE FROM cash_closings WHERE id = $1`, [closing]);
    }
  });

  it('kendi açık adisyonundaki panel iptali yeniden okunduğunda geri alınabilir', async () => {
    const m = M();
    let t = (await m.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const menuItemId of [kebapId, cayId]) t = (await cmd(m, t, { type: 'ADD_ITEM', menuItemId })).ticket;
    const lineId = t.lines.find((l: { menuItemId: string }) => l.menuItemId === cayId).id;
    const path = `/pos-admin/tickets/${t.id}/lines/${lineId}`;
    await post(path + '/remove', { reason: 'Yanlış giriş' }, manager).expect(200);
    const detail = await panelGet(t.id);
    expect(detail.panel.restorable).toContain(lineId);
    expect(detail.ticket.removed).toMatchObject([{ id: lineId, kind: 'VOID', total: 2000 }]);
    const back = await post(path + '/restore', {}, manager).expect(200);
    expect(back.body.ticket.total).toBe(32_000);
  });

  it('açık adisyonda kalem kaldır (sebep zorunlu) ve geri al; olay günlüğünde iz', async () => {
    const t = await ticketWith(W(), [[kebapId, 1], [cayId, 2]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/remove`, {}).expect(400);
    const r = await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/remove`, { reason: 'Yanlış giriş', reasonNote: 'panelden' }).expect(200);
    expect(r.body.ticket.total).toBe(4_000);
    expect(r.body.ticket.removed).toEqual([expect.objectContaining({ name: 'Kebap', kind: 'VOID', reason: 'Yanlış giriş', byName: 'Hesap Sahibi' })]);
    const sale = (await db.query(`SELECT total FROM sales WHERE external_id = $1`, [t.id])).rows[0];
    expect(sale.total).toBe(4_000);
    const back = await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/restore`).expect(200);
    expect(back.body.ticket.total).toBe(34_000);
    expect(back.body.ticket.lines.map((l: any) => l.name).sort()).toEqual(['Kebap', 'Çay']);
    expect((await db.query(`SELECT total FROM sales WHERE external_id = $1`, [t.id])).rows[0].total).toBe(34_000);
    // Geri alınmış (iptal edilmemiş) kalem yeniden geri alınamaz.
    expect((await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/restore`).expect(409)).body.code).toBe('POS_RESTORE_INVALID');
    const d = await panelGet(t.id);
    const types = d.events.map((e: any) => e.type);
    expect(types.slice(-2)).toEqual(['VOID_LINE', 'RESTORE_LINE']);
    expect(types).not.toContain('SET_TICKET_NOTE');
    expect(d.events.at(-1)).toMatchObject({ amount: 30_000, terminalName: 'Panel', payload: expect.objectContaining({ name: 'Kebap', quantity: 1 }) });
  });

  it('ödenmiş kalem kaldırılamaz (409 LINE_PAID)', async () => {
    const t = await ticketWith(W(), [[kebapId, 2], [cayId, 1]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const paid = await cmd(W(), t, { type: 'PAY', mode: 'ITEMS', paymentMethodId: cash.id, lines: [{ lineId: kebap.id, quantity: 1 }] });
    expect(paid.ticket.status).toBe('OPEN');
    await W().post(`/pos/tickets/${t.id}/unlock`).expect(200);
    expect((await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/remove`, { reason: 'Yanlış giriş' }).expect(409)).body.code).toBe('LINE_PAID');
    // Ödenmemiş adet kaldırılabilir.
    const one = await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/remove`, { reason: 'Yanlış giriş', quantity: 1 }).expect(200);
    expect(one.body.ticket.total).toBe(32_000);
  });

  it('kapanmış adisyon: tutarlı kalem çıkarılamaz (TICKET_OVERPAID); ikram kalemi zincirle kaldırılır ve geri alınır; 14 gün sonra 409 POS_EDIT_WINDOW', async () => {
    let t = await ticketWith(M(), [[kebapId, 1], [cayId, 1]]);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    t = (await cmd(M(), t, { type: 'TREAT', lineId: cay.id, reason: 'İşletme ikramı' })).ticket;
    expect(t.total).toBe(30_000);
    t = (await cmd(M(), t, { type: 'PAY', mode: 'FULL', paymentMethodId: cash.id })).ticket;
    expect(t.status).toBe('PAID');
    const over = await post(`/pos-admin/tickets/${t.id}/lines/${kebap.id}/remove`, { reason: 'Yanlış giriş' }).expect(409);
    expect(over.body.code).toBe('TICKET_OVERPAID');
    expect((await db.query(`SELECT status, version FROM pos_tickets WHERE id = $1`, [t.id])).rows[0]).toEqual({ status: 'PAID', version: t.version });

    const rm = await post(`/pos-admin/tickets/${t.id}/lines/${cay.id}/remove`, { reason: 'Müşteri vazgeçti' }).expect(200);
    expect(rm.body.chain).toEqual(['REOPEN', 'VOID_LINE', 'CLOSE']);
    expect(rm.body.ticket).toMatchObject({ status: 'PAID', total: 30_000 });
    expect(rm.body.ticket.lines.map((l: any) => l.name)).toEqual(['Kebap']);
    const back = await post(`/pos-admin/tickets/${t.id}/lines/${cay.id}/restore`).expect(200);
    expect(back.body.chain).toEqual(['REOPEN', 'RESTORE_LINE', 'CLOSE']);
    expect(back.body.ticket.status).toBe('PAID');
    expect(back.body.ticket.lines.map((l: any) => l.name).sort()).toEqual(['Kebap', 'Çay']);
    const d = await panelGet(t.id);
    const corr = d.events.filter((e: any) => e.type === 'PANEL_CORRECTION');
    expect(corr.map((e: any) => e.payload.kind)).toEqual(['REMOVE_LINE', 'RESTORE_LINE']);
    expect(corr[0].payload).toMatchObject({ chain: ['REOPEN', 'VOID_LINE', 'CLOSE'], name: 'Çay', panel: true });
    expect(d.events.filter((e: any) => e.type === 'REOPEN').every((e: any) => e.terminalName === 'Panel')).toBe(true);
    // 14 gün geçti.
    await db.query(`UPDATE pos_tickets SET closed_at = now() - interval '15 days' WHERE id = $1`, [t.id]);
    expect((await post(`/pos-admin/tickets/${t.id}/lines/${cay.id}/remove`, { reason: 'Müşteri vazgeçti' }).expect(409)).body.code).toBe('POS_EDIT_WINDOW');
    expect((await panelGet(t.id)).panel.editable).toBe(false);
  });

  it('yetki: yalnız SALES_VIEW olan ödeme ekleyemez, kapatamaz, kalem kaldıramaz (403); şube dışı adisyon 404', async () => {
    const t = await ticketWith(W(), [[cayId, 1]]);
    await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }, viewer).expect(403);
    await post(`/pos-admin/tickets/${t.id}/close`, {}, viewer).expect(403);
    await post(`/pos-admin/tickets/${t.id}/lines/${t.lines[0].id}/remove`, { reason: 'Yanlış giriş' }, viewer).expect(403);
    await post(`/pos-admin/tickets/${t.id}/reopen`, { reason: 'Yanlış kapatıldı' }, viewer).expect(403);
    await post(`/pos-admin/tickets/${randomUUID()}/payments`, { paymentMethodId: cash.id }).expect(404);
  });

  it('ödeme sil ve yeniden aç: onay kuralı açıkken POS_APPROVE olmayan 403 POS_APPROVAL_REQUIRED, yönetici muaf', async () => {
    let t = await ticketWith(W(), [[kebapId, 1]]);
    const p = await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: card.id, amount: 10_000 }).expect(200);
    const payId = p.body.ticket.payments[0].id;
    const v = await post(`/pos-admin/tickets/${t.id}/payments/${payId}/void`, { reason: 'Yanlış tutar' }).expect(200);
    expect(v.body.ticket.paidTotal).toBe(0);
    expect((await db.query(`SELECT status, void_reason FROM pos_ticket_payments WHERE id = $1`, [payId])).rows[0]).toEqual({ status: 'VOIDED', void_reason: 'Yanlış tutar' });
    // Kapat → yeniden aç.
    t = (await post(`/pos-admin/tickets/${t.id}/payments`, { paymentMethodId: cash.id }).expect(200)).body.ticket;
    expect(t.status).toBe('PAID');
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'REOPEN', enabled: true, threshold: 0 }] }).expect(200);
    try {
      await post(`/pos-admin/tickets/${t.id}/reopen`, {}).expect(400);
      const need = await post(`/pos-admin/tickets/${t.id}/reopen`, { reason: 'Yanlış kapatıldı' }, cashier).expect(403);
      expect(need.body.code).toBe('POS_APPROVAL_REQUIRED');
      const ok = await post(`/pos-admin/tickets/${t.id}/reopen`, { reason: 'Yanlış kapatıldı' }, manager).expect(200);
      expect(ok.body.ticket).toMatchObject({ status: 'OPEN', reopenCount: 1 });
      const d = await panelGet(t.id);
      expect(d.events.at(-1)).toMatchObject({ type: 'REOPEN', actorName: 'Mine Müdür', terminalName: 'Panel' });
      // Kalan 0: panelden kapatılır.
      expect((await post(`/pos-admin/tickets/${t.id}/close`, {}, cashier).expect(200)).body.ticket.status).toBe('PAID');
    } finally {
      await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'REOPEN', enabled: false, threshold: 0 }] }).expect(200);
    }
  });
});
