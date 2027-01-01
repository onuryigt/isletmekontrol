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
    expect((await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Örnek Yazılım A.Ş.', taxId: '1234567891' }).expect(400)).body.code).toBe('TAX_ID_INVALID');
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

  it('öğünde en yüksek karşılama: oranla ve oransız; kalan çalışandan alınır, boş bırakılınca sınır kalkar', async () => {
    const patch = (body: object, status = 200) => api(A).patch(`/finance/corporate/companies/${companyId}`).send(body).expect(status);
    await patch({ subsidyType: 'PERCENT', subsidyValue: 5_000, maxPerMeal: 6_000 });
    const look = async (t: any) => (await C().post('/pos/corporate/lookup').send({ code: 'AB-101', ticketId: t.id }).expect(200)).body;
    // Yarısı 5.000: sınırın altında. 20.000'in yarısı 10.000: 6.000'de kesilir.
    expect(await look(await ticketWith([[kebapId, 1]]))).toMatchObject({ companyShare: 5_000, employeeShare: 5_000 });
    const t = await ticketWith([[kebapId, 2]]);
    expect(await look(t)).toMatchObject({ companyShare: 6_000, employeeShare: 14_000, company: { maxPerMeal: 6_000 } });
    expect(await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: 6_001 }, 422)).toMatchObject({ code: 'CORPORATE_SHARE_EXCEEDED', companyShare: 6_000 });
    const paid = await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: 6_000 });
    // Aynı adisyonda ikinci kez de aşılamaz.
    expect(await cmd(C(), paid.ticket, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: 1 }, 422)).toMatchObject({ code: 'CORPORATE_SHARE_EXCEEDED', companyShare: 0 });
    // Oran yokken de geçerli: tamamı şirkete, en çok bu kadar.
    await patch({ subsidyType: 'NONE', subsidyValue: 0 });
    expect(await look(await ticketWith([[kebapId, 1]]))).toMatchObject({ companyShare: 6_000, employeeShare: 4_000 });
    for (const bad of [0, -5, 1.5]) await patch({ maxPerMeal: bad }, 400);
    await patch({ maxPerMeal: null });
    expect((await detail()).company.maxPerMeal).toBeNull();
    expect(await look(await ticketWith([[kebapId, 1]]))).toMatchObject({ companyShare: 10_000, employeeShare: 0 });
  });

  it('en çok çalışan: aşan ekleme ve etkinleştirme 409, pasif sayılmaz, aynı anda eklemede de aşılmaz', async () => {
    const c = (await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Küçük Ofis', maxEmployees: 2 }).expect(201)).body.id;
    const add = (code: string, extra: object = {}) => api(A).post(`/finance/corporate/companies/${c}/employees`).send({ fullName: `Kişi ${code}`, code, ...extra });
    const results = await Promise.all(['KO-1', 'KO-2', 'KO-3', 'KO-4'].map((code) => add(code)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 201, 409, 409]);
    expect(results.find((r) => r.status === 409)!.body).toMatchObject({ code: 'CORPORATE_EMPLOYEE_LIMIT', maxEmployees: 2 });
    const passive = (await add('KO-9', { active: false }).expect(201)).body.id;
    const patch = (id: string, body: object, status: number) => api(A).patch(`/finance/corporate/employees/${id}`).send(body).expect(status);
    expect((await patch(passive, { active: true }, 409)).body.code).toBe('CORPORATE_EMPLOYEE_LIMIT');
    const first = results.find((r) => r.status === 201)!.body.id;
    await patch(first, { fullName: 'Yeni Ad' }, 200);
    await patch(first, { active: false }, 200);
    await patch(passive, { active: true }, 200);
    // Sınır düşürülünce var olan çalışan kesilmez, yenisi eklenmez.
    await api(A).patch(`/finance/corporate/companies/${c}`).send({ maxEmployees: 1 }).expect(200);
    const d = (await api(A).get(`/finance/corporate/companies/${c}`).expect(200)).body;
    expect(d.company).toMatchObject({ maxEmployees: 1, activeEmployees: 2, employees: 3 });
    await add('KO-7').expect(409);
    await api(A).patch(`/finance/corporate/companies/${c}`).send({ maxEmployees: null }).expect(200);
    await add('KO-7').expect(201);
  });

  it('çalışanın e-postası ve rolü saklanır, uygulamaya kaydı görünür; e-posta günlüğe yazılmaz', async () => {
    const patch = (body: object, status = 200) => api(A).patch(`/finance/corporate/employees/${ayseId}`).send(body).expect(status);
    const ayse = async () => (await detail()).employees.find((e: any) => e.id === ayseId);
    expect(await ayse()).toMatchObject({ email: null, role: 'EMPLOYEE', app: null });
    await patch({ email: ' Ayse@Ornek.test ', role: 'MANAGER' });
    expect(await ayse()).toMatchObject({ email: 'ayse@ornek.test', role: 'MANAGER', app: null });
    await patch({ email: 'yanlış' }, 400);
    await patch({ role: 'PATRON' }, 400);
    await api(A).put('/modules/LOYALTY').send({ enabled: true }).expect(200);
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, active: true, name: 'Kart', type: 'POINTS', earnRateBp: 1000 }).expect(200);
    const member = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name: 'Ayşe', phone: '0532 111 22 33', consent: true }).expect(201)).body;
    await db.query(`INSERT INTO pos_member_wallets (account_id, member_id, email) VALUES ($1, $2, 'ayse@ornek.test')`, [A.accountId, member.id]);
    expect((await ayse()).app).toBe('UNVERIFIED');
    await db.query(`UPDATE pos_member_wallets SET verified_at = now() WHERE member_id = $1`, [member.id]);
    expect((await ayse()).app).toBe('VERIFIED');
    // Başka işletmenin üyesi ya da silinen üye sayılmaz.
    await db.query(`UPDATE loyalty_members SET archived_at = now() WHERE id = $1`, [member.id]);
    expect((await ayse()).app).toBeNull();
    await db.query(`UPDATE loyalty_members SET archived_at = NULL WHERE id = $1`, [member.id]);
    await patch({ fullName: 'Ayşe Yılmaz' });
    expect(await ayse()).toMatchObject({ email: 'ayse@ornek.test', role: 'MANAGER' });
    const logs = (await db.query(`SELECT meta::text AS m FROM audit_logs WHERE action = 'corporate.employee_saved'`)).rows.map((r) => r.m).join(' ');
    expect(logs).not.toMatch(/ornek\.test/i);
    expect(logs).toContain('emailChanged');
  });

  it('puan anahtarı: kapalıysa şirketin ödediği pay puan kazandırmaz, çalışanın ödediği kazandırır; iade aynı orandan döner', async () => {
    const member = (await db.query(`SELECT id, code FROM loyalty_members WHERE account_id = $1`, [A.accountId])).rows[0];
    const cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((x: any) => x.kind === 'CASH').id;
    const earned = async (t: any) => (await db.query(`SELECT x.points FROM loyalty_transactions x JOIN sales s ON s.id = x.sale_id WHERE s.external_id = $1 AND x.kind = 'EARN' AND x.reversed_at IS NULL`, [t.id])).rows.map((r) => r.points);
    const promised: unknown[] = [];
    const sell = async (corporate: number) => {
      let t = await ticketWith([[kebapId, 1]]);
      t = (await cmd(C(), t, { type: 'SET_CUSTOMER', customer: member.code })).ticket;
      t = (await cmd(C(), t, { type: 'PAY', paymentMethodId: accountMethod, employeeCode: 'AB-101', mode: 'AMOUNT', amount: corporate, ...approve })).ticket;
      if (corporate < 10_000) promised.push((await C().get(`/pos/tickets/${t.id}/loyalty`).expect(200)).body.earn);
      return corporate < 10_000 ? (await cmd(C(), t, { type: 'PAY', paymentMethodId: cash })).ticket : t;
    };
    expect((await detail()).company.earnPoints).toBe(true);
    expect(await earned(await sell(6_000))).toEqual([1_000]);
    await api(A).patch(`/finance/corporate/companies/${companyId}`).send({ earnPoints: false }).expect(200);
    const mixed = await sell(6_000);
    expect(await earned(mixed)).toEqual([400]);
    // Şirketin payı puan kazandırmıyorsa kasada kazanım sözü verilmez.
    expect(promised).toEqual([{ type: 'POINTS', points: 1_000 }, null]);
    expect(await earned(await sell(10_000))).toEqual([0]);
    // Anahtar sonradan açılsa da kapanan adisyonun puanı değişmez.
    await api(A).patch(`/finance/corporate/companies/${companyId}`).send({ earnPoints: true }).expect(200);
    const balance = async () => (await db.query(`SELECT balance FROM loyalty_members WHERE id = $1`, [member.id])).rows[0].balance;
    const before = await balance();
    await cmd(terminal(deviceToken, sM), mixed, { type: 'REFUND', lines: [{ lineId: mixed.lines[0].id, quantity: 1 }], reason: 'Müşteri iade etti' });
    expect(await balance()).toBe(before - 400);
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

  it('son dört hafta: azalan şirket ve gelmeyi bırakan çalışan; geri alınan harcama ve bugün sayılmaz', async () => {
    const trend = async () => (await api(A).get('/finance/corporate/trend').query({ businessId: A.businessId }).expect(200)).body;
    const c = (await api(A).post('/finance/corporate/companies').send({ businessId: A.businessId, title: 'Azalan Ltd.', contactName: 'Ece', contactPhone: '0212 111 11 11' }).expect(201)).body;
    const add = async (fullName: string, code: string) => (await api(A).post(`/finance/corporate/companies/${c.id}/employees`).send({ fullName, code }).expect(201)).body.id as string;
    const [gelen, birakan] = [await add('Gelen Kişi', 'AZ-1'), await add('Bırakan Kişi', 'AZ-2')];
    const day = (ago: number) => new Date(Date.now() + 3 * 3600_000 - ago * 86_400_000).toISOString().slice(0, 10);
    const eat = (employeeId: string, ago: number, entry: 'CHARGE' | 'REVERSED' = 'CHARGE') => {
      const payment = randomUUID();
      return db.query(`WITH e AS (INSERT INTO pos_account_entries (id, account_id, business_id, branch_id, party_id, kind, amount, payment_id, by_name, reversed_at) VALUES (gen_random_uuid(), $1, $2, $3, $4, 'CHARGE', -10000, $5, 'Test', $6))
        INSERT INTO corporate_meal_usages (id, account_id, business_id, company_id, employee_id, party_id, branch_id, payment_id, amount, business_date, month) VALUES (gen_random_uuid(), $1, $2, $7, $8, $4, $3, $5, 10000, $9, $10)`,
      [A.accountId, A.businessId, A.branchId, c.partyId, payment, entry === 'REVERSED' ? new Date().toISOString() : null, c.id, employeeId, day(ago), day(ago).slice(0, 7)]);
    };
    for (let i = 0; i < 20; i++) { await eat(gelen, 30 + i); await eat(birakan, 30 + i); }
    for (let i = 0; i < 8; i++) await eat(gelen, 2 + i);
    await eat(birakan, 3, 'REVERSED');
    const out = await trend();
    expect(out).toMatchObject({ from: day(28), to: day(1) });
    expect(out.items.find((x: any) => x.companyId === c.id)).toEqual({
      companyId: c.id, title: 'Azalan Ltd.', contactName: 'Ece', contactPhone: '0212 111 11 11', falling: true, unused: 0,
      last: { meals: 8, amount: 80_000, employees: 1 }, before: { meals: 40, amount: 400_000, employees: 2 }, stopped: [{ name: 'Bırakan Kişi', lastDay: day(30) }], stoppedCount: 1,
    });
    // Bugün dönemin sayısına girmez, ama bugün gelen çalışan bırakmamıştır.
    await eat(birakan, 0);
    expect((await trend()).items.find((x: any) => x.companyId === c.id)).toMatchObject({ last: { meals: 8 }, stopped: [], stoppedCount: 0 });
    const list = async (who = A) => (await api(who).get('/finance/corporate/companies').query({ businessId: A.businessId }).expect(200)).body;
    expect((await list()).trend).toBe(true);
    await api(A).patch(`/finance/corporate/companies/${c.id}`).send({ active: false }).expect(200);
    expect((await trend()).items.filter((x: any) => x.companyId === c.id)).toEqual([]);
    await api(B).get('/finance/corporate/trend').query({ businessId: A.businessId }).expect(403);
    // Başka şubeyi görmeyen kişiye özet verilmez: çalışan orada yiyor olabilir.
    const extra = (await db.query(`INSERT INTO branches (id, account_id, business_id, name, updated_at) VALUES (gen_random_uuid(), $1, $2, 'İkinci', now()) RETURNING id`, [A.accountId, A.businessId])).rows[0].id;
    const products = `/finance/parties/${c.partyId}/pos-products`;
    expect((await api(manager as never).get(products).expect(200)).body.dropped).toBe(false);
    await api(manager as never).get(products + '/dropped').expect(403);
    expect((await api(A).get(products).expect(200)).body.dropped).toBe(true);
    await api(manager as never).get('/finance/corporate/trend').query({ businessId: A.businessId }).expect(403);
    await db.query('DELETE FROM branches WHERE id = $1', [extra]);
  });
});
