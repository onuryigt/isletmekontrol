/**
 * Panel kayıtlarında yanıtı kaybolan isteğin tekrarı (docs/istek-tekrari.md): gider, personel
 * ödemesi, finans belgesi, diğer ödeme, merkez cari, sadakat, puan, hakediş, demirbaş, sabit maliyet,
 * satın alma talebi ve siparişi, iş emri, fazla mesai, açık vardiya, görev, ürün talebi, izin
 * bakiyesi düzeltmesi ve ödeme sözü.
 */
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { codeHash } from '../src/phone/phone-code';
import { dayIn } from '../src/workforce/dates';
import { as, createTestApp, setBusinessModel, signup, SignedUp, testEnv, uniqueEmail, uniquePhone } from './helpers';

jest.setTimeout(180_000);
const day = dayIn(new Date(), 'Europe/Istanbul');

/** Uçların hepsi aynı kurallara uyar; tabloya yeni uç bir satırla eklenir. */
const ENDPOINTS = [
  'gider', 'personel ödemesi', 'numarasız belge', 'diğer ödeme', 'merkez cari', 'mahsup', 'ortak gider',
  'sadakat kazanım', 'sadakat kullanım', 'sadakat düzeltme', 'sadakat onaylı düzeltme', 'personel puanı', 'prim puanı', 'hakediş', 'demirbaş',
  'sabit maliyet', 'satın alma talebi', 'sipariş', 'öneriden sipariş', 'iş emri',
  'fazla mesai', 'açık vardiya', 'görev', 'acil görev', 'ürün talebi', 'izin bakiyesi', 'ödeme sözü',
] as const;
type Name = (typeof ENDPOINTS)[number];
interface Case {
  path: string;
  body: Record<string, unknown>;
  /** Tabloda bir kayda düşen satır sayısı ve sayım sorgusu. */
  rows?: number;
  count: string;
  /** İçeriği değiştiren alanlar. */
  changed: Record<string, unknown>[];
  /** Başka şubeye ya da başka karşı tarafa aynı kimlik. */
  elsewhere: { path?: string; body?: Record<string, unknown> };
}

