/**
 * Şubenin ürün talebi: ileri tarihli istenen gün, sipariş kuralları (son
 * saat, teslim günü, en düşük tutar, koli katı; uyar ya da engelle), onayda
 * kalan stok, eksiğin tek sonraki sevkiyata bırakılması, farklı birimlerin
 * birleşmesi ve arşiv. Veritabanı ortaktır: her şey kendi hesabında ölçülür.
 */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { addDays, localClock } from '../src/common/clock';
import { isoWeekday } from '../src/stock/stock-request-rules';
import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
}

describe('ürün talebi: kural, kalan stok, birleştirme, arşiv', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let merkezM: Person;
  let subeM: Person;
  let isteyen: Person;
  /** Merkez şubede stok yöneten: kuralı yazan. */
  let yoneten: Person;
  let subeId: string;
  let merkezDepo: string;
  let subeDepo: string;
  let unit: Record<string, string>;
  let cat: string;

  const PR = '/stock/product-requests';
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const today = (tz = 'Europe/Istanbul') => localClock(new Date(), tz).day;
  const level = async (warehouseId: string, productId: string) =>
    Number((await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0]?.q ?? 0);

  async function invite(roleId: string, units: object[], name: string): Promise<Person> {
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('talep'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken };
  }

  /** Merkez deposunda stoku olan, talep edilebilir yeni kart. */
  async function card(name: string, stock = 100, extra: object = {}, unitAbbr = 'kg', price: number | null = 1_000) {
    const id = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit[unitAbbr], type: 'RAW', requestable: true, ...extra }).expect(201)).body.id as string;
    if (stock) {
      await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, lines: [{ productId: id, quantity: stock, unitId: unit[unitAbbr], ...(price === null ? {} : { unitPrice: price }) }] }).expect(201);
    }
    return id;
  }
  const body = (lines: object[], extra: object = {}) => ({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, lines, ...extra });
  const ask = async (lines: object[], extra: object = {}, who: Person = subeM) => (await api(who).post(PR).send(body(lines, extra)).expect(201)).body;
  const kg = (productId: string, quantity: number) => ({ productId, quantity, unitId: unit.kg });
  const g = (productId: string, quantity: number) => ({ productId, quantity, unitId: unit.g });
  const setRule = async (rule: object) => (await api(yoneten).put(`${PR}/rules`).send({ supplyWarehouseId: merkezDepo, mode: 'BLOCK', ...rule }).expect(200)).body;
  const clearRules = async () => {
    for (const r of (await api(yoneten).get(`${PR}/rules`).expect(200)).body.items) await api(yoneten).delete(`${PR}/rules/${r.id}`).expect(204);
  };
  const requestsIn = async () => Number((await db.query('SELECT count(*) AS n FROM stock_product_requests WHERE account_id = $1', [A.accountId])).rows[0].n);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Talep Kafe');
    B = await signup(app, 'Yabancı Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    subeId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    const roles = (await api(A).get('/roles').expect(200)).body;
    const mudur = roles.find((r: any) => r.name === 'Şube Müdürü').id;
    merkezM = await invite(mudur, [{ branchId: A.branchId }], 'Müdür Merkez');
    subeM = await invite(mudur, [{ branchId: subeId }], 'Müdür Moda');
    const talep = (await api(A).post('/roles').send({ name: 'Talep açan', permissions: [{ permission: 'STOCK_REQUEST', scope: 'BRANCH' }] }).expect(201)).body.id;
    isteyen = await invite(talep, [{ branchId: subeId }], 'Talep Açan');
    const depo = (await api(A).post('/roles').send({ name: 'Depo sorumlusu', permissions: ['STOCK_MANAGE', 'STOCK_TRANSFER'].map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201)).body.id;
    yoneten = await invite(depo, [{ branchId: A.branchId }], 'Depo Sorumlusu');
    unit = Object.fromEntries((await api(A).get('/stock/units').expect(200)).body.items.map((u: any) => [u.abbreviation, u.id]));
    const whs = (await api(A).get('/stock/warehouses').expect(200)).body.items;
    merkezDepo = whs.find((w: any) => w.branchId === A.branchId && w.isSales).id;
    subeDepo = whs.find((w: any) => w.branchId === subeId && w.isSales).id;
    cat = (await api(A).post('/stock/categories').send({ businessId: A.businessId, name: 'Kuru gıda' }).expect(201)).body.id;
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  describe('istenen gün', () => {
    it('ileri bir gün istenebilir; bir yıldan ilerisi reddedilir', async () => {
      const p = await card('Un');
      const r = await ask([kg(p, 1)], { neededDate: addDays(today(), 3) });
      expect(r.neededDate).toBe(addDays(today(), 3));
      const u = await api(subeM).put(`${PR}/${r.id}`).send({ neededDate: addDays(today(), 5), lines: [kg(p, 1)] }).expect(200);
      expect(u.body.neededDate).toBe(addDays(today(), 5));
      await api(subeM).post(PR).send(body([kg(p, 1)], { neededDate: addDays(today(), 400) })).expect(400);
    });
  });

  describe('birleştirme', () => {
    it('500 g ve 1 kg tek satırda 1,5 kg olur; notlar ve en erken istenen gün kalır', async () => {
      const p = await card('Kakao');
      const a = await ask([{ ...g(p, 500), note: 'Koyu' }], { neededDate: addDays(today(), 6) });
      const b = await ask([{ ...kg(p, 1), note: 'Açık' }], { neededDate: addDays(today(), 2) });
      const m = (await api(subeM).post(`${PR}/merge`).send({ ids: [a.id, b.id] }).expect(200)).body;
      expect(m.lines).toHaveLength(1);
      expect(m.lines[0]).toMatchObject({ productId: p, quantity: 1.5, unit: 'kg', note: 'Koyu · Açık' });
      expect(m.neededDate).toBe(addDays(today(), 2));
    });

    it('büyük birimde kaybolacak miktar küçük birimde toplanır', async () => {
      const p = await card('Safran', 1, {}, 'g');
      const a = await ask([g(p, 0.05)]);
      const b = await ask([kg(p, 1)]);
      const m = (await api(subeM).post(`${PR}/merge`).send({ ids: [a.id, b.id] }).expect(200)).body;
      expect(m.lines).toHaveLength(1);
      expect(m.lines[0]).toMatchObject({ quantity: 1000.05, unit: 'g' });
    });

    it('ayrı taleplerin sevkinde de transfer satırı tek olur, taleplerin sevk edileni kendi biriminde kalır', async () => {
      const p = await card('Nişasta');
      const a = await ask([g(p, 500)]);
      const b = await ask([kg(p, 1)]);
      for (const r of [a, b]) await api(merkezM).post(`${PR}/${r.id}/approve`).send({}).expect(200);
      const s = (await api(merkezM).post(`${PR}/ship`).send({ ids: [a.id, b.id] }).expect(200)).body;
      const t = (await api(merkezM).get(`/stock/transfers/${s.transfers[0].transferId}`).expect(200)).body;
      expect(t.lines).toHaveLength(1);
      expect(t.lines[0]).toMatchObject({ quantity: 1.5, unit: 'kg', baseQuantity: 1.5, lineTotal: 1_500 });
      expect((await api(merkezM).get(`${PR}/${a.id}`).expect(200)).body).toMatchObject({ status: 'SHIPPED', lines: [{ shippedQuantity: 500, unit: 'g' }] });
      expect(await level(merkezDepo, p)).toBe(98.5);
    });
  });

  describe('onayda kalan stok', () => {
    it('onay öncesi depoda ne kalacağı ve başka taleplere ayrılan görünür; ayrılanı yalnız tedarik eden görür', async () => {
      const p = await card('Pirinç', 10);
      const other = await ask([kg(p, 4)]);
      await api(merkezM).post(`${PR}/${other.id}/approve`).send({}).expect(200);
      const r = await ask([g(p, 7_000)]);
      const line = (await api(merkezM).get(`${PR}/${r.id}`).expect(200)).body.lines[0];
      expect(line).toMatchObject({ available: 10, stockRatio: 0.001, reserved: 4, stockAfter: 3, stockAfterReserved: -1 });
      const mine = (await api(subeM).get(`${PR}/${r.id}`).expect(200)).body.lines[0];
      expect(mine).toMatchObject({ available: 10, stockAfter: 3, reserved: null, stockAfterReserved: null });
      await api(merkezM).post(`${PR}/${r.id}/reject`).send({ reason: 'Stok yetmiyor' }).expect(200);
      expect((await api(merkezM).get(`${PR}/${r.id}`).expect(200)).body.lines[0]).toMatchObject({ stockAfter: null, stockAfterReserved: null });
    });
  });

  describe('sonraki sevkiyata bırakılan eksik', () => {
    const drafts = async (col: 'carried_from_request_id' | 'carried_from_transfer_id', id: string) =>
      (await db.query(`SELECT id, status, document_no FROM stock_product_requests WHERE ${col} = $1 ORDER BY created_at`, [id])).rows;
    const sent = async (p: string, quantity: number) => {
      const r = await ask([kg(p, quantity)]);
      await api(merkezM).post(`${PR}/${r.id}/approve`).send({}).expect(200);
      const s = (await api(merkezM).post(`${PR}/ship`).send({ ids: [r.id] }).expect(200)).body;
      const t = (await api(subeM).get(`/stock/transfers/${s.transfers[0].transferId}`).expect(200)).body;
      return { requestId: r.id as string, transferId: t.id as string, lineId: t.lines[0].id as string };
    };

    it('onayda düşürülen miktar tek taslakta bekler; karar geri alınınca taslak kapanır, yeniden onayda yine tek taslak açılır', async () => {
      const p = await card('Mısır');
      const r = await ask([kg(p, 10)]);
      const approve = () => api(merkezM).post(`${PR}/${r.id}/approve`).send({ lines: [{ lineId: r.lines[0].id, approvedQuantity: 6 }], deferShortage: true }).expect(200);
      const ok = (await approve()).body;
      expect(ok.nextShipment).toMatchObject({ status: 'APPROVED', documentNo: expect.stringMatching(/^TLP-/) });
      const draft = (await api(merkezM).get(`${PR}/${ok.nextShipment.id}`).expect(200)).body;
      expect(draft).toMatchObject({ status: 'APPROVED', carriedFrom: { type: 'REQUEST', id: r.id, documentNo: r.documentNo }, can: { ship: true } });
      expect(draft.lines).toHaveLength(1);
      expect(draft.lines[0]).toMatchObject({ productId: p, quantity: 4, approvedQuantity: 4, remaining: 4 });
      await api(merkezM).post(`${PR}/${r.id}/revert`).expect(200);
      expect(await drafts('carried_from_request_id', r.id)).toEqual([expect.objectContaining({ status: 'CANCELLED' })]);
      const again = (await approve()).body;
      expect((await drafts('carried_from_request_id', r.id)).map((d) => d.status)).toEqual(['CANCELLED', 'APPROVED']);
      // Taslak sevk edildiyse karar geri alınamaz: aynı mal iki kez onaylanırdı.
      await api(merkezM).post(`${PR}/ship`).send({ ids: [again.nextShipment.id] }).expect(200);
      const no = await api(merkezM).post(`${PR}/${r.id}/revert`).expect(409);
      expect(no.body.code).toBe('NEXT_SHIPMENT_USED');
    });

    it('alan gönderilmezse ve miktar düşürülmezse taslak açılmaz', async () => {
      const p = await card('Arpa');
      const a = await ask([kg(p, 5)]);
      expect((await api(merkezM).post(`${PR}/${a.id}/approve`).send({ lines: [{ lineId: a.lines[0].id, approvedQuantity: 2 }] }).expect(200)).body.nextShipment).toBeNull();
      const b = await ask([kg(p, 5)]);
      expect((await api(merkezM).post(`${PR}/${b.id}/approve`).send({ deferShortage: true }).expect(200)).body.nextShipment).toBeNull();
    });

    it('teslimde eksik kaynağa döner ve bir kez sevk taslağı olur; ikinci teslim yeni taslak açmaz', async () => {
      const p = await card('Yulaf', 20);
      const s = await sent(p, 10);
      const receive = { lines: [{ lineId: s.lineId, receivedQuantity: 7 }], shortageAction: 'NEXT_SHIPMENT' };
      const both = await Promise.all([1, 2].map(() => api(subeM).post(`/stock/transfers/${s.transferId}/receive`).send(receive)));
      expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
      const got = both.find((x) => x.status === 200)!.body;
      expect(got).toMatchObject({ status: 'RECEIVED', hasDifference: true, shortageAction: 'RETURN_TO_SOURCE', nextShipment: { status: 'APPROVED' } });
      expect(got.lines[0].lossAmount).toBe(0);
      expect([await level(merkezDepo, p), await level(subeDepo, p)]).toEqual([13, 7]);
      const list = await drafts('carried_from_transfer_id', s.transferId);
      expect(list).toHaveLength(1);
      const draft = (await api(merkezM).get(`${PR}/${list[0].id}`).expect(200)).body;
      expect(draft).toMatchObject({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, carriedFrom: { type: 'TRANSFER', id: s.transferId }, lines: [{ productId: p, quantity: 3, remaining: 3 }] });
      await api(merkezM).post(`${PR}/ship`).send({ ids: [draft.id] }).expect(200);
      expect(await level(merkezDepo, p)).toBe(10);
      // Taslağı yola çıkmış teslim iptal edilemez: aynı mal iki kez gönderilirdi.
      const no = await api(A).post(`/stock/transfers/${s.transferId}/cancel`).send({ reason: 'Yanlış teslim alındı' }).expect(409);
      expect(no.body.code).toBe('NEXT_SHIPMENT_USED');
    });

    it('teslim iptal edilince bekleyen taslak kapanır ve asıl talep yeniden açılır; eksik yoksa taslak açılmaz', async () => {
      const p = await card('Çavdar', 20);
      const s = await sent(p, 10);
      await api(subeM).post(`/stock/transfers/${s.transferId}/receive`).send({ lines: [{ lineId: s.lineId, receivedQuantity: 8 }], shortageAction: 'NEXT_SHIPMENT' }).expect(200);
      await api(A).post(`/stock/transfers/${s.transferId}/cancel`).send({ reason: 'Yanlış teslim alındı' }).expect(200);
      expect(await drafts('carried_from_transfer_id', s.transferId)).toEqual([expect.objectContaining({ status: 'CANCELLED' })]);
      expect((await api(merkezM).get(`${PR}/${s.requestId}`).expect(200)).body).toMatchObject({ status: 'APPROVED', lines: [{ remaining: 10 }] });
      expect([await level(merkezDepo, p), await level(subeDepo, p)]).toEqual([20, 0]);
      const f = await sent(p, 5);
      const full = await api(subeM).post(`/stock/transfers/${f.transferId}/receive`).send({ shortageAction: 'NEXT_SHIPMENT' }).expect(200);
      expect(full.body).toMatchObject({ shortageAction: null, nextShipment: null });
    });

    /** Onayda `given` verilir, kalanı sonraki sevkiyata bırakılır; taslağın ayrıntısı döner. */
    const defer = async (id: string, given: number) => {
      const lineId = (await api(merkezM).get(`${PR}/${id}`).expect(200)).body.lines[0].id;
      const r = (await api(merkezM).post(`${PR}/${id}/approve`).send({ lines: [{ lineId, approvedQuantity: given }], deferShortage: true }).expect(200)).body;
      return (await api(merkezM).get(`${PR}/${r.nextShipment.id}`).expect(200)).body;
    };
    const status = async (id: string) => (await db.query('SELECT status FROM stock_product_requests WHERE id = $1', [id])).rows[0].status as string;

    it('taslağın da eksiği bırakıldıysa karar geri alınınca zincirin tamamı kapanır', async () => {
      const p = await card('Karabuğday');
      const r = await ask([kg(p, 10)]);
      const first = await defer(r.id, 6);
      await api(merkezM).post(`${PR}/${first.id}/revert`).expect(200);
      const second = await defer(first.id, 1);
      expect(second.lines[0].quantity).toBe(3);
      await api(merkezM).post(`${PR}/${r.id}/revert`).expect(200);
      expect([await status(r.id), await status(first.id), await status(second.id)]).toEqual(['PENDING', 'CANCELLED', 'CANCELLED']);
    });

    it('zincirin ucu yola çıktıysa karar geri alınamaz, aradaki taslak geri çekilmiş olsa da', async () => {
      const p = await card('Kinoa');
      const r = await ask([kg(p, 10)]);
      const first = await defer(r.id, 6);
      await api(merkezM).post(`${PR}/${first.id}/revert`).expect(200);
      const second = await defer(first.id, 1);
      await api(merkezM).post(`${PR}/ship`).send({ ids: [second.id] }).expect(200);
      expect((await api(merkezM).post(`${PR}/${r.id}/revert`).expect(409)).body).toMatchObject({ code: 'NEXT_SHIPMENT_USED', requestId: second.id });
      expect(await status(first.id)).toBe('APPROVED');
      await api(subeM).post(`${PR}/${first.id}/cancel`).send({}).expect(200);
      expect((await api(merkezM).post(`${PR}/${r.id}/revert`).expect(409)).body.code).toBe('NEXT_SHIPMENT_USED');
      // Asıl talep geri çekilirse yoldaki mala dokunulmaz.
      await api(subeM).post(`${PR}/${r.id}/cancel`).send({}).expect(200);
      expect([await status(r.id), await status(second.id)]).toEqual(['CANCELLED', 'SHIPPED']);
    });

    it('başka taleple birleşmiş taslak geri çekildiyse teslim iptal edilebilir', async () => {
      const p = await card('Amarant', 20);
      const s = await sent(p, 10);
      const got = (await api(subeM).post(`/stock/transfers/${s.transferId}/receive`).send({ lines: [{ lineId: s.lineId, receivedQuantity: 7 }], shortageAction: 'NEXT_SHIPMENT' }).expect(200)).body;
      await api(merkezM).post(`${PR}/${got.nextShipment.id}/revert`).expect(200);
      const other = await ask([kg(p, 2)]);
      const into = (await api(subeM).post(`${PR}/merge`).send({ ids: [got.nextShipment.id, other.id] }).expect(200)).body;
      expect(into).toMatchObject({ id: got.nextShipment.id, lines: [{ quantity: 5 }] });
      const cancel = () => api(A).post(`/stock/transfers/${s.transferId}/cancel`).send({ reason: 'Yanlış teslim alındı' });
      expect((await cancel().expect(409)).body.code).toBe('NEXT_SHIPMENT_USED');
      await api(subeM).post(`${PR}/${into.id}/cancel`).send({}).expect(200);
      await cancel().expect(200);
      expect([await level(merkezDepo, p), await level(subeDepo, p)]).toEqual([20, 0]);
    });

    it('taslağın sevki ile kararın geri alınması aynı anda gelirse yalnız biri olur', async () => {
      const p = await card('Teff', 200);
      for (let i = 0; i < 6; i++) {
        const r = await ask([kg(p, 10)]);
        const draft = await defer(r.id, 6);
        const [ship, revert] = await Promise.all([api(merkezM).post(`${PR}/ship`).send({ ids: [draft.id] }), api(merkezM).post(`${PR}/${r.id}/revert`)]);
        expect([ship.status, revert.status].sort()).toEqual([200, 409]);
        expect([await status(r.id), await status(draft.id)]).toEqual(ship.status === 200 ? ['APPROVED', 'SHIPPED'] : ['PENDING', 'CANCELLED']);
      }
    });
  });

  describe('sipariş kuralları', () => {
    afterEach(clearRules);

    it('kuralı yalnız tedarik deposunun şubesinde stok yöneten yazar ve siler; başka hesap göremez', async () => {
      const rule = { supplyWarehouseId: merkezDepo, mode: 'WARN', weekdays: [1, 4], leadDays: 1, cutoffTime: '17:00', minAmount: 50_000 };
      await api(subeM).put(`${PR}/rules`).send(rule).expect(403);
      await api(isteyen).put(`${PR}/rules`).send(rule).expect(403);
      await api(merkezM).put(`${PR}/rules`).send(rule).expect(403);
      await api(B, B).put(`${PR}/rules`).send(rule).expect(404);
      await api(yoneten).put(`${PR}/rules`).send({ ...rule, cutoffTime: '25:00' }).expect(400);
      await api(yoneten).put(`${PR}/rules`).send({ ...rule, weekdays: [8] }).expect(400);
      await api(yoneten).put(`${PR}/rules`).send({ ...rule, branchId: B.branchId }).expect(404);
      const made = (await api(yoneten).put(`${PR}/rules`).send(rule).expect(200)).body;
      expect(made).toMatchObject({ supplyWarehouseId: merkezDepo, branchId: null, mode: 'WARN', weekdays: [1, 4], leadDays: 1, cutoffTime: '17:00', minAmount: 50_000 });
      const again = (await api(yoneten).put(`${PR}/rules`).send({ ...rule, weekdays: [2] }).expect(200)).body;
      expect(again).toMatchObject({ id: made.id, weekdays: [2] });
      expect((await api(subeM).get(`${PR}/rules`).expect(200)).body.items).toEqual([]);
      expect((await api(B, B).get(`${PR}/rules`).expect(200)).body.items).toEqual([]);
      await api(subeM).delete(`${PR}/rules/${made.id}`).expect(403);
      await api(B, B).delete(`${PR}/rules/${made.id}`).expect(404);
      expect((await api(yoneten).get(PR).expect(200)).body.canManageRules).toBe(true);
      expect((await api(isteyen).get(PR).expect(200)).body.canManageRules).toBe(false);
    });

    it('teslim günü olmayan gün engellenir; gün yazılmazsa ilk uygun teslim günü konur', async () => {
      const p = await card('Bulgur');
      const day = addDays(today(), 3);
      await setRule({ weekdays: [isoWeekday(day)] });
      const before = await requestsIn();
      const bad = await api(subeM).post(PR).send(body([kg(p, 1)], { neededDate: addDays(day, 1) })).expect(409);
      expect(bad.body).toMatchObject({ code: 'REQUEST_RULE_BLOCKED', violations: [{ code: 'DELIVERY_DAY', neededDate: addDays(day, 1), nextDate: day }] });
      // Engelde onay bayrağı işe yaramaz.
      await api(subeM).post(PR).send(body([kg(p, 1)], { neededDate: addDays(day, 1), confirmRules: true })).expect(409);
      expect(await requestsIn()).toBe(before);
      expect((await ask([kg(p, 1)], { neededDate: day })).neededDate).toBe(day);
      expect((await ask([kg(p, 1)])).neededDate).toBe(day);
    });

    it('son saat talep eden şubenin saat dilimindedir', async () => {
      const p = await card('Mercimek');
      // İki şube aynı anda farklı saattedir; kural aynı, yalnız biri geç kalmıştır.
      const far = 'Pacific/Kiritimati';
      const near = 'Pacific/Pago_Pago';
      const setTz = (tz: string) => db.query('UPDATE branches SET timezone = $2 WHERE id = $1', [subeId, tz]);
      try {
        // Kiritimati Pago Pago'dan 25 saat ileridedir: orada bitmiş teslim günü burada henüz başlamamıştır.
        const target = today(near);
        await setRule({ cutoffTime: '23:59' });
        await setTz(far);
        const late = await api(subeM).post(PR).send(body([kg(p, 1)], { neededDate: target })).expect(409);
        expect(late.body.violations).toEqual([expect.objectContaining({ code: 'CUTOFF', neededDate: target })]);
        await setTz(near);
        if (localClock(new Date(), near).minute < 23 * 60 + 58) await ask([kg(p, 1)], { neededDate: target });
      } finally {
        await db.query('UPDATE branches SET timezone = NULL WHERE id = $1', [subeId]);
      }
    });

    it('en düşük tutar: maliyeti görmeyene tutar yazılmaz; maliyeti olmayan ürün engellemez', async () => {
      const p = await card('Nohut', 100, {}, 'kg', 2_000);
      await setRule({ minAmount: 10_000 });
      const boss = await api(subeM).post(PR).send(body([kg(p, 3)])).expect(409);
      expect(boss.body.violations).toEqual([expect.objectContaining({ code: 'MIN_AMOUNT', minAmount: 10_000, amount: 6_000 })]);
      const staff = await api(isteyen).post(PR).send(body([kg(p, 3)])).expect(409);
      expect(staff.body.violations).toEqual([expect.objectContaining({ code: 'MIN_AMOUNT', amount: null })]);
      expect(staff.body.message).not.toContain('60,00');
      await ask([kg(p, 5)]);
      const free = await card('Numune', 0);
      const r = await ask([kg(p, 1), kg(free, 1)]);
      expect(r.ruleWarnings).toEqual([expect.objectContaining({ code: 'MIN_AMOUNT', blocking: false })]);
    });

    it('en düşük tutar tedarik eden işletmenin para birimiyle söylenir', async () => {
      const p = await card('Badem', 100, {}, 'kg', 2_000);
      await setRule({ minAmount: 10_000 });
      await db.query(`UPDATE businesses SET currency = 'EUR' WHERE id = $1`, [A.businessId]);
      try {
        const no = await api(subeM).post(PR).send(body([kg(p, 3)])).expect(409);
        expect(no.body.message).toContain('60,00 EUR');
        expect(no.body.message).not.toContain('TL');
        expect((await api(subeM).post(`${PR}/check`).send(body([kg(p, 3)])).expect(200)).body.currency).toBe('EUR');
        expect((await api(subeM).get(`${PR}/catalog`).query({ supplyWarehouseId: merkezDepo, warehouseId: subeDepo }).expect(200)).body.order.currency).toBe('EUR');
        expect((await api(yoneten).get(`${PR}/rules`).expect(200)).body.items[0].currency).toBe('EUR');
      } finally {
        await db.query(`UPDATE businesses SET currency = 'TRY' WHERE id = $1`, [A.businessId]);
      }
    });

    it('koli katı: birim çevrilerek ölçülür, en yakın uygun miktar önerilir', async () => {
      const p = await card('Makarna', 100, { requestPackQuantity: 2.5 });
      expect((await api(A).get(`/stock/products/${p}`).expect(200)).body.product?.requestPackQuantity ?? (await api(A).get(`/stock/products/${p}`)).body.requestPackQuantity).toBe(2.5);
      await setRule({});
      const bad = await api(subeM).post(PR).send(body([g(p, 6_000)])).expect(409);
      expect(bad.body.violations).toEqual([expect.objectContaining({ code: 'PACK', productId: p, quantity: 6_000, suggestedQuantity: 7_500, packQuantity: 2.5 })]);
      await ask([g(p, 7_500)]);
      const own = await ask([kg(p, 5)]);
      await api(subeM).put(`${PR}/${own.id}`).send({ lines: [kg(p, 6)] }).expect(409);
      await api(A).patch(`/stock/products/${p}`).send({ requestPackQuantity: null }).expect(200);
      await api(subeM).put(`${PR}/${own.id}`).send({ lines: [kg(p, 6)] }).expect(200);
    });

    it('uyar kipi: eski ekran kaydeder, yeni ekran önce sorar; uyarı talepte durur', async () => {
      const p = await card('Fasulye', 100, { requestPackQuantity: 10 });
      await setRule({ mode: 'WARN' });
      const before = await requestsIn();
      const q = await api(subeM).post(PR).send(body([kg(p, 4)], { confirmRules: false })).expect(409);
      expect(q.body).toMatchObject({ code: 'REQUEST_RULES', violations: [{ code: 'PACK' }] });
      expect(await requestsIn()).toBe(before);
      const yes = await ask([kg(p, 4)], { confirmRules: true });
      expect(yes.ruleWarnings).toEqual([expect.objectContaining({ code: 'PACK', message: expect.stringContaining('Fasulye') })]);
      const old = await ask([kg(p, 4)]);
      expect((await api(merkezM).get(`${PR}/${old.id}`).expect(200)).body.ruleWarnings).toHaveLength(1);
      // Düzeltilen talepte uyarı kalkar.
      expect((await api(subeM).put(`${PR}/${old.id}`).send({ lines: [kg(p, 10)] }).expect(200)).body.ruleWarnings).toEqual([]);
      // Birleşen talep yeni toplamıyla ölçülür: 4 + 6 = 10.
      const six = await ask([kg(p, 6)]);
      expect((await api(subeM).post(`${PR}/merge`).send({ ids: [yes.id, six.id] }).expect(200)).body.ruleWarnings).toEqual([]);
    });

    it('şubeye özel kural genel kuralın yerine geçer', async () => {
      const p = await card('Kuskus', 100, { requestPackQuantity: 10 });
      await setRule({});
      await setRule({ branchId: subeId, mode: 'WARN' });
      await ask([kg(p, 3)]);
    });

    it('ön denetim ve katalog: takvim, son saat ve koli kayıt açmadan gelir; şubesi olmayan sorgulayamaz', async () => {
      const p = await card('İrmik', 100, { requestPackQuantity: 5 });
      const first = addDays(today(), 2);
      await setRule({ mode: 'WARN', weekdays: [isoWeekday(first)], cutoffTime: '17:00', leadDays: 1, minAmount: 10_000 });
      const before = await requestsIn();
      const c = (await api(subeM).post(`${PR}/check`).send(body([kg(p, 3)])).expect(200)).body;
      expect(c).toMatchObject({ mode: 'WARN', ok: false, amount: 3_000, minAmount: 10_000, unpricedCount: 0 });
      expect(c.violations.map((v: any) => v.code)).toEqual(['MIN_AMOUNT', 'PACK']);
      expect(isoWeekday(c.neededDate)).toBe(isoWeekday(first));
      expect(await requestsIn()).toBe(before);
      expect((await api(isteyen).post(`${PR}/check`).send(body([kg(p, 3)])).expect(200)).body.amount).toBeNull();
      const k = (await api(subeM).get(`${PR}/catalog`).query({ supplyWarehouseId: merkezDepo, warehouseId: subeDepo }).expect(200)).body;
      expect(k.items.find((i: any) => i.id === p).packQuantity).toBe(5);
      expect(k.order).toMatchObject({ mode: 'WARN', cutoffTime: '17:00', leadDays: 1, minAmount: 10_000, timezone: 'Europe/Istanbul' });
      expect(k.order.days[0].date).toBe(c.neededDate);
      expect(Date.parse(k.order.days[0].cutoffAt)).toBeGreaterThan(Date.now());
      expect((await api(subeM).get(`${PR}/catalog`).query({ supplyWarehouseId: merkezDepo }).expect(200)).body.order).toBeNull();
      await api(merkezM).post(`${PR}/check`).send(body([kg(p, 3)])).expect(403);
      await api(merkezM).get(`${PR}/catalog`).query({ supplyWarehouseId: merkezDepo, warehouseId: subeDepo }).expect(403);
      await api(B, B).post(`${PR}/check`).send(body([kg(p, 3)])).expect(404);
    });

    it('stok birimi değişince koli miktarı da çevrilir', async () => {
      const p = await card('Tarçın', 0, { requestPackQuantity: 2_500 }, 'g');
      const u = (await api(A).patch(`/stock/products/${p}`).send({ unitId: unit.kg }).expect(200)).body;
      expect(u.requestPackQuantity).toBe(2.5);
    });
  });

  describe('arşiv', () => {
    const listed = async (q: object = {}, who: Person = subeM) => (await api(who).get(PR).query(q).expect(200)).body.items.map((i: any) => i.id) as string[];

    it('kapanmış talep arşivlenir: listeden ve dosyadan çıkar, silinmez, geri alınır; açık talep arşivlenmez', async () => {
      const p = await card('Susam');
      const open = await ask([kg(p, 1)]);
      const closed = await ask([kg(p, 1)]);
      await api(subeM).post(`${PR}/archive`).send({ ids: [open.id] }).expect(409);
      await api(subeM).post(`${PR}/${closed.id}/cancel`).send({}).expect(200);
      await api(B, B).post(`${PR}/archive`).send({ ids: [closed.id] }).expect(404);
      // Biri açıksa hiçbiri arşivlenmez.
      await api(subeM).post(`${PR}/archive`).send({ ids: [closed.id, open.id] }).expect(409);
      expect(await listed()).toContain(closed.id);
      await api(subeM).post(`${PR}/archive`).send({ ids: [closed.id] }).expect(200);
      expect(await listed()).not.toContain(closed.id);
      expect(await listed()).toContain(open.id);
      expect(await listed({ archived: true })).toEqual([closed.id]);
      const csv = (await api(subeM).get(`${PR}/export`).query({ format: 'csv' }).expect(200)).text;
      expect(csv).not.toContain(closed.documentNo);
      expect((await api(subeM).get(`${PR}/${closed.id}`).expect(200)).body).toMatchObject({ status: 'CANCELLED', archivedByName: 'Müdür Moda', can: { archive: false, unarchive: true } });
      await api(subeM).post(`${PR}/unarchive`).send({ ids: [closed.id] }).expect(200);
      expect(await listed()).toContain(closed.id);
    });

    it('arşivdeki teslim iptal edilirse ya da ret geri alınırsa talep listeye döner', async () => {
      const p = await card('Çörek otu');
      const r = await ask([kg(p, 2)]);
      await api(merkezM).post(`${PR}/${r.id}/approve`).send({}).expect(200);
      const t = (await api(merkezM).post(`${PR}/ship`).send({ ids: [r.id] }).expect(200)).body.transfers[0].transferId;
      await api(subeM).post(`${PR}/archive`).send({ ids: [r.id] }).expect(409);
      await api(subeM).post(`/stock/transfers/${t}/receive`).expect(200);
      await api(subeM).post(`${PR}/archive`).send({ ids: [r.id] }).expect(200);
      await api(A).post(`/stock/transfers/${t}/cancel`).send({ reason: 'Yanlış teslim alındı' }).expect(200);
      expect(await listed()).toContain(r.id);
      const x = await ask([kg(p, 1)]);
      await api(merkezM).post(`${PR}/${x.id}/reject`).send({ reason: 'Bu hafta yok' }).expect(200);
      await api(merkezM).post(`${PR}/archive`).send({ ids: [x.id] }).expect(200);
      await api(merkezM).post(`${PR}/${x.id}/revert`).expect(200);
      expect(await listed()).toContain(x.id);
    });
  });
});
