/**
 * POS-5: cari hesap (veresiye) uçtan uca — cari kapalıyken 409, müşteri
 * seçilmeden 400, limit aşımı 422 ACCOUNT_LIMIT ve POS_ACCOUNT_MANAGE
 * yetkilinin PIN'iyle aşma (onay kaydı), bakiye artar/azalır, ödeme silinince
 * geri alınır, beş yöntemle tahsilat, cari ekranına yetkisiz 403, panel
 * cari kartında limit alanları ve ekstrede fişe bağlı satır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-5 cari hesap ve limit', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let cashier: Person;
  let manager: Person;
  let deviceToken: string;
  let sC: string;
  let sM: string;
  let kebapId: string;
  let accountMethod: string;
  let partyId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(deviceToken, sC);
  const M = () => terminal(deviceToken, sM);
  const approve = { approval: { membershipId: '', pin: '8642' } };

  const policy = (extra: Record<string, unknown>) =>
    api(A)
      .put('/pos/ops/policy')
      .send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, ...extra })
      .expect(200);

  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][]) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const balanceOf = async (id: string) => (await M().get(`/pos/accounts/${id}`).expect(200)).body.account.balance as number;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Veresiye Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    approve.approval.membershipId = manager.membershipId;
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    accountMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sC = await login(deviceToken, cashier.membershipId, '1357');
    sM = await login(deviceToken, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('cari kapalıyken ödeme 409 ACCOUNTS_DISABLED, cari ekranı da 409', async () => {
    const t = await ticketWith(C(), [[kebapId, 1]]);
    expect((await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod }, 409)).code).toBe('ACCOUNTS_DISABLED');
    expect((await M().get('/pos/accounts').expect(409)).body.code).toBe('ACCOUNTS_DISABLED');
    await policy({ accountsEnabled: true });
    const p = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body.policy;
    expect(p).toMatchObject({ accountsEnabled: true, branchStaffPoints: false, tipDistribution: 'TAKER' });
    expect((await C().get('/pos/terminal/ops').expect(200)).body.policy.accountsEnabled).toBe(true);
  });

  it('cari ekranı POS_ACCOUNT_MANAGE ister; ödeme ekranında seçim POS_TAKE_PAYMENT ile', async () => {
    expect((await C().get('/pos/accounts').expect(403)).body.code).toBe('POS_ACCOUNT_NOT_ALLOWED');
    expect((await C().post('/pos/accounts').send({ name: 'X' }).expect(403)).body.code).toBe('POS_ACCOUNT_NOT_ALLOWED');
    const created = (await M().post('/pos/accounts').send({ name: 'Ahmet Veresiye', phone: '0532 111 22 33' }).expect(200)).body;
    partyId = created.id;
    expect(created).toMatchObject({ name: 'Ahmet Veresiye', balance: 0, allowNegative: false, remainingLimit: 0, overdue: false });
    expect((await M().post('/pos/accounts').send({ name: 'ahmet  veresiye' }).expect(409)).body.code).toBe('PARTY_NAME_IN_USE');
    const pick = (await C().get('/pos/accounts/pick').query({ q: 'ahmet' }).expect(200)).body.items;
    expect(pick).toEqual([expect.objectContaining({ id: partyId, name: 'Ahmet Veresiye', balance: 0 })]);
    expect((await C().get('/pos/accounts/pick').query({ q: '111' }).expect(200)).body.items).toHaveLength(1);
  });

  it('müşteri seçilmeden 400; limit aşımı 422, yetkili PIN ile aşılır ve onay kaydı yazılır', async () => {
    const t = await ticketWith(C(), [[kebapId, 3]]);
    expect((await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod }, 400)).code).toBe('ACCOUNT_REQUIRED');
    const limit = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, partyId }, 422);
    expect(limit).toMatchObject({ code: 'ACCOUNT_LIMIT', balance: 0, remainingLimit: 0, amount: 30_000, approvable: true });
    const approvers = (await C().get('/pos/terminal/approvers').query({ action: 'ACCOUNT_LIMIT' }).expect(200)).body;
    expect(approvers.map((a: any) => a.name)).toEqual(['Mine Müdür']);
    const ops = (await C().get('/pos/terminal/ops').expect(200)).body;
    expect(ops.can).toMatchObject({ takePayment: true, accountManage: false, unpaid: false });
    expect(ops.reasons.PAYMENT_EDIT.map((r: any) => r.name)).toContain('Yanlış yöntem');
    const ok = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, partyId, ...approve });
    expect(ok.ticket.status).toBe('PAID');
    expect(await balanceOf(partyId)).toBe(-30_000);
    const ap = (await db.query(`SELECT action, reasons, approver_name, amount FROM pos_approvals WHERE ticket_id = $1 AND status = 'APPROVED'`, [t.id])).rows;
    expect(ap).toEqual([{ action: 'ACCOUNT_LIMIT', reasons: ['LIMIT'], approver_name: 'Mine Müdür', amount: 30_000 }]);
    const pay = (await db.query(`SELECT party_id, kind FROM pos_ticket_payments WHERE ticket_id = $1`, [t.id])).rows[0];
    expect(pay).toEqual({ party_id: partyId, kind: 'ACCOUNT' });
  });

  it('panelde limit: eksi bakiyeye izin + borç limiti; limit içinde geçer, aşınca 422 kalan limitle', async () => {
    const upd = (await api(A).patch(`/finance/parties/${partyId}`).send({ allowNegative: true, creditLimit: 50_000 }).expect(200)).body;
    expect(upd).toMatchObject({ posAccount: true, allowNegative: true, creditLimit: 50_000 });
    const t1 = await ticketWith(C(), [[kebapId, 1]]);
    await cmd(C(), t1, { type: 'PAY', paymentMethodId: accountMethod, partyId });
    expect(await balanceOf(partyId)).toBe(-40_000);
    const t2 = await ticketWith(C(), [[kebapId, 2]]);
    const r = await cmd(C(), t2, { type: 'PAY', paymentMethodId: accountMethod, partyId }, 422);
    expect(r).toMatchObject({ code: 'ACCOUNT_LIMIT', remainingLimit: 10_000 });
    // Kendi PIN'iyle limit aşılamaz.
    expect((await cmd(C(), t2, { type: 'PAY', paymentMethodId: accountMethod, partyId, approval: { membershipId: cashier.membershipId, pin: '1357' } }, 400)).code).toBe('POS_APPROVER_SELF');
  });

  it('ödeme silinince cari harcaması geri alınır; bakiye eski haline döner', async () => {
    const before = await balanceOf(partyId);
    const t = await ticketWith(M(), [[kebapId, 1]]);
    const paid = await cmd(M(), t, { type: 'PAY', paymentMethodId: accountMethod, partyId, mode: 'AMOUNT', amount: 4_000 });
    expect(paid.ticket.status).toBe('OPEN');
    expect(await balanceOf(partyId)).toBe(before - 4_000);
    const pid = paid.ticket.payments.find((p: any) => p.kind === 'ACCOUNT').id;
    await cmd(M(), paid.ticket, { type: 'PAYMENT_VOID', paymentId: pid, reason: 'Yanlış yöntem' });
    expect(await balanceOf(partyId)).toBe(before);
    const e = (await db.query(`SELECT reversed_at IS NOT NULL AS r FROM pos_account_entries WHERE payment_id = $1`, [pid])).rows;
    expect(e).toEqual([{ r: true }]);
  });

  it('tahsilat beş yöntemle; bakiye artar, detayda fişe bağlı hareketler', async () => {
    const before = await balanceOf(partyId);
    for (const method of ['CASH', 'CARD', 'EFT', 'PAID_TO_ACCOUNT', 'OTHER']) {
      const r = (await M().post(`/pos/accounts/${partyId}/collect`).send({ amount: 1_000, method, note: 'tahsilat' }).expect(200)).body;
      expect(r.entry).toMatchObject({ kind: 'COLLECTION', method, amount: 1_000 });
    }
    expect((await M().post(`/pos/accounts/${partyId}/collect`).send({ amount: 1_000, method: 'BITCOIN' }).expect(400)).body).toBeDefined();
    expect((await C().post(`/pos/accounts/${partyId}/collect`).send({ amount: 1_000, method: 'CASH' }).expect(403)).body.code).toBe('POS_ACCOUNT_NOT_ALLOWED');
    const d = (await M().get(`/pos/accounts/${partyId}`).expect(200)).body;
    expect(d.account.balance).toBe(before + 5_000);
    expect(d.entries[0]).toMatchObject({ kind: 'COLLECTION', methodLabel: 'Diğer', balanceAfter: before + 5_000 });
    const charge = d.entries.find((e: any) => e.kind === 'CHARGE' && !e.reversed);
    expect(charge.ticketNumber).toEqual(expect.any(Number));
    expect(charge.saleId).toEqual(expect.any(String));
    const list = (await M().get('/pos/accounts').expect(200)).body;
    expect(list.items.find((i: any) => i.id === partyId)).toMatchObject({ balance: before + 5_000, creditLimit: 50_000 });
  });

  it('panel: cari kartında satış ekranı özeti, ekstrede fiş satırı (saleId) ve cari raporu', async () => {
    const det = (await api(A).get(`/finance/parties/${partyId}`).expect(200)).body;
    expect(det.pos).toMatchObject({ enabled: true, balance: expect.any(Number) });
    const st = (await api(A).get(`/finance/parties/${partyId}/statement`).expect(200)).body;
    const row = st.pos.rows.find((r: any) => r.kind === 'CHARGE' && !r.reversed);
    expect(row).toMatchObject({ ticketNumber: expect.any(Number), saleId: expect.any(String), debit: expect.any(Number) });
    expect(st.pos.closing).toBe(det.pos.balance);
    const sale = (await db.query(`SELECT id FROM sales WHERE id = $1`, [row.saleId])).rows;
    expect(sale).toHaveLength(1);
    const rep = (await api(A).get('/pos-admin/reports/accounts').query({ businessId: A.businessId }).expect(200)).body;
    expect(rep.rows).toEqual([expect.objectContaining({ partyId, name: 'Ahmet Veresiye', balance: det.pos.balance })]);
    const csv = await api(A).get('/pos-admin/reports/accounts').query({ businessId: A.businessId, format: 'csv' }).expect(200);
    expect(csv.headers['content-type']).toMatch(/csv/);
    expect(csv.text).toContain('Ahmet Veresiye');
    // Satış raporu yetkisi olmayan personel göremez.
    await kit.api(cashier).get('/pos-admin/reports/accounts').query({ businessId: A.businessId }).expect(403);
  });
});
