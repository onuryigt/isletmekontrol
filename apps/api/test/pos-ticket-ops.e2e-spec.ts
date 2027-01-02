/**
 * POS-4: adisyon işlemleri uçtan uca — taslak/kayıtlı kalem, iptal ve zayi
 * (kısmi adet, sebep, açıklama zorunluluğu), ikram, kalem ve adisyon
 * indirimi (tanımlı tür, izinli oranlar, kaldırma), servis ücreti (kişi
 * başı, otomatik), fiyat değiştirme ve açık fiyat, adisyon iptali (ödenmiş
 * adisyon iptal edilemez), yerinde PIN onayı (yanlış/doğru PIN, kilit),
 * rol limitleri, onay kuralları (eşik, muafiyet), satış kaydı yansıması
 * (indirim, ikram, silinen kalem, zayi, servis ücreti), işlem günlüğü ve
 * değiştirilemez olay günlüğü. Gerçek PostgreSQL ve kısıtlı uygulama rolüyle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

describe('POS-4 adisyon işlemleri ve yerinde onay', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let senior: Person;
  let manager: Person;
  let deviceToken: string;
  let sW: string;
  let sS: string;
  let sM: string;
  let cayId: string;
  let kebapId: string;
  let serbestId: string;
  let cash: { id: string };
  let seniorRoleId: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(deviceToken, sW);
  const S = () => terminal(deviceToken, sS);
  const M = () => terminal(deviceToken, sM);
  const approve = (pin = '8642') => ({ approval: { membershipId: manager.membershipId, pin } });
  const putSettings = (settings: Record<string, unknown>) => api(A).put('/pos/settings').send({ businessId: A.businessId, settings }).expect(200);

  /** Hızlı satış adisyonu açar, ürünleri ekler; `save` ile oturum kapanır (kalemler kayda geçer). */
  async function ticketWith(t: ReturnType<typeof terminal>, items: [string, number][], save = true) {
    let tk = (await t.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    for (const [id, quantity] of items) tk = (await cmd(t, tk, { type: 'ADD_ITEM', menuItemId: id, quantity })).ticket;
    if (save) tk = (await t.post(`/pos/tickets/${tk.id}/unlock`).expect(200)).body.ticket;
    return tk;
  }
  const saleOf = async (ticketId: string) => (await db.query(`SELECT * FROM sales WHERE external_id = $1`, [ticketId])).rows[0];
  const removedOf = async (saleId: string) => (await db.query(`SELECT name, quantity::float AS quantity, total, waste, reason, note, sent_to_kitchen FROM sale_removed_items WHERE sale_id = $1 ORDER BY name`, [saleId])).rows;
  const itemsOf = async (saleId: string) => (await db.query(`SELECT name, total, treat, gross_total, discount_total, discount_name FROM sale_items WHERE sale_id = $1 ORDER BY name`, [saleId])).rows;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İşlemli Lokanta');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    seniorRoleId = (
      await api(A)
        .post('/roles')
        .send({ name: 'Kıdemli Garson', permissions: ['POS_SELL', 'POS_DISCOUNT', 'POS_TREAT', 'POS_VOID', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE'].map((permission) => ({ permission, scope: 'BRANCH' })) })
        .expect(201)
    ).body.id;
    waiter = await invite('Personel', [{ branchId: A.branchId }], 'Ali Garson');
    senior = await invite('Kıdemli Garson', [{ branchId: A.branchId }], 'Can Kıdemli');
    manager = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    for (const [p, pin] of [[waiter, '1357'], [senior, '2468'], [manager, '8642']] as const) await api(A).put(`/pos/staff/${p.membershipId}/pin`).send({ pin }).expect(200);
    cayId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Çay', price: 2_000, taxRateBp: 1000 }).expect(201)).body.id;
    kebapId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kebap', price: 30_000, taxRateBp: 1000 }).expect(201)).body.id;
    serbestId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Serbest tutar', price: 0, taxRateBp: 2000, openPrice: true }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    deviceToken = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    sW = await login(deviceToken, waiter.membershipId, '1357');
    sS = await login(deviceToken, senior.membershipId, '2468');
    sM = await login(deviceToken, manager.membershipId, '8642');
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('taslak kalem serbestçe çıkar; kayda geçen kalem REMOVE_LINE ve adet düşürmeyle çıkmaz (400 POS_LINE_SENT)', async () => {
    let t = await ticketWith(W(), [[cayId, 2]], false);
    const line = t.lines[0];
    expect(line.sent).toBe(false);
    t = (await cmd(W(), t, { type: 'SET_QUANTITY', lineId: line.id, quantity: 1 })).ticket;
    t = (await cmd(W(), t, { type: 'ADD_ITEM', menuItemId: kebapId })).ticket;
    t = (await cmd(W(), t, { type: 'REMOVE_LINE', lineId: t.lines[1].id })).ticket;
    expect(t.lines).toHaveLength(1);
    t = (await W().post(`/pos/tickets/${t.id}/unlock`).expect(200)).body.ticket;
    expect(t.lines[0].sent).toBe(true);
    const lock = (await W().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    expect((await cmd(W(), lock, { type: 'REMOVE_LINE', lineId: line.id }, 400)).code).toBe('POS_LINE_SENT');
    expect((await cmd(W(), lock, { type: 'SET_QUANTITY', lineId: line.id, quantity: 0 }, 400)).code).toBe('POS_LINE_SENT');
    // Adedi artırmak serbest; artan adet yeni taslak kalem değil aynı kalemdir.
    const up = (await cmd(W(), lock, { type: 'SET_QUANTITY', lineId: line.id, quantity: 3 })).ticket;
    expect(up.lines[0].quantity).toBe(3);
    // Kaydedilmiş kalemle aynı ürün yeniden eklenince yeni (taslak) kalem açılır.
    const again = (await cmd(W(), up, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    expect(again.lines).toHaveLength(2);
  });

  it('kalem iptali: sebep zorunlu; yetkisiz garson yönetici onayı ister; yanlış PIN sayılır; doğru PIN ile iptal olur ve iz kalır', async () => {
    const t = await ticketWith(W(), [[kebapId, 1], [cayId, 2]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const noReason = await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id }, 400);
    expect(noReason.code).toBe('POS_REASON_REQUIRED');
    expect(noReason.options.map((o: any) => o.name)).toContain('Yanlış giriş');
    expect((await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Uydurma sebep' }, 400)).code).toBe('POS_REASON_INVALID');
    const need = await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', action: 'LINE_VOID', amount: 30_000, reasons: ['PERMISSION'] });
    expect(need.approvers.map((a: any) => a.name)).toEqual(['Mine Müdür']);
    // Kendi kendini onaylayamaz; onay yetkisi olmayan kişi onaylayamaz.
    expect((await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş', approval: { membershipId: waiter.membershipId, pin: '1357' } }, 400)).code).toBe('POS_APPROVER_SELF');
    expect((await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş', approval: { membershipId: senior.membershipId, pin: '2468' } }, 403)).code).toBe('POS_APPROVER_INVALID');
    const wrong = await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş', ...approve('0000') }, 403);
    expect(wrong).toMatchObject({ code: 'POS_APPROVER_PIN_INVALID', attemptsLeft: 4 });
    const ok = await cmd(W(), t, { type: 'VOID_LINE', lineId: kebap.id, reason: 'Yanlış giriş', reasonNote: 'masa 4 yerine', ...approve() });
    expect(ok.ticket.lines.map((l: any) => l.name)).toEqual(['Çay']);
    expect(ok.ticket.removed).toEqual([expect.objectContaining({ name: 'Kebap', kind: 'VOID', reason: 'Yanlış giriş', note: 'masa 4 yerine', byName: 'Ali Garson' })]);
    expect(ok.ticket.total).toBe(4_000);
    // Olay günlüğü onay kaydına bağlı; onaylayan ve hatalı deneme kayıtlı.
    const ev = (await db.query(`SELECT e.amount, a.approver_name, a.reasons FROM pos_ticket_events e JOIN pos_approvals a ON a.id = e.approval_id WHERE e.ticket_id = $1 AND e.type = 'VOID_LINE'`, [t.id])).rows[0];
    expect(ev).toEqual({ amount: 30_000, approver_name: 'Mine Müdür', reasons: ['PERMISSION'] });
    expect((await db.query(`SELECT count(*)::int AS n FROM pos_approvals WHERE status = 'PIN_FAILED' AND ticket_id = $1`, [t.id])).rows[0].n).toBe(1);
    // Hatalı deneme sayacı doğru PIN'le sıfırlandı.
    expect((await db.query(`SELECT failed_attempts FROM pos_staff_pins WHERE membership_id = $1`, [manager.membershipId])).rows[0].failed_attempts).toBe(0);
    // Satış kaydı: silinen kalem olarak (zayi değil, mutfağa gitmiş).
    const sale = await saleOf(t.id);
    expect(await removedOf(sale.id)).toEqual([expect.objectContaining({ name: 'Kebap', quantity: 1, total: 30_000, waste: false, reason: 'Yanlış giriş', sent_to_kitchen: true })]);
    expect(sale.total).toBe(4_000);
  });

  it('zayi ayrı işlem ve ayrı yetki: kısmi adet zayi edilir, satış kaydında zayi olarak görünür', async () => {
    const t = await ticketWith(M(), [[cayId, 3]]);
    const line = t.lines[0];
    const r = await cmd(M(), t, { type: 'WASTE_LINE', lineId: line.id, quantity: 1, reason: 'Kırılma ya da dökülme' });
    expect(r.ticket.lines).toEqual([expect.objectContaining({ id: line.id, quantity: 2 })]);
    expect(r.ticket.removed).toEqual([expect.objectContaining({ name: 'Çay', quantity: 1, kind: 'WASTE' })]);
    expect(r.ticket.total).toBe(4_000);
    const sale = await saleOf(t.id);
    expect(await removedOf(sale.id)).toEqual([expect.objectContaining({ name: 'Çay', quantity: 1, total: 2_000, waste: true })]);
    // Zayi yetkisi garsonda yok: onaysız yapılamaz.
    const t2 = await ticketWith(W(), [[cayId, 1]]);
    expect((await cmd(W(), t2, { type: 'WASTE_LINE', lineId: t2.lines[0].id, reason: 'Kırılma ya da dökülme' }, 403)).code).toBe('POS_APPROVAL_REQUIRED');
  });

  it('açıklama zorunluluğu: ayar açıkken ve "Diğer" sebebinde açıklamasız işlem 422 NOTE_REQUIRED', async () => {
    const t = await ticketWith(S(), [[cayId, 1], [kebapId, 1]]);
    expect((await cmd(S(), t, { type: 'TREAT', lineId: t.lines[0].id, reason: 'Diğer' }, 422)).code).toBe('NOTE_REQUIRED');
    await putSettings({ noteOnTreat: true });
    expect((await cmd(S(), t, { type: 'TREAT', lineId: t.lines[0].id, reason: 'Sadık müşteri' }, 422)).code).toBe('NOTE_REQUIRED');
    const ok = await cmd(S(), t, { type: 'TREAT', lineId: t.lines[0].id, reason: 'Sadık müşteri', reasonNote: 'her gün gelir' });
    expect(ok.ticket.lines[0].treat).toMatchObject({ reason: 'Sadık müşteri', note: 'her gün gelir', byName: 'Can Kıdemli' });
    await putSettings({ noteOnTreat: null });
  });

  it('ikram: kalem 0 ₺, liste değeri ikram toplamında; satış kaydında ikram satırı; ikram kaldırılabilir', async () => {
    let t = await ticketWith(S(), [[cayId, 2], [kebapId, 1]]);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    t = (await cmd(S(), t, { type: 'TREAT', lineId: cay.id, quantity: 1, reason: 'İşletme ikramı' })).ticket;
    expect(t).toMatchObject({ subtotal: 34_000, treatTotal: 2_000, total: 32_000 });
    expect(t.lines.filter((l: any) => l.menuItemId === cayId).map((l: any) => [l.quantity, !!l.treat])).toEqual([
      [1, false],
      [1, true],
    ]);
    const sale = await saleOf(t.id);
    expect((await itemsOf(sale.id)).filter((i: any) => i.treat)).toEqual([expect.objectContaining({ name: 'Çay', total: 0, gross_total: 2_000 })]);
    expect(sale.treat_total).toBe(2_000);
    const treated = t.lines.find((l: any) => l.treat);
    expect((await cmd(S(), t, { type: 'TREAT', lineId: treated.id, reason: 'İşletme ikramı' }, 400)).code).toBe('POS_ALREADY_TREAT');
    t = (await cmd(S(), t, { type: 'UNTREAT', lineId: treated.id })).ticket;
    expect(t.total).toBe(34_000);
  });

  it('rol limiti: %10 limitli kıdemli garson %15 indirim yapamaz, yöneticinin PIN\'iyle yapar; %10 yapar; indirim kaldırılır ve izi kalır', async () => {
    await api(A).put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: seniorRoleId, maxDiscountPercent: 10 }] }).expect(200);
    let t = await ticketWith(S(), [[kebapId, 1]]);
    const line = t.lines[0];
    const need = await cmd(S(), t, { type: 'DISCOUNT', lineId: line.id, discountType: 'PERCENT', discountValue: 1500, reason: 'Sadık müşteri' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', reasons: ['LIMIT'], amount: 4_500 });
    expect(need.details[0]).toContain('%10');
    t = (await cmd(S(), t, { type: 'DISCOUNT', lineId: line.id, discountType: 'PERCENT', discountValue: 1500, reason: 'Sadık müşteri', ...approve() })).ticket;
    expect(t.lines[0].discount).toMatchObject({ type: 'PERCENT', value: 1500, amount: 4_500, reason: 'Sadık müşteri' });
    expect(t).toMatchObject({ discountTotal: 4_500, total: 25_500 });
    const sale = await saleOf(t.id);
    expect(sale.discount_total).toBe(4_500);
    expect((await itemsOf(sale.id))[0]).toMatchObject({ total: 25_500, gross_total: 30_000, discount_total: 4_500 });
    // Kaldırma: indirim geri alınır, olay günlüğünde eski değer durur.
    t = (await cmd(S(), t, { type: 'REMOVE_DISCOUNT', lineId: line.id })).ticket;
    expect(t.total).toBe(30_000);
    const removed = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'REMOVE_DISCOUNT'`, [t.id])).rows[0].payload;
    expect(removed.from).toMatchObject({ type: 'PERCENT', value: 1500, by: 'Can Kıdemli' });
    // Sınırda onaysız.
    t = (await cmd(S(), t, { type: 'DISCOUNT', lineId: line.id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    expect(t.total).toBe(27_000);
    await api(A).put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: seniorRoleId, maxDiscountPercent: null }] }).expect(200);
  });

  it('rol tutar sınırı: sınırdaki indirim onaysız geçer, bir kuruş fazlası onaya gider ve yönetici onayıyla uygulanır', async () => {
    const limit = (maxDiscountAmount: number | null) => api(A).put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: seniorRoleId, maxDiscountAmount }] }).expect(200);
    await limit(3_000);
    let t = await ticketWith(S(), [[kebapId, 1]]);
    const off = (discountValue: number, extra: Record<string, unknown> = {}) => ({ type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'AMOUNT', discountValue, reason: 'Sadık müşteri', ...extra });
    const need = await cmd(S(), t, off(3_001), 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', reasons: ['LIMIT'], amount: 3_001 });
    expect(need.details).toEqual([expect.stringContaining('30,00')]);
    // Yüzdeyle verilen indirim de lira karşılığıyla tartılır (%11 = 33 TL).
    expect((await cmd(S(), t, { ...off(1_100), discountType: 'PERCENT' }, 403)).reasons).toEqual(['LIMIT']);
    t = (await cmd(S(), t, off(3_000))).ticket;
    expect(t.total).toBe(27_000);
    t = (await cmd(S(), t, { type: 'REMOVE_DISCOUNT', lineId: t.lines[0].id })).ticket;
    t = (await cmd(S(), t, off(3_001, approve()))).ticket;
    expect(t.total).toBe(26_999);
    await limit(null);
  });

  it('tanımlı indirim türü, izinli oranlar ve "yalnız tanımlı indirim"; adisyon indirimi kalem indiriminden sonra', async () => {
    const d = (await api(A).post('/pos/ops/discounts').send({ businessId: A.businessId, name: 'Öğrenci', type: 'PERCENT', value: 2000, scope: 'TICKET' }).expect(201)).body;
    await api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [5, 10], onlyDefinedDiscounts: false }).expect(200);
    let t = await ticketWith(M(), [[kebapId, 1], [cayId, 1]]);
    expect((await cmd(M(), t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 1500, reason: 'Sadık müşteri' }, 400)).code).toBe('POS_DISCOUNT_RATE_NOT_ALLOWED');
    t = (await cmd(M(), t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri' })).ticket;
    expect((await cmd(M(), t, { type: 'DISCOUNT', lineId: t.lines[0].id, discountId: d.id }, 400)).code).toBe('POS_DISCOUNT_SCOPE');
    // Tanımlı tür kendi adıyla sebep olur.
    t = (await cmd(M(), t, { type: 'DISCOUNT', discountId: d.id })).ticket;
    expect(t.discount).toMatchObject({ name: 'Öğrenci', reason: 'Öğrenci', amount: 5_800 });
    expect(t.total).toBe(27_000 + 2_000 - 5_800);
    await api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: true }).expect(200);
    expect((await cmd(M(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 500, reason: 'Sadık müşteri' }, 400)).code).toBe('POS_DISCOUNT_DEFINED_ONLY');
    await api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
  });

  it('onay kuralı: eşik ve üstü onay ister, altı istemez; onaycı kendi işleminde muaf', async () => {
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'TREAT', enabled: true, threshold: 10_000 }] }).expect(200);
    const t = await ticketWith(S(), [[kebapId, 1], [cayId, 1]]);
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    const need = await cmd(S(), t, { type: 'TREAT', lineId: kebap.id, reason: 'İşletme ikramı' }, 403);
    expect(need).toMatchObject({ code: 'POS_APPROVAL_REQUIRED', reasons: ['RULE'] });
    const small = await cmd(S(), t, { type: 'TREAT', lineId: cay.id, reason: 'İşletme ikramı' });
    expect(small.ticket.treatTotal).toBe(2_000);
    const own = await ticketWith(M(), [[kebapId, 1]]);
    expect((await cmd(M(), own, { type: 'TREAT', lineId: own.lines[0].id, reason: 'İşletme ikramı' })).ticket.treatTotal).toBe(30_000);
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'TREAT', enabled: false, threshold: 0 }] }).expect(200);
  });

  it('günlük ikram limiti bugünkü toplamla tartılır', async () => {
    await api(A).put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: seniorRoleId, maxTreatDaily: 5_000 + 2_000 + 2_000 }] }).expect(200);
    // Bugün kıdemli garson 2 × 2.000 ₺ ikram yaptı (önceki testler); 5.000 sığar, sonra 1 kuruş bile sığmaz.
    const t = await ticketWith(S(), [[cayId, 3]]);
    expect((await cmd(S(), t, { type: 'TREAT', lineId: t.lines[0].id, quantity: 2, reason: 'İşletme ikramı' }, 403)).reasons).toEqual(['LIMIT']);
    const one = await cmd(S(), t, { type: 'TREAT', lineId: t.lines[0].id, quantity: 1, reason: 'İşletme ikramı' });
    expect(one.ticket.treatTotal).toBe(2_000);
    await api(A).put('/pos/ops/limits').send({ businessId: A.businessId, limits: [{ roleId: seniorRoleId, maxTreatDaily: null }] }).expect(200);
  });

  it('fiyat değiştirme: düşüş kuralla onaya düşer, artış yalnız yetki ister; açık fiyatlı ürün fiyat ister', async () => {
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'PRICE_DROP', enabled: true, threshold: 0 }] }).expect(200);
    let t = await ticketWith(S(), [[kebapId, 2]]);
    const line = t.lines[0];
    expect((await cmd(S(), t, { type: 'PRICE_OVERRIDE', lineId: line.id, unitPrice: 25_000, reason: 'Fiyat hatalı' }, 403)).amount).toBe(10_000);
    t = (await cmd(S(), t, { type: 'PRICE_OVERRIDE', lineId: line.id, unitPrice: 35_000, reason: 'Fiyat hatalı' })).ticket;
    expect(t.lines[0]).toMatchObject({ unitPrice: 35_000, listUnitPrice: 30_000, priceReason: 'Fiyat hatalı' });
    t = (await cmd(S(), t, { type: 'PRICE_OVERRIDE', lineId: line.id, unitPrice: 25_000, reason: 'Fiyat hatalı', ...approve() })).ticket;
    expect(t.total).toBe(50_000);
    // Fiyat değişiklikleri raporuna (38. aşama) kalem bazında düşer.
    const pc = (await db.query(`SELECT old_price, new_price, reason, changed_by_name FROM sale_price_changes WHERE product_name = 'Kebap' AND account_id = $1 ORDER BY changed_at`, [A.accountId])).rows;
    expect(pc.map((r: any) => [r.old_price, r.new_price])).toEqual([
      [30_000, 35_000],
      [35_000, 25_000],
    ]);
    expect(pc[0]).toMatchObject({ reason: 'Fiyat hatalı', changed_by_name: 'Can Kıdemli' });
    // Garsonun fiyat yetkisi yok: artış bile onay ister.
    const w = await ticketWith(W(), [[cayId, 1]]);
    expect((await cmd(W(), w, { type: 'PRICE_OVERRIDE', lineId: w.lines[0].id, unitPrice: 3_000, reason: 'Fiyat hatalı' }, 403)).reasons).toEqual(['PERMISSION']);
    // Açık fiyat.
    let o = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await cmd(W(), o, { type: 'ADD_ITEM', menuItemId: serbestId }, 400)).code).toBe('POS_PRICE_REQUIRED');
    expect((await cmd(W(), o, { type: 'ADD_ITEM', menuItemId: cayId, unitPrice: 1 }, 400)).code).toBe('POS_COMMAND_INVALID');
    o = (await cmd(W(), o, { type: 'ADD_ITEM', menuItemId: serbestId, unitPrice: 7_550 })).ticket;
    o = (await cmd(W(), o, { type: 'ADD_ITEM', menuItemId: serbestId, unitPrice: 7_550 })).ticket;
    expect(o.lines.map((l: any) => [l.unitPrice, l.priceReason])).toEqual([
      [7_550, 'Açık fiyat'],
      [7_550, 'Açık fiyat'],
    ]);
    await api(A).put('/pos/ops/rules').send({ businessId: A.businessId, rules: [{ action: 'PRICE_DROP', enabled: false, threshold: 0 }] }).expect(200);
  });

  it('fiyat değişiminde açıklama zorunluluğu: ayar açıkken açıklamasız 422 NOTE_REQUIRED ve fiyat değişmez; açıklamayla değişir ve saklanır; kapalıyken istenmez', async () => {
    let t = await ticketWith(S(), [[kebapId, 1]]);
    const price = (unitPrice: number, extra: Record<string, unknown> = {}) => ({ type: 'PRICE_OVERRIDE', lineId: t.lines[0].id, unitPrice, reason: 'Pazarlık', ...extra });
    expect((await cmd(S(), t, price(28_000, { reason: undefined }), 400)).code).toBe('POS_REASON_REQUIRED');
    await putSettings({ noteOnPriceChange: true });
    expect(await cmd(S(), t, price(28_000), 422)).toMatchObject({ code: 'NOTE_REQUIRED', kind: 'PRICE' });
    expect((await S().get(`/pos/tickets/${t.id}`).expect(200)).body).toMatchObject({ total: 30_000, version: t.version });
    t = (await cmd(S(), t, price(28_000, { reasonNote: 'müdürle konuşuldu' }))).ticket;
    expect(t.total).toBe(28_000);
    const ev = (await db.query(`SELECT * FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'PRICE_OVERRIDE'`, [t.id])).rows;
    expect(ev).toHaveLength(1);
    expect(JSON.stringify(ev[0])).toContain('müdürle konuşuldu');
    await putSettings({ noteOnPriceChange: null });
    expect((await cmd(S(), t, price(27_000))).ticket.total).toBe(27_000);
  });

  it('servis ücreti: kişi başı ve otomatik; kaldırmak indirim yetkisi ister; ödeme indirim ve servis sonrası tutarla', async () => {
    await api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'PER_GUEST', serviceChargeValue: 1_500, serviceChargeAuto: true, serviceChargeOrderTypes: ['TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    let t = await ticketWith(W(), [[kebapId, 1]]);
    // POS-4b: kişi sayısı bilinmeden kişi başı ücret uygulanmaz (eskiden 1 kişi sayılıyordu).
    expect(t.serviceCharge).toMatchObject({ type: 'PER_GUEST', value: 1_500, amount: 0, guestCountMissing: true });
    expect(t.needsGuestCount).toBe(true);
    const lock = (await W().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    t = (await cmd(W(), lock, { type: 'SET_INFO', guestCount: 3 })).ticket;
    expect(t).toMatchObject({ serviceChargeTotal: 4_500, total: 34_500 });
    expect((await cmd(W(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE' }, 400)).code).toBe('POS_REASON_REQUIRED');
    expect((await cmd(W(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason: 'Şikâyet telafisi' }, 403)).code).toBe('POS_APPROVAL_REQUIRED');
    const sale = await saleOf(t.id);
    expect(sale.service_charge).toBe(4_500);
    const paid = await cmd(W(), t, { type: 'PAY', paymentMethodId: cash.id, amount: 34_500, tendered: 35_000 });
    expect(paid.ticket).toMatchObject({ status: 'PAID', paidTotal: 34_500, changeGiven: 500 });
    t = await ticketWith(M(), [[cayId, 1]]);
    t = (await cmd(M(), (await M().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket, { type: 'SERVICE_CHARGE', serviceCharge: 'REMOVE', reason: 'Şikâyet telafisi' })).ticket;
    expect(t).toMatchObject({ serviceCharge: null, serviceChargeRemoved: true, total: 2_000 });
    // POS-4b: kişi başı ücret uygularken kişi sayısı istenir.
    expect((await cmd(M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY' }, 400)).code).toBe('POS_GUEST_COUNT_REQUIRED');
    t = (await cmd(M(), t, { type: 'SERVICE_CHARGE', serviceCharge: 'APPLY', guestCount: 1 })).ticket;
    expect(t.serviceChargeTotal).toBe(1_500);
    await api(A).put('/pos/ops/policy').send({ businessId: A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false, serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
  });

  it('adisyon iptali: kayda geçmiş adisyon sebep ve yetki ister, satış kaydı iptal olarak ürünleriyle kalır; ödenmiş adisyon iptal edilemez', async () => {
    const t = await ticketWith(W(), [[kebapId, 1]]);
    const lock = (await W().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
    expect((await cmd(W(), lock, { type: 'CANCEL_TICKET' }, 400)).code).toBe('POS_REASON_REQUIRED');
    expect((await cmd(W(), lock, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }, 403)).action).toBe('TICKET_CANCEL');
    const c = await cmd(W(), lock, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı', reasonNote: 'sipariş gelmeden', ...approve() });
    expect(c.ticket).toMatchObject({ status: 'CANCELLED', cancel: { reason: 'Müşteri ayrıldı', note: 'sipariş gelmeden', byName: 'Ali Garson' } });
    const sale = await saleOf(t.id);
    expect(sale.status).toBe('CANCELLED');
    expect(sale.cancel_note).toBe('Müşteri ayrıldı · sipariş gelmeden');
    expect((await itemsOf(sale.id)).map((i: any) => i.name)).toEqual(['Kebap']);
    // Taslak adisyon sebepsiz ve onaysız iptal edilir.
    const d = await ticketWith(W(), [[cayId, 1]], false);
    expect((await cmd(W(), d, { type: 'CANCEL_TICKET' })).ticket.status).toBe('CANCELLED');
    // Ödenmiş adisyona komut gelmez (kapalı).
    const p = await ticketWith(M(), [[cayId, 1]], false);
    const paid = (await cmd(M(), p, { type: 'PAY', paymentMethodId: cash.id, amount: 2_000 })).ticket;
    expect((await cmd(M(), paid, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı' }, 409)).code).toBe('TICKET_CLOSED');
  });

  it('yanlış PIN 5 kez: onaycının PIN\'i kilitlenir (423)', async () => {
    const t = await ticketWith(W(), [[cayId, 1]]);
    const body = { type: 'VOID_LINE', lineId: t.lines[0].id, reason: 'Yanlış giriş' };
    for (let i = 0; i < 4; i++) expect((await cmd(W(), t, { ...body, ...approve('1111') }, 403)).code).toBe('POS_APPROVER_PIN_INVALID');
    expect((await cmd(W(), t, { ...body, ...approve('1111') }, 423)).code).toBe('POS_PIN_LOCKED');
    expect((await cmd(W(), t, { ...body, ...approve() }, 423)).code).toBe('POS_PIN_LOCKED');
    // Kilidi yönetici PIN'i yenileyerek açar.
    await api(A).put(`/pos/staff/${manager.membershipId}/pin`).send({ pin: '8642' }).expect(200);
    sM = await login(deviceToken, manager.membershipId, '8642');
    expect((await cmd(W(), t, { ...body, ...approve() })).ticket.lines).toHaveLength(0);
  });

  it('işlem günlüğü: işlemler, onaylayan, hatalı PIN ve şüpheli işaretleri; sebepler ve kurallar terminale gelir', async () => {
    const log = (await api(A).get('/pos/ops/log').query({ businessId: A.businessId }).expect(200)).body;
    const types = new Set(log.events.map((e: any) => e.type));
    for (const k of ['VOID_LINE', 'WASTE_LINE', 'TREAT', 'DISCOUNT', 'REMOVE_DISCOUNT', 'PRICE_OVERRIDE', 'CANCEL_TICKET', 'SERVICE_CHARGE', 'PIN_FAILED']) expect(types).toContain(k);
    const v = log.events.find((e: any) => e.type === 'VOID_LINE' && e.amount === 30_000);
    expect(v).toMatchObject({ approverName: 'Mine Müdür', reason: 'Yanlış giriş', actorName: 'Ali Garson' });
    expect(log.events.find((e: any) => e.type === 'CANCEL_TICKET' && e.amount)?.flags.map((f: any) => f.key)).toEqual(['CANCEL_SENT']);
    const susp = (await api(A).get('/pos/ops/log').query({ businessId: A.businessId, suspicious: 'true' }).expect(200)).body;
    expect(susp.events.every((e: any) => e.flags.length > 0)).toBe(true);
    expect(log.byStaff.find((s: any) => s.name === 'Ali Garson').approved).toBeGreaterThan(0);
    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    expect(ops.reasons.WASTE.map((r: any) => r.name)).toContain('Hatalı üretim');
    expect(ops.can).toMatchObject({ treat: false, void: false, moveTable: false });
    expect((await M().get('/pos/terminal/ops').expect(200)).body.can).toMatchObject({ treat: true, void: true, approve: true });
    expect((await W().get('/pos/terminal/approvers').query({ action: 'WASTE' }).expect(200)).body.map((a: any) => a.name)).toEqual(['Mine Müdür']);
  });

  it('sebep listesi işletmeye göre düzenlenir; terminal yeni listeyi kullanır', async () => {
    await api(A).post('/pos/ops/reasons/defaults/VOID').query({ businessId: A.businessId }).expect(201);
    const r = (await api(A).post('/pos/ops/reasons').send({ businessId: A.businessId, kind: 'VOID', name: 'Mutfak yetiştiremedi' }).expect(201)).body;
    const cfg = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body;
    expect(cfg.reasons.filter((x: any) => x.kind === 'VOID').map((x: any) => x.name)).toContain('Mutfak yetiştiremedi');
    await api(A).patch(`/pos/ops/reasons/${(cfg.reasons.find((x: any) => x.name === 'Geç geldi')).id}`).send({ archived: true }).expect(200);
    const ops = (await M().get('/pos/terminal/ops').expect(200)).body;
    expect(ops.reasons.VOID.map((x: any) => x.name)).toEqual(['Müşteri vazgeçti', 'Yanlış giriş', 'Diğer', 'Mutfak yetiştiremedi']);
    expect(r.id).toBeTruthy();
    // Panel: yetkisiz kişi kural göremez.
    await api(waiter).get('/pos/ops').query({ businessId: A.businessId }).expect(403);
  });

  it('kasada "Diğer" diye elle sık yazılan sebep önerilir; eklenince hazır liste kaybolmaz ve öneri düşer', async () => {
    const read = async () => (await api(A).get('/pos/ops/reasons/suggestions').query({ businessId: A.businessId }).expect(200)).body;
    const before = await read();
    expect(before).toMatchObject({ days: 90, unused: [] });
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const t = await ticketWith(M(), [[cayId, 1], [kebapId, 1]]);
      ids.push(t.id);
      await cmd(M(), t, { type: 'TREAT', lineIds: t.lines.map((l: any) => l.id), reason: 'Diğer', reasonNote: i % 2 ? 'Açılış haftası' : 'açılış haftası.' });
    }
    expect(await read()).toEqual(before);
    await db.query(`SET session_replication_role = replica`);
    for (const [i, id] of ids.entries()) await db.query(`UPDATE pos_ticket_events SET created_at = created_at - make_interval(days => $2) WHERE ticket_id = $1`, [id, i]);
    await db.query(`SET session_replication_role = origin`);
    expect((await read()).suggestions).toEqual([...before.suggestions, { kind: 'TREAT', text: 'açılış haftası', uses: 5, days: 5 }]);
    await api(A).post('/pos/ops/reasons').send({ businessId: A.businessId, kind: 'TREAT', name: 'açılış haftası', keepDefaults: true }).expect(201);
    expect((await read()).suggestions).toEqual(before.suggestions);
    const names = async () => (await M().get('/pos/terminal/ops').expect(200)).body.reasons.TREAT.map((r: any) => r.name);
    const all = ['İşletme ikramı', 'Sadık müşteri', 'Gecikme telafisi', 'Personel', 'Diğer', 'açılış haftası'];
    expect(await names()).toEqual(all);
    // Hepsi arşivlenince kasa hazır listeye döner; sonraki ekleme arşivdeki kayıtları açar, ikizini yazmaz.
    const rows = (await api(A).get('/pos/ops').query({ businessId: A.businessId }).expect(200)).body.reasons.filter((r: any) => r.kind === 'TREAT');
    for (const r of rows) await api(A).patch(`/pos/ops/reasons/${r.id}`).send({ archived: true }).expect(200);
    await api(A).post('/pos/ops/reasons').send({ businessId: A.businessId, kind: 'TREAT', name: 'Komşu esnaf', keepDefaults: true }).expect(201);
    expect(await names()).toEqual([...all.slice(0, 5), 'Komşu esnaf']);
    await api(waiter).get('/pos/ops/reasons/suggestions').query({ businessId: A.businessId }).expect(403);
  });

  it('zayi edilen kalem reçeteyle stoktan "zayi" hareketi olarak düşer; satılan kısım "satış" olarak', async () => {
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    const units = (await api(A).get('/stock/units').expect(200)).body.items;
    const adet = units.find((u: any) => u.abbreviation === 'adet').id;
    const cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Hammadde' }).expect(201)).body.id;
    const et = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name: 'Kebaplık et', unitId: adet, type: 'RAW' }).expect(201)).body.id;
    const menu = (await api(A).get('/pos/menu').query({ businessId: A.businessId }).expect(200)).body;
    const key = menu.items.find((i: any) => i.id === kebapId).productKey;
    await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'MENU', productKey: key, name: 'Kebap', lines: [{ productId: et, quantity: 2, unitId: adet }] }).expect(201);
    await api(A).put('/stock/sale-deduction/settings').send({ businessId: A.businessId, saleDeduction: true, allowNegative: true, restockReturns: false }).expect(200);
    const t = await ticketWith(M(), [[kebapId, 3]]);
    const r = await cmd(M(), t, { type: 'WASTE_LINE', lineId: t.lines[0].id, quantity: 1, reason: 'Hatalı üretim' });
    await cmd(M(), r.ticket, { type: 'PAY', paymentMethodId: cash.id, amount: 60_000 });
    const sale = await saleOf(t.id);
    // Net: satış 2 × 2 = 4 (eklenince 6 düşüldü, zayiden sonra 2 geri yazıldı), zayi 1 × 2 = 2.
    const moves = (await db.query(`SELECT source_type, sum(quantity)::float8 AS q, array_agg(DISTINCT type::text ORDER BY type::text) AS types FROM stock_movements WHERE source_id = $1 GROUP BY source_type ORDER BY source_type`, [sale.id])).rows;
    expect(moves).toEqual([
      { source_type: 'SALE', q: -4, types: ['SALE', 'SALE_REVERSAL'] },
      { source_type: 'SALE_WASTE', q: -2, types: ['WASTE'] },
    ]);
  });

  it('promosyon motoru: öncelikli promosyon uygulanır, birleştirilemeyen ikincisi uygulanmaz ve nedeni görünür; elle indirimli kalem promosyon almaz', async () => {
    const p1 = (await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Kebap günü', priority: 10, itemIds: [kebapId], effectType: 'PERCENT', effectValue: 2000 }).expect(201)).body;
    await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Genel %5', priority: 1, effectType: 'PERCENT', effectValue: 500 }).expect(201);
    // Gece yarısını aşan ve hiç gelmeyen bir pencere: uygulanmaz (saat dışı).
    await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Geçmiş', startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-02-01T00:00:00Z', effectType: 'AMOUNT', effectValue: 100 }).expect(201);
    expect((await api(A).post('/pos/ops/promotions').send({ businessId: A.businessId, name: 'Bozuk', effectType: 'BUY_X_PAY_Y', buyQty: 2, payQty: 2 }).expect(400)).body.code).toBe('POS_PROMO_INVALID');
    let t = (await M().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: kebapId })).ticket;
    t = (await cmd(M(), t, { type: 'ADD_ITEM', menuItemId: cayId })).ticket;
    const kebap = t.lines.find((l: any) => l.menuItemId === kebapId);
    const cay = t.lines.find((l: any) => l.menuItemId === cayId);
    expect(kebap.promo).toEqual({ name: 'Kebap günü', amount: 6_000 });
    expect(cay.promo).toEqual({ name: 'Genel %5', amount: 100 });
    expect(t).toMatchObject({ promoTotal: 6_100, total: 32_000 - 6_100 });
    const notes = t.promotions;
    expect(notes.find((n: any) => n.name === 'Genel %5')).toMatchObject({ applied: true, amount: 100 });
    expect(notes.find((n: any) => n.name === 'Geçmiş')).toMatchObject({ applied: false });
    // Elle indirim yapılan kalemden promosyon düşer (çifte indirim yok).
    t = (await cmd(M(), t, { type: 'DISCOUNT', lineId: kebap.id, discountType: 'AMOUNT', discountValue: 1_000, reason: 'Sadık müşteri' })).ticket;
    expect(t.lines.find((l: any) => l.id === kebap.id).promo).toBeNull();
    expect(t.total).toBe(32_000 - 1_000 - 100);
    const sale = await saleOf(t.id);
    expect(sale.discount_total).toBe(1_100);
    const list = (await api(A).get('/pos/ops/promotions').query({ businessId: A.businessId }).expect(200)).body.promotions;
    expect(list.find((p: any) => p.name === 'Kebap günü').activeNow).toBe(true);
    expect(list.find((p: any) => p.name === 'Geçmiş').activeNow).toBe(false);
    // Arşivlenen promosyon uygulanmaz.
    for (const p of list) await api(A).put(`/pos/ops/promotions/${p.id}`).send({ name: p.name, effectType: p.effectType, effectValue: p.effectValue, archived: true }).expect(200);
    t = (await cmd(M(), t, { type: 'SET_NOTE', lineId: cay.id, note: 'şekersiz' })).ticket;
    expect(t.promoTotal).toBe(0);
    expect(p1.id).toBeTruthy();
  });

  it('adisyon notu yazılır, değiştirilir, kaldırılır; olay günlüğünde eski değer durur', async () => {
    let t = await ticketWith(W(), [[cayId, 1]], false);
    t = (await cmd(W(), t, { type: 'SET_TICKET_NOTE', ticketNote: '  Doğum günü, pasta 21:00  ' })).ticket;
    expect(t.ticketNote).toBe('Doğum günü, pasta 21:00');
    t = (await cmd(W(), t, { type: 'SET_TICKET_NOTE', ticketNote: null })).ticket;
    expect(t.ticketNote).toBeNull();
    const ev = (await db.query(`SELECT payload FROM pos_ticket_events WHERE ticket_id = $1 AND type = 'SET_TICKET_NOTE' ORDER BY version_after DESC LIMIT 1`, [t.id])).rows[0].payload;
    expect(ev).toEqual({ from: 'Doğum günü, pasta 21:00', note: null });
  });

  it('adisyon iptali ayrı yetkidir: kalem iptali olan onaycı adisyonu iptal ettiremez', async () => {
    const perms = (keys: string[]) => keys.map((permission) => ({ permission, scope: 'BRANCH' }));
    const base = ['POS_SELL', 'POS_DISCOUNT', 'POS_TREAT', 'POS_VOID', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_APPROVE'];
    // Onay yetkisi kazanan kişinin, yöneticinin verdiği PIN'i kaldırılır; yenisi verilir.
    expect((await api(A).patch(`/roles/${seniorRoleId}`).send({ permissions: perms(base) }).expect(200)).body.pinRemoved).toBe(1);
    await api(A).put(`/pos/staff/${senior.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    try {
      const approveSenior = { approval: { membershipId: senior.membershipId, pin: '2468' } };
      const t = await ticketWith(W(), [[cayId, 1]]);
      const lock = (await W().post(`/pos/tickets/${t.id}/lock`).send({}).expect(200)).body.ticket;
      expect((await cmd(W(), lock, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı', ...approveSenior }, 403)).code).toBe('POS_APPROVER_INVALID');
      await api(A).patch(`/roles/${seniorRoleId}`).send({ permissions: perms([...base, 'POS_TICKET_CANCEL']) }).expect(200);
      expect((await cmd(W(), lock, { type: 'CANCEL_TICKET', reason: 'Müşteri ayrıldı', ...approveSenior })).ticket.status).toBe('CANCELLED');
    } finally {
      await api(A).patch(`/roles/${seniorRoleId}`).send({ permissions: perms(base.slice(0, -1)) }).expect(200);
    }
  });

  it('olay günlüğü değiştirilemez', async () => {
    await expect(db.query(`UPDATE pos_ticket_events SET amount = 1 WHERE type = 'VOID_LINE'`)).rejects.toThrow(/değiştirilemez/);
    await expect(db.query(`UPDATE pos_approvals SET approver_name = 'x'`)).rejects.toThrow(/değiştirilemez/);
  });
});
