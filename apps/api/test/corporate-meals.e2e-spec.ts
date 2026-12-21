/**
 * Anlaşmalı şirket / kurumsal yemek uçtan uca: panelde şirket (yeni cari
 * açılır) ve çalışan kartı, kod benzersizliği, satış ekranında kodla arama,
 * cari ödemesinde çalışan koduyla harcama (cari borç + kullanım satırı),
 * çalışan aylık limiti (422, yetkili PIN'iyle aşma ve onay kaydı), REJECT
 * ayarında onaysız ret, günlük öğün sınırı, sübvansiyon payı, ödeme
 * silinince kullanımın düşmesi, aylık özet ve ekstre (XLSX/PDF), kişisel
 * verinin denetim günlüğüne yazılmaması ve hesap ayrımı.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('anlaşmalı şirket / kurumsal yemek', () => {
  let app: INestApplication;
  let A: SignedUp;
  let B: SignedUp;
  let db: Client;
  let cashier: Person;
  let manager: Person;
  let deviceToken: string;
  let sC: string;
  let sM: string;
  let kebapId: string;
  let accountMethod: string;
  let companyId: string;
  let partyId: string;
  let ayseId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const C = () => terminal(deviceToken, sC);
  const approve = { approval: { membershipId: '', pin: '8642' } };

  async function ticketWith(items: [string, number][]) {
    const t = C();
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    return (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
  }
  const detail = async () => (await api(A).get(`/finance/corporate/companies/${companyId}`).expect(200)).body;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kurumsal Lokanta');
    B = await signup(app, 'Başka Hesap');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    cashier = await invite('Personel', [{ branchId: A.branchId }], 'Ali Kasiyer');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    approve.approval.membershipId = manager.membershipId;
    await api(A).put(`/pos/staff/${cashier.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    accountMethod = (await api(A).post('/pos/payment-methods').send({ businessId: A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    await api(A)
      .put('/pos/ops/policy')
      .send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true })
      .expect(200);
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sC = await login(deviceToken, cashier.membershipId, '1357');
    sM = await login(deviceToken, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('şirket kartı yeni cari açar (satış ekranında cari, eksi bakiye); çalışan kodu işletmede benzersiz', async () => {
    const empty = (await api(A).get('/finance/corporate/companies').query({ businessId: A.businessId }).expect(200)).body;
    expect(empty).toMatchObject({ items: [], canManage: true, accountsEnabled: true });
    await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId }).expect(400);
    await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Örnek Yazılım A.Ş.', taxId: '123' }).expect(400);
    await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'X', contractStart: '2027-02-01', contractEnd: '2027-01-01' }).expect(400);
    const created = (
      await api(A)
        .post('/finance/corporate/companies')
        .send({ businessId: A.businessId, title: 'Örnek Yazılım A.Ş.', taxId: '1234567890', contactName: 'Zeynep İK', contactPhone: '0212 000 00 00', monthlyLimit: 100_000, employeeMonthlyLimit: 25_000, overLimit: 'APPROVAL' })
        .expect(201)
    ).body;
    companyId = created.id;
    partyId = created.partyId;
    const party = (await db.query(`SELECT name, pos_account, allow_negative, is_customer, tax_id FROM ledger_parties WHERE id = $1`, [partyId])).rows[0];
    expect(party).toEqual({ name: 'Örnek Yazılım A.Ş.', pos_account: true, allow_negative: true, is_customer: true, tax_id: '1234567890' });
    // Aynı cariye ikinci şirket bağlanamaz.
    expect((await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Başka', partyId }).expect(409)).body.code).toBe('CORPORATE_PARTY_IN_USE');
    ayseId = (await api(A).post(`/finance/corporate/companies/${companyId}/employees`).send({ fullName: 'Ayşe Yılmaz', code: ' ab-100 ' }).expect(201)).body.id;
    await api(A).post(`/finance/corporate/companies/${companyId}/employees`).send({ fullName: 'Can Demir', code: 'AB-101', monthlyLimit: 40_000 }).expect(201);
    expect((await api(A).post(`/finance/corporate/companies/${companyId}/employees`).send({ fullName: 'Kopya', code: 'ab-100' }).expect(409)).body.code).toBe('CORPORATE_CODE_IN_USE');
    const d = await detail();
    expect(d.employees.map((e: any) => [e.fullName, e.code, e.effectiveLimit, e.usesCompanyLimit])).toEqual([
      ['Ayşe Yılmaz', 'AB-100', 25_000, true],
      ['Can Demir', 'AB-101', 40_000, false],
    ]);
    // Kişisel veri (ad, kod) denetim günlüğüne yazılmaz.
    const logs = (await db.query(`SELECT meta::text AS m FROM audit_logs WHERE action = 'corporate.employee_saved'`)).rows.map((r) => r.m).join(' ');
    expect(logs).not.toMatch(/Ayşe|Yılmaz|AB-100/);
  });

  it('satış ekranında kodla arama: kalan limitler ve şirket payı; yetki ve bilinmeyen kod', async () => {
    const t = await ticketWith([[kebapId, 1]]);
    const r = (await C().post('/pos/corporate/lookup').send({ code: 'ab-100', ticketId: t.id }).expect(200)).body;
    expect(r).toMatchObject({ usable: true, partyId, employee: { fullName: 'Ayşe Yılmaz' }, employeeRemaining: 25_000, companyRemaining: 100_000, companyShare: 10_000, employeeShare: 0, withinLimits: true });
    expect((await C().post('/pos/corporate/lookup').send({ code: 'YOK-1' }).expect(404)).body.code).toBe('CORPORATE_EMPLOYEE_NOT_FOUND');
  });

  it('çalışan koduyla cariye yazar; çalışan aylık limiti aşılınca 422, yetkili PIN ile aşılır', async () => {
    const t1 = await ticketWith([[kebapId, 2]]);
    const paid = await cmd(C(), t1, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'ab-100' });
    expect(paid.ticket.status).toBe('PAID');
    const pay = (await db.query(`SELECT party_id FROM pos_ticket_payments WHERE ticket_id = $1`, [t1.id])).rows[0];
    expect(pay.party_id).toBe(partyId);
    let d = await detail();
    expect(d.company).toMatchObject({ used: 20_000, fill: 20, balance: -20_000 });
    expect(d.employees.find((e: any) => e.id === ayseId)).toMatchObject({ used: 20_000, remaining: 5_000, fill: 80, meals: 1 });

    const t2 = await ticketWith([[kebapId, 1]]);
    const lim = await cmd(C(), t2, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-100' }, 422);
    expect(lim).toMatchObject({ code: 'CORPORATE_LIMIT', reasons: ['EMPLOYEE_LIMIT'], employeeRemaining: 5_000, approvable: true });
    // Başka carinin kimliğiyle karıştırılamaz.
    expect((await cmd(C(), t2, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-100', partyId: randomUUID() }, 400)).code).toBe('CORPORATE_PARTY_MISMATCH');
    const ok = await cmd(C(), t2, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-100', ...approve });
    expect(ok.ticket.status).toBe('PAID');
    const ap = (await db.query(`SELECT action, approver_name FROM pos_approvals WHERE ticket_id = $1`, [t2.id])).rows;
    expect(ap).toEqual([{ action: 'CORPORATE_LIMIT', approver_name: 'Mine Müdür' }]);
    const u = (await db.query(`SELECT approval_id IS NOT NULL AS a, month, amount FROM corporate_meal_usages WHERE ticket_id = $1`, [t2.id])).rows[0];
    expect(u).toMatchObject({ a: true, amount: 10_000 });
    d = await detail();
    expect(d.employees.find((e: any) => e.id === ayseId)).toMatchObject({ used: 30_000, remaining: 0, fill: 120, meals: 2 });
  });

  it('REJECT ayarında onayla da aşılamaz; günlük öğün sınırı; sübvansiyon payı', async () => {
    await api(A).patch(`/finance/corporate/companies/${companyId}`).send({ overLimit: 'REJECT', dailyMealLimit: 1, subsidyType: 'PERCENT', subsidyValue: 5_000 }).expect(200);
    const t = await ticketWith([[kebapId, 1]]);
    const rej = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-100', ...approve }, 422);
    expect(rej).toMatchObject({ code: 'CORPORATE_SHARE_EXCEEDED', companyShare: 5_000 });
    const rej2 = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-100', mode: 'AMOUNT', amount: 5_000, ...approve }, 422);
    expect(rej2).toMatchObject({ code: 'CORPORATE_LIMIT', approvable: false });
    expect(rej2.reasons).toEqual(expect.arrayContaining(['EMPLOYEE_LIMIT', 'DAILY_MEALS']));
    // Can: kişisel limit 40.000; bugün ilk öğün → şirket payı yarısı geçer.
    const half = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: 5_000 });
    expect(half.ticket.status).toBe('OPEN');
    const lk = (await C().post('/pos/corporate/lookup').send({ code: 'AB-101', ticketId: t.id }).expect(200)).body;
    expect(lk).toMatchObject({ companyShare: 0, employeeShare: 5_000, mealsToday: 1 });
    await api(A).patch(`/finance/corporate/companies/${companyId}`).send({ active: false }).expect(200);
    expect((await C().post('/pos/corporate/lookup').send({ code: 'AB-101' }).expect(200)).body).toMatchObject({ usable: false, problem: { code: 'CORPORATE_INACTIVE' } });
    const t3 = await ticketWith([[kebapId, 1]]);
    expect((await cmd(C(), t3, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101' }, 422)).code).toBe('CORPORATE_INACTIVE');
    await api(A).patch(`/finance/corporate/companies/${companyId}`).send({ active: true, overLimit: 'APPROVAL', dailyMealLimit: null, subsidyType: 'NONE', subsidyValue: 0 }).expect(200);
  });

  it('ödeme silinince kullanım düşer (satır kalır, etkin tutar 0)', async () => {
    const before = (await detail()).company.used;
    const t = await ticketWith([[kebapId, 1]]);
    const paid = await cmd(terminal(deviceToken, sM), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: 4_000 });
    expect((await detail()).company.used).toBe(before + 4_000);
    const pid = paid.ticket.payments.find((p: any) => p.kind === 'ACCOUNT').id;
    await cmd(terminal(deviceToken, sM), paid.ticket, { type: 'PAYMENT_VOID', paymentId: pid, reason: 'Yanlış yöntem' });
    expect((await detail()).company.used).toBe(before);
    expect((await db.query(`SELECT count(*)::int AS n FROM corporate_meal_usages WHERE payment_id = $1`, [pid])).rows[0].n).toBe(1);
  });

  it('aylık özet, ekstre (XLSX, PDF) ve hesap ayrımı', async () => {
    const d = await detail();
    const month = d.month as string;
    const usage = (await api(A).get('/finance/corporate/usage').query({ businessId: A.businessId, from: month, to: month }).expect(200)).body;
    expect(usage.items).toEqual([expect.objectContaining({ companyId, month, used: d.company.used, limit: 100_000 })]);
    const xlsx = await api(A).get(`/finance/corporate/companies/${companyId}/statement`).query({ month, format: 'xlsx' }).buffer(true).expect(200);
    expect(xlsx.headers['content-type']).toMatch(/spreadsheetml/);
    expect(xlsx.headers['content-disposition']).toContain(`kurumsal-ekstre-`);
    const pdf = await api(A).get(`/finance/corporate/companies/${companyId}/statement`).query({ month, format: 'pdf' }).buffer(true).expect(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    const csv = await api(A).get(`/finance/corporate/companies/${companyId}/statement`).query({ month, format: 'csv' }).expect(200);
    expect(csv.text).toContain('Ayşe Yılmaz');
    // Başka hesap göremez (modülü açık olsa da); yetkisiz personel düzenleyemez.
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B, B).get(`/finance/corporate/companies/${companyId}`).expect(404);
    await kit.api(cashier).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Yetkisiz' }).expect(403);
  });
});