describe('panel isteğinin tekrarı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let branch2: string;
  let staff: { membershipId: string; token: string };
  let outsider: { token: string };
  let cases: Record<Name, Case>;
  let otherAccount: Case;
  let categoryId: string;
  let shelf: { warehouseId: string; productId: string };
  let supplierId: string;
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const post = (c: Pick<Case, 'path'>, body: object, who: { token: string } = A, account = A) => api(who, account).post(c.path).send(body);
  const count = async (c: Pick<Case, 'count'>, account = A) => Number((await db.query(`SELECT count(*) n FROM ${c.count} AND account_id = $1`, [account.accountId])).rows[0].n);

  async function invite(roleName: string, units: object[], name: string) {
    const role = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName);
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('tkr'), roleId: role.id, units }).expect(201);
    const res = await request(app.getHttpServer()).post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200);
    const token = res.body.accessToken as string;
    const { rows } = await db.query('SELECT m.id FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.account_id = $1 AND u.full_name = $2', [A.accountId, name]);
    return { token, membershipId: rows[0].id as string };
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Tekrar Zinciri');
    B = await signup(app, 'Başka Hesap');
    await setBusinessModel(A.accountId, 'FRANCHISE');
    for (const m of ['FINANCE', 'LOYALTY', 'BONUS', 'POS', 'PAYROLL', 'STOCK']) await api(A).put(`/modules/${m}`).send({ enabled: true });
    await api(B, B).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    branch2 = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'İkinci' }).expect(201)).body.id;
    staff = await invite('Personel', [{ branchId: A.branchId }], 'Deniz Personel');
    const staff2 = await invite('Personel', [{ branchId: branch2 }], 'Ege Personel');
    await api(A).post('/roles').send({ name: 'Yetkisiz', permissions: [{ permission: 'SHIFT_VIEW', scope: 'BRANCH' }] }).expect(201);
    outsider = await invite('Yetkisiz', [{ branchId: A.branchId }], 'Rol Yok');
    const category = async (who: SignedUp) => (await api(who, who).get('/finance/categories').query({ businessId: who.businessId }).expect(200)).body;
    const first = (b: any) => (Array.isArray(b) ? b : (b.items ?? b.categories))[0].id as string;
    categoryId = first(await category(A));
    supplierId = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Süt Ltd', isSupplier: true }).expect(201)).body.id;
    const supplier2 = (await api(A).post('/finance/parties').send({ businessId: A.businessId, name: 'Un Ltd', isSupplier: true }).expect(201)).body.id;
    await api(A).put('/loyalty/program').send({ businessId: A.businessId, type: 'POINTS', active: true, name: 'Kart', earnRateBp: 1000 }).expect(200);
    const member = async (name: string, balance = 5_000) => {
      const m = (await api(A).post('/loyalty/members').send({ businessId: A.businessId, name, phone: uniquePhone(), consent: true }).expect(201)).body;
      await db.query('UPDATE loyalty_members SET balance = $2 WHERE id = $1', [m.id, balance]);
      return m as { id: string; code: string };
    };
    const m1 = await member('Üye Bir'), m2 = await member('Üye İki');
    const big1 = await member('Üye Üç'), big2 = await member('Üye Dört');
    const plan = (await api(A).post('/bonus/plans').send({ businessId: A.businessId, name: 'Puan', kind: 'POINTS', pointsPerTask: 1, rewards: [{ points: 10, label: 'Kahve' }] }).expect(201)).body.id;
    const expense = (branchId: string, category: string) => ({ branchId, categoryId: category, businessDate: day, description: 'Buz', amount: 12_500, paymentMethod: 'BANK_TRANSFER' });
    const asset = { branchId: A.branchId, name: 'Fırın', category: 'KITCHEN', acquisitionDate: day, cost: 900_000, usefulLifeYears: 5 };
    const others: Partial<Record<Name, Case>> = {
      'gider': { path: '/finance/expenses', body: expense(A.branchId, categoryId), count: 'expenses WHERE deleted_at IS NULL', changed: [{ amount: 12_501 }, { description: 'Su' }, { paymentMethod: 'OTHER' }], elsewhere: { body: { branchId: branch2 } } },
      'personel ödemesi': { path: '/staff-payments', body: { membershipId: staff.membershipId, kind: 'PAYMENT', category: 'ADVANCE', amount: 100_000, entryDate: day, method: 'CASH' }, count: 'staff_ledger_entries WHERE deleted_at IS NULL', changed: [{ amount: 1 }, { category: 'SALARY' }], elsewhere: { body: { membershipId: staff2.membershipId } } },
      'numarasız belge': { path: '/finance/invoices', body: { branchId: A.branchId, kind: 'PAYMENT', partyType: 'SUPPLIER', partyId: supplierId, documentDate: day, amount: 40_000, paymentMethod: 'BANK_TRANSFER' }, count: 'ledger_invoices WHERE true', changed: [{ amount: 40_001 }, { partyId: supplier2 }, { submit: true }], elsewhere: { body: { branchId: branch2 } } },
      'diğer ödeme': { path: '/finance/other-payments', body: { branchId: A.branchId, direction: 'PAYMENT', businessDate: day, description: 'Depozito', paymentMethod: 'BANK_TRANSFER', amount: 5_000 }, count: 'other_payments WHERE true', changed: [{ direction: 'COLLECTION' }, { amount: 1 }], elsewhere: { body: { branchId: branch2 } } },
      'merkez cari': { path: '/franchise-office/entries', body: { branchId: A.branchId, kind: 'CHARGE', entryDate: day, amount: 7_000, description: 'Eğitim' }, count: "franchise_ledger_entries WHERE kind = 'CHARGE'", changed: [{ amount: 7_001 }, { kind: 'PAYMENT' }], elsewhere: { body: { branchId: branch2 } } },
      'mahsup': { path: '/franchise-office/transfers', body: { fromBranchId: A.branchId, toBranchId: branch2, entryDate: day, amount: 3_000, description: 'Süt' }, rows: 2, count: "franchise_ledger_entries WHERE kind = 'TRANSFER'", changed: [{ amount: 3_001 }, { reference: 'X' }], elsewhere: { body: { fromBranchId: branch2, toBranchId: A.branchId } } },
      'ortak gider': { path: '/franchise-office/shared-costs', body: { branchIds: [A.branchId, branch2], method: 'EQUAL', entryDate: day, amount: 3_000, description: 'Reklam' }, rows: 2, count: "franchise_ledger_entries WHERE kind = 'SHARED_COST'", changed: [{ amount: 3_001 }], elsewhere: { body: { branchIds: [branch2, A.branchId] } } },
      'sadakat kazanım': { path: `/loyalty/members/${m1.id}/earn`, body: { branchId: A.branchId, amount: 10_000 }, count: "loyalty_transactions WHERE kind = 'EARN'", changed: [{ amount: 10_001 }, { note: 'x' }], elsewhere: { path: `/loyalty/members/${m2.id}/earn`, body: { branchId: branch2 } } },
      'sadakat kullanım': { path: `/loyalty/members/${m1.id}/redeem`, body: { branchId: A.branchId, points: 100, verification: { method: 'CARD', code: m1.code } }, count: "loyalty_transactions WHERE kind = 'REDEEM'", changed: [{ points: 101 }], elsewhere: { body: { branchId: branch2 } } },
      'sadakat düzeltme': { path: `/loyalty/members/${m1.id}/adjust`, body: { points: 50, note: 'Düzeltme' }, count: "loyalty_transactions WHERE kind = 'ADJUST'", changed: [{ points: 51 }], elsewhere: { path: `/loyalty/members/${m2.id}/adjust` } },
      'sadakat onaylı düzeltme': { path: `/loyalty/members/${big1.id}/adjust`, body: { points: 2_000, note: 'Büyük düzeltme' }, count: 'loyalty_adjust_requests WHERE true', changed: [{ points: 2_001 }], elsewhere: { path: `/loyalty/members/${big2.id}/adjust` } },
      'personel puanı': { path: `/pos-admin/staff-points/wallets/${staff.membershipId}/grant`, body: { businessId: A.businessId, points: 20, note: 'Ödül' }, count: 'pos_staff_point_txs WHERE true', changed: [{ points: 21 }], elsewhere: { path: `/pos-admin/staff-points/wallets/${staff2.membershipId}/grant` } },
      'prim puanı': { path: `/bonus/plans/${plan}/points`, body: { membershipId: staff.membershipId, points: 5, reason: 'Vitrin' }, count: 'bonus_point_adjustments WHERE true', changed: [{ points: 6 }], elsewhere: { body: { membershipId: staff2.membershipId } } },
      'hakediş': { path: '/sales-reports-network/channel-settlements', body: { branchId: A.branchId, platform: 'Yemeksepeti', periodFrom: day, periodTo: day, payoutAmount: 80_000 }, count: 'channel_settlements WHERE true', changed: [{ payoutAmount: 1 }, { note: 'x' }], elsewhere: { body: { branchId: branch2 } } },
      'demirbaş': { path: '/accounting/fixed-assets', body: asset, count: 'fixed_assets WHERE true', changed: [{ cost: 1 }, { name: 'Dolap' }], elsewhere: { body: { branchId: branch2 } } },
    };
    const kg = (await api(A).get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id as string;
    const stockCategory = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Mutfak' }).expect(201)).body.id as string;
    const product = async (name: string, type = 'RAW') => (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: stockCategory, name, unitId: kg, type, requestable: true }).expect(201)).body.id as string;
    const un = await product('Un'), hamur = await product('Hamur', 'SEMI');
    const warehouse = async (branchId: string) => {
      const list = (await api(A).get('/stock/warehouses').expect(200)).body.items.filter((w: any) => w.branchId === branchId);
      return (list[0] ?? (await api(A).post('/stock/warehouses').send({ branchId, name: 'Depo' }).expect(201)).body).id as string;
    };
    const depo = await warehouse(A.branchId), depo2 = await warehouse(branch2);
    const recipeId = (await api(A).post('/stock/recipes').send({ businessId: A.businessId, kind: 'SEMI', stockProductId: hamur, yieldQuantity: 1, lines: [{ productId: un, quantity: 1, unitId: kg }] }).expect(201)).body.id as string;
    const both = await invite('Personel', [{ branchId: A.branchId }], 'Can Personel');
    const soon = (hours: number) => new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000 + hours * 3_600_000).toISOString();
    const line = { productId: un, unitId: kg, quantity: 4 };
    const pick = (supplier: string, quantity = 2) => ({ productId: un, supplierId: supplier, quantity });
    shelf = { warehouseId: depo, productId: hamur };
    cases = {
      ...others,
      'sabit maliyet': { path: '/finance/recurring-costs', body: { branchId: A.branchId, categoryId, name: 'Kira', amount: 50_000, schedule: 'MONTHLY', monthDays: [1] }, count: 'recurring_costs WHERE true', changed: [{ amount: 50_001 }, { monthDays: [2] }], elsewhere: { body: { branchId: branch2 } } },
      'satın alma talebi': { path: '/purchasing/requests', body: { warehouseId: depo, lines: [line] }, count: 'purchase_requests WHERE true', changed: [{ note: 'x' }, { lines: [{ ...line, quantity: 5 }] }], elsewhere: { body: { warehouseId: depo2 } } },
      'sipariş': { path: '/purchasing/orders', body: { warehouseId: depo, supplierId, lines: [{ ...line, unitPrice: 900 }] }, count: "purchase_orders WHERE source = 'MANUAL'", changed: [{ supplierId: supplier2 }, { lines: [{ ...line, unitPrice: 901 }] }], elsewhere: { body: { warehouseId: depo2 } } },
      'öneriden sipariş': { path: '/purchasing/suggestions/order', body: { warehouseId: depo, lines: [pick(supplierId), pick(supplier2)] }, rows: 2, count: "purchase_orders WHERE source = 'SUGGESTION'", changed: [{ lines: [pick(supplierId)] }, { lines: [pick(supplierId), pick(supplier2, 3)] }], elsewhere: { body: { warehouseId: depo2 } } },
      'iş emri': { path: '/production/work-orders', body: { recipeId, sourceWarehouseId: depo, plannedDate: day, quantity: 3 }, count: 'production_work_orders WHERE true', changed: [{ quantity: 4 }, { lotNo: 'P1' }], elsewhere: { body: { sourceWarehouseId: depo2 } } },
      'fazla mesai': { path: '/overtime', body: { branchId: A.branchId, membershipId: staff.membershipId, workDate: day, minutes: 60, note: 'Sayım' }, count: 'overtime_records WHERE true', changed: [{ minutes: 61 }, { approve: false }], elsewhere: { body: { branchId: branch2, membershipId: staff2.membershipId } } },
      'açık vardiya': { path: '/open-shifts', body: { branchId: A.branchId, startsAt: soon(30), endsAt: soon(38) }, count: 'open_shifts WHERE true', changed: [{ endsAt: soon(37) }, { note: 'x' }], elsewhere: { body: { branchId: branch2 } } },
      'görev': { path: '/tasks', body: { branchId: A.branchId, title: 'Vitrin', targetKind: 'PERSON', assignees: [{ membershipId: staff.membershipId }, { membershipId: both.membershipId }] }, rows: 2, count: 'tasks WHERE urgent = false', changed: [{ title: 'Depo' }, { assignees: [{ membershipId: staff.membershipId }] }], elsewhere: { body: { branchId: branch2 } } },
      'acil görev': { path: '/tasks/urgent', body: { branchId: A.branchId, title: 'Su kaçağı' }, count: 'tasks WHERE urgent = true', changed: [{ title: 'Elektrik' }], elsewhere: { path: '/tasks' } },
      'ürün talebi': { path: '/stock/product-requests', body: { warehouseId: depo, supplyWarehouseId: depo2, lines: [line] }, count: 'stock_product_requests WHERE true', changed: [{ note: 'x' }, { lines: [{ ...line, quantity: 5 }] }], elsewhere: { body: { warehouseId: depo2, supplyWarehouseId: depo } } },
      'izin bakiyesi': { path: `/leave-balances/${staff.membershipId}/adjustments`, body: { effectiveOn: day, days: 2, kind: 'CORRECTION', note: 'Devir' }, count: 'leave_balance_adjustments WHERE true', changed: [{ days: 3 }, { kind: 'PAID_OUT' }], elsewhere: { path: `/leave-balances/${both.membershipId}/adjustments` } },
      'ödeme sözü': { path: `/finance/parties/${supplierId}/payment-promises`, body: { promiseDate: day, amount: 10_000 }, count: 'ledger_payment_promises WHERE true', changed: [{ amount: 10_001 }, { note: 'x' }], elsewhere: { path: `/finance/parties/${supplier2}/payment-promises` } },
    } as Record<Name, Case>;
    otherAccount = { ...cases.gider, body: expense(B.branchId, first(await category(B))) };
    await db.query('UPDATE loyalty_programs SET adjust_approval_limit = 1000 WHERE business_id = $1', [A.businessId]);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });
  /** Onay bekleyen düzeltme kişi başına birdir; sonraki deneme için kapatılır. */
  const settle = () => db.query("UPDATE loyalty_adjust_requests SET status = 'CANCELLED' WHERE account_id = $1", [A.accountId]);

  describe.each(ENDPOINTS)('%s', (name) => {
    let c: Case;
    beforeEach(async () => { c = cases[name]; await settle(); });
    const wrote = async (n: number, before: number) => expect(await count(c)).toBe(before + n * (c.rows ?? 1));

    it('ardışık tekrar bir kez yazılır; kimliksiz ve null kimlikli istek eskisi gibi ayrı kayıttır', async () => {
      const before = await count(c);
      const body = { ...c.body, clientRequestId: randomUUID() };
      const a = await post(c, body);
      expect([a.status, a.body.message]).toEqual([a.status < 300 ? a.status : 201, undefined]);
      expect(a.body).not.toHaveProperty('duplicate');
      const b = await post(c, { ...body, clientRequestId: body.clientRequestId.toUpperCase() });
      expect([b.status, b.body.message]).toEqual([a.status, undefined]);
      expect(b.body).toEqual({ ...a.body, duplicate: true });
      await wrote(1, before);
      for (const extra of [{}, { clientRequestId: null }]) {
        await settle();
        const r = await post(c, { ...c.body, ...extra });
        expect(r.status).toBe(a.status);
        expect(r.body).not.toHaveProperty('duplicate');
      }
      await wrote(3, before);
      await post(c, { ...c.body, clientRequestId: 'x' }).expect(400);
    });

    it('dört eş zamanlı istek bir kez yazılır', async () => {
      const before = await count(c);
      const body = { ...c.body, clientRequestId: randomUUID() };
      const all = await Promise.all([1, 2, 3, 4].map(() => post(c, body)));
      expect(all.map((r) => [r.status < 300, r.body.message])).toEqual(Array(4).fill([true, undefined]));
      expect(all.filter((r) => r.body.duplicate)).toHaveLength(3);
      // Bekleyen istek de ilk kaydın son halini görür (ör. işlenmiş bakiye).
      for (const r of all) expect({ ...r.body, duplicate: true }).toEqual({ ...all[0].body, duplicate: true });
      await wrote(1, before);
    });

    it('değişen içerik ve başka şube 409 alır; yanıt eski kaydı anlatmaz', async () => {
      const before = await count(c);
      const body = { ...c.body, clientRequestId: randomUUID() };
      expect((await post(c, body)).status).toBeLessThan(300);
      const other = { path: c.elsewhere.path ?? c.path };
      for (const [where, extra] of [...c.changed.map((x) => [c, x] as const), [other, c.elsewhere.body ?? {}] as const]) {
        const r = await post(where, { ...body, ...extra });
        expect([r.status, r.body.code]).toEqual([409, 'REQUEST_ID_REUSED']);
        expect(Object.keys(r.body).sort()).toEqual(['code', 'message', 'statusCode']);
      }
      await wrote(1, before);
    });

    it('çok eski tekrar ilk yanıtı almaz ama ikinci kaydı da yazmaz', async () => {
      const body = { ...c.body, clientRequestId: randomUUID() };
      expect((await post(c, body)).status).toBeLessThan(300);
      const before = await count(c);
      await settle();
      await db.query("UPDATE audit_logs SET created_at = created_at - interval '3 days' WHERE account_id = $1", [A.accountId]);
      const r = await post(c, body);
      expect([r.status, r.body.code]).toEqual([409, 'REQUEST_ID_REUSED']);
      await wrote(0, before);
    });

    it('yetkisiz kişi kimliğin kullanıldığını öğrenemez', async () => {
      const body = { ...c.body, clientRequestId: randomUUID() };
      expect((await post(c, body)).status).toBeLessThan(300);
      const seen = await post(c, body, outsider), unseen = await post(c, { ...body, clientRequestId: randomUUID() }, outsider);
      expect(seen.status).toBe(403);
      expect(seen.body).toEqual(unseen.body);
    });
  });

  it('başka hesabın kimliği yalnız 409 alır, kayıt yazılmaz; işlem geçmişi isteğin özetini göstermez', async () => {
    const c = cases.gider, clientRequestId = randomUUID();
    await post(c, { ...c.body, clientRequestId }).expect(201);
    const before = await count(c, B);
    const r = await post(otherAccount, { ...otherAccount.body, clientRequestId }, B, B).expect(409);
    expect(r.body.code).toBe('REQUEST_ID_REUSED');
    expect(await count(c, B)).toBe(before);
    const { items } = (await api(A).get('/audit-trail').query({ entityId: clientRequestId }).expect(200)).body;
    expect(items).toHaveLength(1);
    expect(items[0].meta).not.toHaveProperty('request');
  });

  it('yetkili başka kişinin aynı isteği tekrar sayılmaz: 409 alır, ilk kaydı görmez', async () => {
    const c = cases.gider, body = { ...c.body, clientRequestId: randomUUID() };
    const manager = await invite('İşletme Yöneticisi', [{ businessId: A.businessId }], 'Can Yönetici');
    await post(c, body).expect(201);
    const before = await count(c);
    const r = await post(c, body, manager).expect(409);
    expect(Object.keys(r.body).sort()).toEqual(['code', 'message', 'statusCode']);
    expect(r.body.code).toBe('REQUEST_ID_REUSED');
    await post(c, { ...body, clientRequestId: randomUUID() }, manager).expect(201);
    expect(await count(c)).toBe(before + 1);
  });

  it('reddedilen istek kimliği tüketmez; düzeltilen kaydın tekrarı güncel kaydı, silinenin tekrarı 409 alır', async () => {
    const c = cases.gider, body = { ...c.body, clientRequestId: randomUUID() };
    await post(c, { ...body, businessDate: '2099-01-01' }).expect(400);
    const id = (await post(c, body).expect(201)).body.id;
    expect(id).toBe(body.clientRequestId);
    await api(A).patch(`/finance/expenses/${id}`).send({ amount: 99 }).expect(200);
    expect((await post(c, body).expect(201)).body).toMatchObject({ id, amount: 99, duplicate: true });
    await api(A).delete(`/finance/expenses/${id}`).expect(204);
    expect((await post(c, body).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    const s = cases['hakediş'], sent = { ...s.body, clientRequestId: randomUUID() }, before = await count(s);
    await post(s, sent).expect(201);
    await api(A).delete(`${s.path}/${sent.clientRequestId}`);
    expect((await post(s, sent).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(await count(s)).toBe(before);
  });

  it('kapanan günde tekrar ilk kaydı bildirir, yeni kayıt yazılmaz', async () => {
    const c = cases.gider, body = { ...c.body, paymentMethod: 'CASH_REGISTER', clientRequestId: randomUUID() };
    await post(c, body).expect(201);
    await db.query(`INSERT INTO cash_closings (id, account_id, business_id, branch_id, business_date, status, created_by_name, approved_at, approved_by_name, updated_at)
      VALUES (gen_random_uuid(), $1, $2, $3, $4, 'APPROVED', 'Sahip', now(), 'Sahip', now())`, [A.accountId, A.businessId, A.branchId, day]);
    try {
      expect((await post(c, body).expect(201)).body).toMatchObject({ duplicate: true });
      await post(c, { ...body, clientRequestId: randomUUID() }).expect(409);
    } finally { await db.query('DELETE FROM cash_closings WHERE account_id = $1', [A.accountId]); }
  });

  it('elle yazılan aynı belge numarası eş zamanlı gelse de bir kez yazılır', async () => {
    const c = cases['numarasız belge'], before = await count(c);
    const all = await Promise.all(['Abc-1', 'abc-1', 'ABC-1', 'Abc-1'].map((documentNo) => post(c, { ...c.body, documentNo })));
    expect(all.map((r) => r.status).sort()).toEqual([201, 409, 409, 409]);
    expect(all.filter((r) => r.status === 409).map((r) => r.body.code)).toEqual(Array(3).fill('DOCUMENT_NO_IN_USE'));
    expect(await count(c)).toBe(before + 1);
  });

  it('iptal edilen belgenin tekrarı 409 alır, belge geri gelmez', async () => {
    const c = cases['numarasız belge'], body = { ...c.body, submit: true, clientRequestId: randomUUID() };
    await post(c, body).expect(201);
    await api(A).post(`${c.path}/${body.clientRequestId}/approve`).send({}).expect(200);
    await api(A).post(`${c.path}/${body.clientRequestId}/cancel`).send({ reason: 'Yanlış girildi' }).expect(200);
    const before = await count(c);
    expect((await post(c, body).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(await count(c)).toBe(before);
  });

  it('açık vardiyanın tekrarı, vardiya başladıktan sonra da ilk kaydı bulur; yeni istek ileri saat ister', async () => {
    const c = cases['açık vardiya'];
    const start = Date.now() + 2_000;
    const body = { ...c.body, startsAt: new Date(start).toISOString(), endsAt: new Date(start + 4 * 3_600_000).toISOString(), clientRequestId: randomUUID() };
    await post(c, body).expect(201);
    await new Promise((done) => setTimeout(done, start - Date.now() + 200));
    expect((await post(c, body).expect(201)).body).toMatchObject({ id: body.clientRequestId, duplicate: true });
    await post(c, { ...body, clientRequestId: randomUUID() }).expect(400);
  });

  it('verilen görev işlem geçmişinde şubeyle süzülünce görünür', async () => {
    const c = cases['görev'], clientRequestId = randomUUID();
    await post(c, { ...c.body, clientRequestId }).expect(201);
    const { items } = (await api(A).get('/audit-trail').query({ entityId: clientRequestId, branchId: A.branchId }).expect(200)).body;
    expect(items.map((x: any) => x.action)).toEqual(['task.created']);
  });

  it.each(['tek ürün', 'toplu'])('stok düzeltmesinin tekrarı araya giren çıkışı geri almaz (%s)', async (mode) => {
    const single = mode === 'tek ürün';
    const path = single ? '/stock/adjustments' : '/stock/levels/bulk-adjust';
    const body = (quantity: number, id?: string) => ({
      warehouseId: shelf.warehouseId, clientRequestId: id,
      ...(single ? { productId: shelf.productId, newQuantity: quantity, reasonCode: 'COUNT_DIFF' } : { reason: 'COUNT_DIFF', lines: [{ productId: shelf.productId, quantity }] }),
    });
    const send = (quantity: number, id?: string, who: { token: string } = A) => api(who).post(path).send(body(quantity, id));
    const level = async () => Number((await db.query('SELECT quantity FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2', [shelf.warehouseId, shelf.productId])).rows[0].quantity);
    await send(10).expect((r) => expect([r.status < 300, r.body.message]).toEqual([true, undefined]));
    for (const first of [50, 46]) { // ikincisinde ilk istekte fark çıkmaz
      const id = randomUUID();
      if (first === 46) expect(await level()).toBe(46);
      const a = await send(first, id);
      expect([a.status < 300, a.body.message, a.body.duplicate]).toEqual([true, undefined, undefined]);
      const all = await Promise.all([1, 2, 3].map(() => send(first, id)));
      for (const r of all) expect(r.body).toEqual({ ...a.body, duplicate: true });
      await send(first === 50 ? 46 : 40).expect((r) => expect(r.status).toBeLessThan(300)); // arada mal çıktı
      expect((await send(first, id)).body).toEqual({ ...a.body, duplicate: true });
      expect(await level()).toBe(first === 50 ? 46 : 40);
      const other = await send(first + 1, id);
      expect([other.status, other.body.code]).toEqual([409, 'REQUEST_ID_REUSED']);
      expect((await send(first, id, outsider)).status).toBe(403);
      if (first === 50) {
        await db.query("UPDATE audit_logs SET created_at = created_at - interval '3 days' WHERE account_id = $1", [A.accountId]);
        expect((await send(first, id)).body.code).toBe('REQUEST_ID_REUSED');
        expect(await level()).toBe(46);
      }
    }
  });

  it('gün içi talebin tekrarı, ilki yanıtlandıktan sonra da yeni talep açmaz', async () => {
    const path = '/operational-requests', clientRequestId = randomUUID();
    const body = { kind: 'LATE_EXCUSE', minutes: 20, note: 'Vapur iptal', clientRequestId };
    const rows = async () => (await db.query('SELECT count(*)::int n FROM operational_requests WHERE account_id = $1', [A.accountId])).rows[0].n;
    const all = await Promise.all([1, 2, 3].map(() => api(staff).post(path).send(body)));
    expect(all.map((r) => [r.status, r.body.id])).toEqual(Array(3).fill([201, clientRequestId]));
    await api(A).post(`${path}/${clientRequestId}/decide`).send({ decision: 'APPROVED' }).expect((r) => expect([r.status < 300, r.body.message]).toEqual([true, undefined]));
    expect((await api(staff).post(path).send(body).expect(201)).body).toMatchObject({ id: clientRequestId, status: 'APPROVED', duplicate: true });
    expect((await api(staff).post(path).send({ ...body, minutes: 30 }).expect(409)).body.code).toBe('REQUEST_ID_REUSED');
    expect(await rows()).toBe(1);
    await api(staff).post(path).send({ ...body, clientRequestId: randomUUID() }).expect(201);
    expect(await rows()).toBe(2);
  });

  it('iptal edilen siparişin, talebin, iş emrinin ve arşivlenen sabit maliyetin tekrarı 409 alır', async () => {
    const reason = { reason: 'Yanlış kayıt' };
    const closing: [Name, (id: string) => request.Test][] = [
      ['sipariş', (id) => api(A).post(`/purchasing/orders/${id}/close`).send(reason)],
      ['öneriden sipariş', (id) => api(A).post(`/purchasing/orders/${id}/close`).send(reason)],
      ['satın alma talebi', (id) => api(A).post(`/purchasing/requests/${id}/cancel`).send({})],
      ['iş emri', (id) => api(A).post(`/production/work-orders/${id}/cancel`).send(reason)],
      // Onay bekleyen fazla mesaiyi kişinin kendisi geri çeker.
      ['fazla mesai', (id) => api(staff).post(`/overtime/${id}/cancel`).send({})],
      ['açık vardiya', (id) => api(A).post(`/open-shifts/${id}/cancel`).send({})],
      ['görev', (id) => api(A).delete(`/tasks/${id}`)],
      ['ürün talebi', (id) => api(A).post(`/stock/product-requests/${id}/cancel`).send({})],
      ['izin bakiyesi', (id) => api(A).delete(`/leave-adjustments/${id}`)],
      ['ödeme sözü', (id) => api(A).post(`/finance/payment-promises/${id}/cancel`).send(reason)],
      ['sabit maliyet', (id) => api(A).post(`/finance/recurring-costs/${id}/archive`).send({})],
    ];
    for (const [name, close] of closing) {
      const c = cases[name], body = { ...c.body, ...(name === 'fazla mesai' ? { approve: false } : {}), clientRequestId: randomUUID() };
      expect((await post(c, body)).status).toBe(201);
      const closed = await close(body.clientRequestId);
      expect([name, closed.status < 300, closed.body.message]).toEqual([name, true, undefined]);
      const before = await count(c);
      expect([name, (await post(c, body)).body.code]).toEqual([name, 'REQUEST_ID_REUSED']);
      expect(await count(c)).toBe(before);
    }
  });

  it.each(['sadakat kullanım', 'sadakat düzeltme'] as const)('%s: aynı anda gelen ayrı istekler bakiyeyi eksiye düşürmez', async (name) => {
    const c = cases[name], memberId = c.path.split('/')[3];
    const points = name === 'sadakat kullanım' ? 900 : -900;
    for (let round = 0; round < 3; round++) {
      await db.query('UPDATE loyalty_members SET balance = 900 WHERE id = $1', [memberId]);
      const before = await count(c);
      const all = await Promise.all(Array.from({ length: 6 }, () => post(c, { ...c.body, points, clientRequestId: randomUUID() })));
      expect(all.filter((r) => r.status < 300).map((r) => r.status)).toHaveLength(1);
      expect(await count(c)).toBe(before + 1);
      expect((await db.query('SELECT balance FROM loyalty_members WHERE id = $1', [memberId])).rows[0].balance).toBe(0);
    }
    await db.query('UPDATE loyalty_members SET balance = 5000 WHERE id = $1', [memberId]);
  });

  it('SMS koduyla ödül kullanımının tekrarı kodu yeniden istemez', async () => {
    const c = cases['sadakat kullanım'], memberId = c.path.split('/')[3];
    const codeId = randomUUID();
    await db.query("INSERT INTO loyalty_redeem_codes (id, account_id, member_id, code_hash, expires_at, created_at) VALUES ($1, $2, $3, $4, now() at time zone 'utc' + interval '5 min', now() at time zone 'utc')", [codeId, A.accountId, memberId, codeHash(codeId, '123456')]);
    const before = await count(c);
    const body = { ...c.body, verification: { method: 'SMS', code: '123456' }, clientRequestId: randomUUID() };
    const all = await Promise.all([1, 2, 3].map(() => post(c, body)));
    expect(all.map((r) => [r.status, r.body.message])).toEqual(Array(3).fill([201, undefined]));
    expect(await count(c)).toBe(before + 1);
    await post(c, { ...body, clientRequestId: randomUUID() }).expect(400);
  });
});
