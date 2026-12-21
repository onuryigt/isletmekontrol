/**
 * k4-muhasebe (kapatma turu): B13 vade hatırlatmasının borçluya e-posta/SMS
 * ile gitmesi, C6 sipariş mal kabulünde fiyat sapması onayı, D4 bekleyen
 * sürüm kutusunda not gereği, 41 gelir kaynağında önceki döneme göre değişim,
 * 49–50 tüketim raporundan eyleme ve fatura fiyat sapmasında birim çevirme.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { FinanceControlsService } from '../src/finance/controls/controls.service';
import { vknCheckDigit } from '../src/finance/ledger';
import { MemoryMailSender } from '../src/mail/mail';
import { MemorySmsSender } from '../src/phone/sms';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

jest.setTimeout(120_000);

const TZ = 'Europe/Istanbul';
const DAY = 86_400_000;
const istDay = (offset = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + offset * DAY));

describe('k4-muhasebe', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let manager: { token: string };
  let unit: Record<string, string>;
  let merkez: string;
  let cat: string;
  let supplier: string;
  const mail = new MemoryMailSender();
  const sms = new MemorySmsSender();
  const api = (x: { token: string }, acc: SignedUp = A) => as(app, x.token, acc.accountId);
  const product = async (name: string, unitAbbr: string, extra: object = {}) =>
    (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[unitAbbr], ...extra }).expect(201)).body.id as string;

  beforeAll(async () => {
    app = await createTestApp({ mail, sms });
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Kapanış Kafe');
    B = await signup(app, 'Komşu Kafe');
    for (const x of [A, B]) {
      await api(x, x).put('/modules/STOCK').send({ enabled: true }).expect(200);
      await api(x, x).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    }
    const roles = await api(A).get('/roles').expect(200);
    const roleId = roles.body.find((r: any) => r.name === 'İşletme Yöneticisi').id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('k4m'), roleId, units: [{ businessId: A.businessId }] }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: 'İkinci Yetkili', password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    manager = { token: acc.body.accessToken };
    const units = await api(A).get('/stock/units').expect(200);
    unit = Object.fromEntries(units.body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = await api(A).get('/stock/warehouses').expect(200);
    merkez = whs.body.items.find((w: any) => w.isSales).id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
    supplier = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Değirmen Toptan', isSupplier: true }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('B13: borçluya e-posta/SMS varsayılan kapalı; açılınca bir kez gider ve kayda düşer; cari kapatabilir; borcumuz için gitmez', async () => {
    const svc = app.get(FinanceControlsService);
    const settings = (await api(A).get('/finance/control-settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(settings).toMatchObject({ dueReminderEmail: false, dueReminderSms: false });
    const customer = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Müşteri Ayşe', isCustomer: true, email: 'ayse@musteri.test', phone: '0532 123 45 67' }).expect(201)).body.id;
    const sendsOf = async () => (await db.query(`SELECT channel, recipient, status, party_id FROM ledger_due_reminder_sends WHERE account_id = $1 ORDER BY channel`, [A.accountId])).rows;

    // Kanallar kapalıyken yalnız panel bildirimi.
    await api(A).post(`/finance/parties/${customer}/payment-promises`).send({ side: 'RECEIVABLE', promiseDate: istDay(), amount: 15_000 }).expect(201);
    const mailBefore = mail.sent.length;
    await svc.runDueReminders();
    expect(await sendsOf()).toHaveLength(0);
    expect(mail.sent.length).toBe(mailBefore);

    await api(A).put('/finance/control-settings').send({ businessId: A.businessId, dueReminderEmail: true, dueReminderSms: true }).expect(200);
    await api(A).post(`/finance/parties/${customer}/payment-promises`).send({ side: 'RECEIVABLE', promiseDate: istDay(), amount: 20_000 }).expect(201);
    await svc.runDueReminders();
    const rows = await sendsOf();
    expect(rows.map((r) => [r.channel, r.status])).toEqual([
      ['EMAIL', 'SENT'],
      ['SMS', 'SENT'],
    ]);
    expect(rows[0].recipient).toBe('ayse@musteri.test');
    expect(rows[1].recipient).not.toContain('1234567'); // maskeli
    expect(mail.sent.some((m) => m.to === 'ayse@musteri.test' && /Ödeme hatırlatması/.test(m.subject))).toBe(true);
    expect(sms.sent.some((m) => m.to === '905321234567' && /^[\x20-\x7E]+$/.test(m.text))).toBe(true);

    // Aynı vade için ikinci kez gitmez.
    await svc.runDueReminders();
    expect(await sendsOf()).toHaveLength(2);

    // Borcumuz (PAYABLE) için cariye gitmez.
    await api(A).post(`/finance/parties/${supplier}/payment-promises`).send({ side: 'PAYABLE', promiseDate: istDay(), amount: 5_000 }).expect(201);
    await svc.runDueReminders();
    expect((await sendsOf()).filter((r) => r.party_id === supplier)).toHaveLength(0);

    // Cari bazında kapatma.
    await api(B, B).put(`/finance/parties/${customer}/due-reminder`).send({ noDueReminder: true }).expect(404);
    await api(A).put(`/finance/parties/${customer}/due-reminder`).send({ noDueReminder: true }).expect(200);
    expect((await api(A).get(`/finance/parties/${customer}`).expect(200)).body.noDueReminder).toBe(true);
    await api(A).post(`/finance/parties/${customer}/payment-promises`).send({ side: 'RECEIVABLE', promiseDate: istDay(), amount: 30_000 }).expect(201);
    await svc.runDueReminders();
    expect(await sendsOf()).toHaveLength(2);

    // Geçmiş ekranı: kime, kanal, sonuç; başka hesap göremez.
    const list = (await api(A).get('/finance/due-reminder-sends').query({ businessId: A.businessId, partyId: customer }).expect(200)).body.items;
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ partyName: 'Müşteri Ayşe', amount: 20_000, status: 'SENT' });
    await api(B, B).get('/finance/due-reminder-sends').query({ businessId: A.businessId }).expect((r) => expect([403, 404]).toContain(r.status));
    const audit = await db.query(`SELECT 1 FROM audit_logs WHERE account_id = $1 AND action = 'finance.party_due_reminder_set'`, [A.accountId]);
    expect(audit.rowCount).toBe(1);
  });

  it('C6: sipariş teslim alınırken son alış fiyatından eşiği aşan satır onaysız geçmez', async () => {
    const pirinc = await product('Pirinç', 'kg');
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: pirinc, quantity: 5, unitId: unit.kg, unitPrice: 4_000 }] }).expect(201);
    const o = await api(A).post('/purchasing/orders').send({ warehouseId: merkez, supplierId: supplier, lines: [{ productId: pirinc, unitId: unit.kg, quantity: 2, unitPrice: 6_000 }] }).expect(201);
    await api(A).post(`/purchasing/orders/${o.body.id}/approve`).expect(201);
    const lineId = o.body.lines[0].id;
    const denied = await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: lineId, quantity: 2 }] }).expect(409);
    expect(denied.body.code).toBe('PRICE_DEVIATION');
    expect(denied.body.deviations).toEqual([expect.objectContaining({ productId: pirinc, pct: 50 })]);
    // Teslimde fiyat düzeltilirse sorulmaz.
    const ok = await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: lineId, quantity: 1, unitPrice: 4_100 }] }).expect(201);
    expect(ok.body.receipt.stockSkipped).toBe(false);
    // Onayla geçer; denetim kaydında sapma durur.
    const confirmed = await api(A).post(`/purchasing/orders/${o.body.id}/receipts`).send({ lines: [{ orderLineId: lineId, quantity: 1, unitPrice: 6_500 }], confirmPriceDeviation: true }).expect(201);
    expect(confirmed.body.status).toBe('RECEIVED');
    const log = await db.query(`SELECT meta FROM audit_logs WHERE account_id = $1 AND action = 'purchase.received' ORDER BY created_at DESC LIMIT 1`, [A.accountId]);
    expect(log.rows[0]?.meta?.priceDeviations).toEqual([expect.objectContaining({ productId: pirinc })]);
  });

  it('A8: stok kartı tabanında g ve kg birimleri çevrilerek kıyaslanır; aile dışı birimde sapma hesaplanmaz', async () => {
    const kakao = await product('Kakao', 'kg');
    const first = String(100_000_000 + Math.floor(Math.random() * 899_999_999));
    const seller = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kakao Toptan', isSupplier: true, taxId: `${first}${vknCheckDigit(first)}` }).expect(201)).body.id;
    let n = 0;
    const invoice = async (quantity: number, u: string, unitPrice: number) =>
      (
        await api(A)
          .post('/finance/invoices')
          .send({ branchId: A.branchId, kind: 'PURCHASE', partyType: 'SUPPLIER', partyId: seller, documentNo: `K4-${Date.now()}-${++n}`, documentDate: istDay(), lines: [{ productName: 'Kakao', quantity, unit: u, unitPrice, vatRate: 1, stockProductId: kakao, stockUnitId: unit[u] }] })
          .expect(201)
      ).body.id as string;
    // Önce kilosu 250 TL.
    const a = await invoice(2, 'kg', 25_000);
    await api(A).post(`/finance/invoices/${a}/approve`).send({ acknowledgePriceDeviation: true }).expect(200);
    // Gramı 0,25 TL: aynı fiyat, sapma yok (eskiden %99,9 sapma görünürdü).
    const b = await invoice(500, 'g', 25);
    expect((await api(A).get(`/finance/invoices/${b}/price-deviations`).expect(200)).body.items).toEqual([]);
    // Gramı 0,40 TL: kilosu 400 TL, %60 sapma; önceki fiyat bu satırın birimine çevrilmiş görünür.
    const c = await invoice(500, 'g', 40);
    const dev = (await api(A).get(`/finance/invoices/${c}/price-deviations`).expect(200)).body.items;
    expect(dev).toEqual([expect.objectContaining({ unitNet: 40, previousUnitNet: 25, changePct: 60, basis: 'STOCK' })]);
  });

  it('D4: bekleyen sürüm kutusu maliyet notu gerekip gerekmediğini ve artışı söyler', async () => {
    const yag = await product('Yağ', 'kg', { type: 'RAW' });
    const sos = await product('Sos', 'kg', { type: 'SEMI' });
    await api(A).post('/stock/entries').send({ warehouseId: merkez, lines: [{ productId: yag, quantity: 10, unitId: unit.kg, unitPrice: 10_000 }] }).expect(201);
    const recipe = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: sos, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: yag, quantity: 1, unitId: unit.kg }] }).expect(201)).body.id;
    await api(A).post(`/production/recipes/${recipe}/versions`).send({ yieldQuantity: 1, lines: [{ productId: yag, quantity: 2, unitId: unit.kg }], note: 'Yağ iki katı' }).expect(201);
    const pending = (await api(manager).get('/production/versions/pending').query({ businessId: A.businessId }).expect(200)).body.items;
    const item = pending.find((v: any) => v.recipeId === recipe);
    expect(item).toMatchObject({ canDecide: true, noteRequired: true, costPct: 100 });
    const noNote = await api(manager).post(`/production/versions/${item.id}/approve`).send({}).expect((r) => expect(r.status).toBeGreaterThanOrEqual(400));
    expect(noNote.body.code).toBe('COST_NOTE_REQUIRED');
    await api(manager).post(`/production/versions/${item.id}/approve`).send({ note: 'Kalite için' }).expect(201);
  });

  it('41: gelir kaynağı dağılımında önceki eş uzunluktaki döneme göre değişim sunucuda hesaplanır', async () => {
    const customer = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Kurum Müşteri', isCustomer: true }).expect(201)).body.id;
    const collect = async (day: string, amount: number) => {
      const c = (await api(A).post('/finance/invoices').send({ branchId: A.branchId, kind: 'COLLECTION', partyType: 'CUSTOMER', partyId: customer, documentDate: day, amount, paymentMethod: 'BANK_TRANSFER' }).expect(201)).body;
      await api(A).post(`/finance/invoices/${c.id}/approve`).send({}).expect(200);
    };
    await collect(istDay(-12), 10_000); // önceki dönem
    await collect(istDay(-2), 15_000); // bu dönem
    const chart = (await api(A).get('/finance/reports/expenses').query({ from: istDay(-6), to: istDay(0), groupBy: 'day' }).expect(200)).body;
    expect(chart.previousRange).toEqual({ from: istDay(-13), to: istDay(-7) });
    expect(chart.previousRevenueSources.collection).toBe(10_000);
    expect(chart.revenueSourceChanges.collection).toEqual({ current: 15_000, previous: 10_000, diff: 5_000, pct: 50 });
  });

  it('49–50: eşiği aşan üründe sayım yalnız o ürünle açılır, reçeteler malzemeye göre süzülür; eşik ayardır', async () => {
    const sut = await product('Süt', 'lt');
    const latte = await product('Latte bazı', 'lt', { type: 'SEMI' });
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: latte, yieldQuantity: 1, explodeOnSale: false, lines: [{ productId: sut, quantity: 1, unitId: unit.lt }] }).expect(201);
    const recipes = (await api(A).get('/stock/recipes').query({ businessId: A.businessId, kind: 'SEMI', ingredientId: sut }).expect(200)).body.items;
    expect(recipes.map((r: any) => r.stockProductId)).toEqual([latte]);

    // Ürüne özel sayım kartı.
    const made = (await api(A).post('/stock/counts').send({ warehouseIds: [merkez], productIds: [sut], countDate: istDay(-1) }).expect(201)).body;
    expect(made.created).toHaveLength(1);
    const lines = await db.query(`SELECT product_id FROM stock_count_lines WHERE count_id = $1`, [made.created[0]]);
    expect(lines.rows.map((r) => r.product_id)).toEqual([sut]);
    await api(B, B).post('/stock/counts').send({ warehouseIds: [merkez], productIds: [sut] }).expect((r) => expect([403, 404]).toContain(r.status));

    // Eşik: varsayılan %10, ayarlanır, kapatılabilir.
    const usage = async () => (await api(A).get('/stock/usage').query({ businessId: A.businessId }).expect(200)).body;
    expect((await usage()).threshold).toBe(10);
    const s = (await api(A).get('/stock/sale-deduction/settings').query({ businessId: A.businessId }).expect(200)).body;
    expect(s.usageDeviationAlert).toBe(10);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, usageDeviationAlert: 25 }).expect(200);
    expect((await usage()).threshold).toBe(25);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, usageDeviationAlert: null }).expect(200);
    expect((await usage()).threshold).toBeNull();
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: false, allowNegative: true, restockReturns: false, usageDeviationAlert: 0 }).expect(400);
  });
});
