/**
 * Sevkiyat aşamaları: hazırlanan sevkiyat stoğa dokunmaz, gönderilince düşer;
 * planlanan zamanı geçen gecikir; teslim farkı gönderenin kararıyla kapanır.
 * Yeni alanları bilmeyen ekran bugünkü listesini görür. Veritabanı ortaktır:
 * her şey kendi hesabında ölçülür.
 */
import { randomUUID } from 'node:crypto';

import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';

interface Person {
  token: string;
}

describe('sevkiyat aşamaları', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let merkezM: Person;
  let subeM: Person;
  let subeId: string;
  let merkezDepo: string;
  let subeDepo: string;
  let unit: Record<string, string>;
  let cat: string;

  const TR = '/stock/transfers';
  const PR = '/stock/product-requests';
  const HOUR = 3_600_000;
  const at = (hours: number) => new Date(Date.now() + hours * HOUR).toISOString();
  const api = (p: { token: string }, account = A) => as(app, p.token, account.accountId);
  const level = async (warehouseId: string, productId: string) =>
    Number((await db.query(`SELECT quantity::float8 AS q FROM stock_levels WHERE warehouse_id = $1 AND product_id = $2`, [warehouseId, productId])).rows[0]?.q ?? 0);
  const movements = async (transferId: string) => Number((await db.query(`SELECT count(*) AS n FROM stock_movements WHERE source_type = 'STOCK_TRANSFER' AND source_id = $1`, [transferId])).rows[0].n);
  const notices = async (link: string) => Number((await db.query(`SELECT count(*) AS n FROM notifications WHERE account_id = $1 AND kind = 'STOCK_REQUEST_SHIPPED' AND link LIKE $2`, [A.accountId, `%${link}%`])).rows[0].n);

  async function invite(roleName: string, units: object[], name: string): Promise<Person> {
    const roleId = (await api(A).get('/roles').expect(200)).body.find((r: any) => r.name === roleName).id;
    const inv = await api(A).post('/invitations').send({ email: uniqueEmail('asama'), roleId, units }).expect(201);
    const acc = await request(app.getHttpServer())
      .post('/invitations/accept')
      .send({ token: inv.body.token, fullName: name, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true })
      .expect(200);
    return { token: acc.body.accessToken };
  }
  async function card(name: string, stock = 100, extra: object = {}) {
    const id = (await api(A).post('/stock/products').send({ businessId: A.businessId, categoryId: cat, name, unitId: unit.kg, type: 'RAW', requestable: true, ...extra }).expect(201)).body.id as string;
    if (stock) await api(A).post('/stock/entries').send({ warehouseId: merkezDepo, lines: [{ productId: id, quantity: stock, unitId: unit.kg, unitPrice: 1_000 }] }).expect(201);
    return id;
  }
  const kg = (productId: string, quantity: number, extra: object = {}) => ({ productId, quantity, unitId: unit.kg, ...extra });
  const body = (lines: object[], extra: object = {}) => ({ sourceWarehouseId: merkezDepo, targetWarehouseId: subeDepo, lines, ...extra });
  const send = async (lines: object[], extra: object = {}) => (await api(merkezM).post(TR).send(body(lines, extra)).expect(201)).body;
  const list = async (q: object = {}, who: { token: string } = subeM) => (await api(who).get(TR).query(q).expect(200)).body;
  const ids = (l: any): string[] => l.items.map((i: any) => i.id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Aşama Kafe');
    B = await signup(app, 'Yabancı Kafe');
    await api(A).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api(A).put('/modules/FINANCE').send({ enabled: true }).expect(200);
    await api(B, B).put('/modules/STOCK').send({ enabled: true }).expect(200);
    subeId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Moda' }).expect(201)).body.id;
    merkezM = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Müdür Merkez');
    subeM = await invite('Şube Müdürü', [{ branchId: subeId }], 'Müdür Moda');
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

  describe('hazırlama ve gönderme', () => {
    it('hazırlanan sevkiyat stoktan düşmez; gönderilince düşer, ikinci gönderme reddedilir', async () => {
      const p = await card('Un');
      const t = await send([kg(p, 10)], { prepare: true, plannedAt: at(5), vehicle: ' 34 ABC 12 ', route: 'Anadolu yakası' });
      expect(t).toMatchObject({ status: 'PREPARING', statusLabel: 'Hazırlanıyor', vehicle: '34 ABC 12', route: 'Anadolu yakası', late: false, sentAt: null, sentByName: null, preparedByName: 'Müdür Merkez', sourceDecides: true, totalAmount: 10_000 });
      expect(t.can).toMatchObject({ dispatch: true, edit: true, plan: true, receive: false, invoice: false, cancel: true });
      expect(await level(merkezDepo, p)).toBe(100);
      expect(await movements(t.id)).toBe(0);

      const sent = (await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({}).expect(200)).body;
      expect(sent).toMatchObject({ status: 'IN_TRANSIT', documentNo: t.documentNo, sentByName: 'Müdür Merkez', totalAmount: 10_000 });
      expect(sent.sentAt).toBeTruthy();
      expect(sent.lines[0].id).toBe(t.lines[0].id);
      expect(await level(merkezDepo, p)).toBe(90);
      const again = await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({}).expect(409);
      expect(again.body.code).toBe('TRANSFER_NOT_PREPARING');
      expect(await level(merkezDepo, p)).toBe(90);
      await api(subeM).post(`${TR}/${t.id}/receive`).send({}).expect(200);
      expect(await level(subeDepo, p)).toBe(10);
    });

    it('aynı anda iki gönderme stoğu bir kez düşürür', async () => {
      const p = await card('Tuz');
      const t = await send([kg(p, 7)], { prepare: true });
      const codes = (await Promise.all([1, 2].map(() => api(merkezM).post(`${TR}/${t.id}/dispatch`).send({})))).map((r) => r.status).sort();
      expect(codes).toEqual([200, 409]);
      expect(await level(merkezDepo, p)).toBe(93);
    });

    it('hazırlanırken satır düzeltilir, stok oynamaz; gönderilmeden teslim alınamaz, faturalanamaz', async () => {
      const p = await card('Şeker');
      const t = await send([kg(p, 10)], { prepare: true });
      const u = (await api(merkezM).put(`${TR}/${t.id}`).send({ lines: [kg(p, 4, { id: t.lines[0].id, unitPrice: 1_500 })], route: 'Kıyı' }).expect(200)).body;
      expect(u).toMatchObject({ status: 'PREPARING', totalAmount: 6_000, route: 'Kıyı' });
      expect(await movements(t.id)).toBe(0);
      await api(subeM).post(`${TR}/${t.id}/receive`).send({}).expect(409);
      await api(merkezM).post(`${TR}/${t.id}/invoice`).send({}).expect(409);
      await api(merkezM).post(TR).send(body([kg(p, 1)], { prepare: true, invoiced: true })).expect(400);
      await api(merkezM).post(TR).send(body([kg(p, 1)], { prepare: true, receiveNow: true })).expect(400);
      const sent = (await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({ invoiced: true }).expect(200)).body;
      expect(sent).toMatchObject({ invoiced: true, totalAmount: 6_000 });
      expect(sent.invoices.length).toBeGreaterThan(0);
      expect(await level(merkezDepo, p)).toBe(96);
    });

    it('stok hazırlanırken değil gönderilirken aranır; yetmezse sevkiyat hazırlanıyor kalır', async () => {
      const p = await card('Pirinç', 3);
      const t = await send([kg(p, 5)], { prepare: true });
      await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({}).expect(409);
      expect((await api(merkezM).get(`${TR}/${t.id}`).expect(200)).body.status).toBe('PREPARING');
      expect(await level(merkezDepo, p)).toBe(3);
      await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({ force: true }).expect(200);
      expect(await level(merkezDepo, p)).toBe(-2);
    });

    it('hazırlanan sevkiyat iptal edilince stok yine oynamaz', async () => {
      const p = await card('Mısır');
      const t = await send([kg(p, 5)], { prepare: true });
      expect((await api(merkezM).post(`${TR}/${t.id}/cancel`).send({ reason: 'Vazgeçildi' }).expect(200)).body).toMatchObject({ status: 'CANCELLED', sentByName: null });
      expect(await movements(t.id)).toBe(0);
      expect(await level(merkezDepo, p)).toBe(100);
    });

    it('yanıtı kaybolan hazırlama aynı kimlikle tek kayıt açar; içeriği değişirse reddedilir', async () => {
      const p = await card('Nohut');
      const clientRequestId = randomUUID();
      const extra = { prepare: true, vehicle: 'Kamyonet', clientRequestId };
      const a = await send([kg(p, 1)], extra);
      const b = await send([kg(p, 1)], extra);
      expect(b).toMatchObject({ id: a.id, duplicate: true });
      await api(merkezM).post(TR).send(body([kg(p, 1)], { ...extra, prepare: false })).expect(409);
    });

    it('yetki: alan şube ve başka hesap gönderemez, plan yazamaz', async () => {
      const p = await card('Bulgur');
      const t = await send([kg(p, 5)], { prepare: true });
      for (const [who, account, code] of [[subeM, A, 403], [B, B, 404]] as const) {
        await api(who, account).post(`${TR}/${t.id}/dispatch`).send({}).expect(code);
        await api(who, account).patch(`${TR}/${t.id}/plan`).send({ vehicle: 'x' }).expect(code);
      }
      expect(await level(merkezDepo, p)).toBe(100);
      const seen = (await api(subeM).get(`${TR}/${t.id}`).expect(200)).body;
      expect(seen.can).toMatchObject({ dispatch: false, plan: false, edit: false, receive: false });
    });
  });

  describe('plan ve gecikme', () => {
    it('planlanan zamanı geçen sevkiyat gecikir; teslim alınınca geç teslim yazar', async () => {
      const p = await card('Mercimek');
      const t = await send([kg(p, 2)], { plannedAt: at(-2) });
      expect(t).toMatchObject({ status: 'IN_TRANSIT', late: true, deliveredLate: false });
      const onTime = await send([kg(p, 1)], { plannedAt: at(2) });
      const late = await list({ late: true });
      expect(ids(late)).toContain(t.id);
      expect(ids(late)).not.toContain(onTime.id);
      expect(late.total.late).toBe(late.items.length);
      const planned = (await api(merkezM).patch(`${TR}/${t.id}/plan`).send({ plannedAt: at(3), vehicle: '34 X 1' }).expect(200)).body;
      expect(planned).toMatchObject({ late: false, vehicle: '34 X 1' });
      await api(merkezM).patch(`${TR}/${t.id}/plan`).send({ plannedAt: at(-1) }).expect(200);
      expect((await api(subeM).post(`${TR}/${t.id}/receive`).send({}).expect(200)).body).toMatchObject({ late: false, deliveredLate: true, vehicle: '34 X 1' });
      await api(merkezM).patch(`${TR}/${t.id}/plan`).send({ vehicle: null }).expect(409);
    });

    it('saat dilimi olmayan, olmayan ve çok uzak zaman reddedilir', async () => {
      const p = await card('Fasulye');
      for (const plannedAt of ['2027-03-04T09:00', '2027-13-44T09:00:00Z', at(24 * 400), 5]) await api(merkezM).post(TR).send(body([kg(p, 1)], { plannedAt })).expect(400);
    });

    it('hazırlananları istemeyen (eski) liste onları göstermez; toplam tutara girmezler', async () => {
      const p = await card('Çay');
      const t = await send([kg(p, 5)], { prepare: true });
      const old = await list();
      expect(ids(old)).not.toContain(t.id);
      const all = await list({ includePreparing: true });
      expect(ids(all)).toContain(t.id);
      expect(all.total.preparing).toBeGreaterThan(0);
      expect(all.total.amount).toBe(old.total.amount);
      expect(all.acceptsPreparing).toBe(true);
      expect(ids(await list({ status: 'PREPARING' }))).toContain(t.id);
      const file = await api(merkezM).get(`${TR}/export`).query({ includePreparing: true }).expect(200);
      expect(file.text).toContain('Hazırlanıyor');
    });
  });

  describe('gönderenin fark kararı', () => {
    const sentAndShort = async (name: string, receipt: object = {}, extra: object = {}) => {
      const p = await card(name);
      const t = await send([kg(p, 10)], { sourceDecides: true, ...extra });
      const r = (await api(subeM).post(`${TR}/${t.id}/receive`).send({ lines: [{ lineId: t.lines[0].id, receivedQuantity: 7, damagedQuantity: 1 }], ...receipt }).expect(200)).body;
      return { p, t, r };
    };

    it('eksik gönderenin kararına kadar iki depoda da görünmez; kaynağa dönünce girer', async () => {
      const { p, t, r } = await sentAndShort('Süt tozu');
      expect(r).toMatchObject({ status: 'RECEIVED', hasDifference: true, differenceDecision: 'PENDING', shortageAction: null, shortageProposal: null });
      expect(r.can.decideDifference).toBe(false);
      expect(await level(subeDepo, p)).toBe(6);
      expect(await level(merkezDepo, p)).toBe(90);
      expect(ids(await list({ decision: 'PENDING' }, merkezM))).toContain(t.id);
      const report = (await api(merkezM).get('/stock/transfer-differences').query({ decision: 'PENDING' }).expect(200)).body;
      expect(report.items.find((i: any) => i.transferId === t.id)).toMatchObject({ decision: 'PENDING', difference: -3 });
      expect(report.total.pendingDecisions).toBeGreaterThan(0);

      await api(subeM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'WRITE_OFF' }).expect(403);
      await api(B, B).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'WRITE_OFF' }).expect(404);
      await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({}).expect(400);
      const d = (await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'RETURN_TO_SOURCE', note: 'Araçta bulundu' }).expect(200)).body;
      expect(d).toMatchObject({ differenceDecision: 'DECIDED', shortageAction: 'RETURN_TO_SOURCE', differenceDecidedByName: 'Müdür Merkez', differenceDecisionNote: 'Araçta bulundu' });
      expect(await level(merkezDepo, p)).toBe(93);
      const again = await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'RETURN_TO_SOURCE' }).expect(409);
      expect(again.body.code).toBe('DIFFERENCE_NOT_PENDING');
      expect(await level(merkezDepo, p)).toBe(93);
      expect(ids(await list({ decision: 'PENDING' }, merkezM))).not.toContain(t.id);

      await api(A).post(`${TR}/${t.id}/cancel`).send({ reason: 'Yanlış sevkiyat' }).expect(200);
      expect(await level(merkezDepo, p)).toBe(100);
      expect(await level(subeDepo, p)).toBe(0);
    });

    it('eski ekranın seçtiği akıbet öneri olarak saklanır, fark kapanmaz; kayıp kararı kayba girer', async () => {
      const { p, t, r } = await sentAndShort('Kakao', { shortageAction: 'RETURN_TO_SOURCE' });
      expect(r).toMatchObject({ differenceDecision: 'PENDING', shortageAction: null, shortageProposal: 'RETURN_TO_SOURCE', shortageProposalLabel: 'Kaynağa geri alındı' });
      expect(await level(merkezDepo, p)).toBe(90);
      expect(r.lines[0].lossAmount).toBe(1_000);
      const d = (await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'WRITE_OFF' }).expect(200)).body;
      expect(d.lines[0].lossAmount).toBe(4_000);
      expect(await level(merkezDepo, p)).toBe(90);
    });

    it('sonraki sevkiyata bırakma kararı tek taslak açar', async () => {
      const { p, t } = await sentAndShort('Vanilya');
      const d = (await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'NEXT_SHIPMENT' }).expect(200)).body;
      expect(d).toMatchObject({ shortageAction: 'RETURN_TO_SOURCE', nextShipment: { status: 'APPROVED' } });
      expect(await level(merkezDepo, p)).toBe(93);
      expect((await api(merkezM).get(`${PR}/${d.nextShipment.id}`).expect(200)).body.lines[0]).toMatchObject({ productId: p, quantity: 3 });
    });

    it('teslim alan da kararı gönderene bırakabilir; yalnız hasarda akıbet istenmez', async () => {
      const p = await card('Tarçın');
      const t = await send([kg(p, 10)]);
      expect(t.sourceDecides).toBe(false);
      const r = (await api(subeM).post(`${TR}/${t.id}/receive`).send({ lines: [{ lineId: t.lines[0].id, receivedQuantity: 10, damagedQuantity: 2 }], shortageAction: 'SOURCE_DECIDES' }).expect(200)).body;
      expect(r).toMatchObject({ sourceDecides: true, differenceDecision: 'PENDING' });
      const d = (await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ note: 'Kabul' }).expect(200)).body;
      expect(d).toMatchObject({ differenceDecision: 'DECIDED', shortageAction: null });
      expect(await level(merkezDepo, p)).toBe(90);
    });

    it('farksız teslimde karar beklenmez; alan gönderilmeyen transfer bugünkü gibi kapanır', async () => {
      const p = await card('Karanfil');
      const t = await send([kg(p, 1)], { sourceDecides: true });
      expect((await api(subeM).post(`${TR}/${t.id}/receive`).send({}).expect(200)).body.differenceDecision).toBeNull();
      const u = await send([kg(p, 4)]);
      const lines = [{ lineId: u.lines[0].id, receivedQuantity: 3 }];
      await api(subeM).post(`${TR}/${u.id}/receive`).send({ lines }).expect(400);
      expect((await api(subeM).post(`${TR}/${u.id}/receive`).send({ lines, shortageAction: 'RETURN_TO_SOURCE' }).expect(200)).body).toMatchObject({ differenceDecision: null, shortageAction: 'RETURN_TO_SOURCE' });
    });

    it('karar beklerken fark faturası açılmaz', async () => {
      const { t } = await sentAndShort('Sumak', {}, { invoiced: true });
      expect((await api(subeM).post(`${TR}/${t.id}/difference-invoice`).send({}).expect(409)).body.code).toBe('DIFFERENCE_PENDING');
      await api(merkezM).post(`${TR}/${t.id}/difference-decision`).send({ shortageAction: 'WRITE_OFF' }).expect(200);
      await api(subeM).post(`${TR}/${t.id}/difference-invoice`).send({}).expect(201);
    });
  });

  describe('üründe parti seçimi ve talep', () => {
    it('hazırlarken seçilen parti gönderilirken düşer', async () => {
      const p = await card('Peynir', 0, { trackLots: true });
      await api(A)
        .post('/stock/entries')
        .send({ warehouseId: merkezDepo, lines: ['P-1', 'P-2'].map((lotNo, i) => ({ productId: p, quantity: 5, unitId: unit.kg, unitPrice: 1_000, lotNo, expiryDate: at(24 * (30 + i * 30)).slice(0, 10) })) })
        .expect(201);
      const lots = (await api(merkezM).get(`${TR}/lot-options`).query({ warehouseId: merkezDepo, productId: p }).expect(200)).body.items;
      const chosen = lots.find((l: any) => l.lotNo === 'P-2');
      const t = await send([kg(p, 3, { lotId: chosen.lotId })], { prepare: true });
      expect(t.lines[0].lotNo).toBe('P-2');
      await api(merkezM).post(`${TR}/${t.id}/dispatch`).send({}).expect(200);
      const after = (await api(merkezM).get(`${TR}/lot-options`).query({ warehouseId: merkezDepo, productId: p }).expect(200)).body.items;
      expect(after.map((l: any) => [l.lotNo, l.remaining])).toEqual([['P-1', 5], ['P-2', 2]]);
    });

    it('talepten hazırlanan sevkiyat ayrılmış sayılır; talep edene gönderilince bildirilir; iptalde talep geri açılır', async () => {
      const p = await card('Zeytin');
      const ask = async (quantity: number) => {
        const r = (await api(subeM).post(PR).send({ warehouseId: subeDepo, supplyWarehouseId: merkezDepo, lines: [kg(p, quantity)] }).expect(201)).body;
        await api(merkezM).post(`${PR}/${r.id}/approve`).send({}).expect(200);
        return r.id as string;
      };
      const first = await ask(10);
      const second = await ask(5);
      const out = (await api(merkezM).post(`${PR}/ship`).send({ ids: [first], prepare: true, plannedAt: at(4), vehicle: 'Kamyonet' }).expect(200)).body;
      const transferId = out.transfers[0].transferId;
      expect(await level(merkezDepo, p)).toBe(100);
      expect(await notices(first)).toBe(0);
      expect((await api(subeM).get(`${PR}/${first}`).expect(200)).body).toMatchObject({ status: 'SHIPPED', statusLabel: 'Sevkiyat hazırlanıyor', preparing: true, transfer: { status: 'PREPARING' } });
      expect((await api(merkezM).get(`${PR}/${second}`).expect(200)).body.lines[0]).toMatchObject({ available: 100, reserved: 10, stockAfterReserved: 85 });

      expect((await api(merkezM).post(`${TR}/${transferId}/dispatch`).send({}).expect(200)).body).toMatchObject({ status: 'IN_TRANSIT', vehicle: 'Kamyonet', requests: [{ id: first }] });
      expect(await level(merkezDepo, p)).toBe(90);
      expect(await notices(first)).toBeGreaterThan(0);
      expect((await api(subeM).get(`${PR}/${first}`).expect(200)).body).toMatchObject({ statusLabel: 'Sevk edildi', preparing: false });

      const other = (await api(merkezM).post(`${PR}/ship`).send({ ids: [second], prepare: true }).expect(200)).body.transfers[0].transferId;
      await api(merkezM).post(`${TR}/${other}/cancel`).send({ reason: 'Araç yok' }).expect(200);
      expect((await api(merkezM).get(`${PR}/${second}`).expect(200)).body).toMatchObject({ status: 'APPROVED', preparing: false });
      expect(await level(merkezDepo, p)).toBe(90);
    });
  });
});
