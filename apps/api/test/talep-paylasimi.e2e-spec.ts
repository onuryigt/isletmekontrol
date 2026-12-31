/** Depodaki mal bütün şube taleplerine yetmiyorsa kime ne kadar gitmeli (docs/sozlesme/talep-paylasimi.md). */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import request from 'supertest';

import { as, createTestApp, signup, SignedUp, testEnv, uniqueEmail } from './helpers';
import { istDay } from './pos5-kit';

type Row = Record<string, any>;

describe('taleplerin paylaşımı', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let kg: string, g: string, piece: string, category: string, depot: string;
  let moda: string, kadikoy: string, modaDepo: string, kadikoyDepo: string;
  let depocu: { token: string };
  let modaci: { token: string };
  const PR = '/stock/product-requests';
  const api = (p: { token: string } = A) => as(app, p.token, A.accountId);
  const make = async (path: string, body: object) => (await api().post(path).send(body).expect(201)).body.id as string;
  const card = (name: string, unitId = kg, extra: object = {}) => make('/stock/products', { businessId: A.businessId, categoryId: category, name, unitId, requestable: true, ...extra });
  const buy = (warehouseId: string, productId: string, quantity: number, daysAgo = 0, unitId = kg, extra: object = {}) =>
    api().post('/stock/entries').send({ warehouseId, entryDate: istDay(daysAgo), confirmPriceDeviation: true, lines: [{ productId, quantity, unitId, unitPrice: 1000, ...extra }] }).expect(201);
  /** Dört haftalık satış: yalnız hareket satırı, bakiyeye dokunmaz. */
  const sold = (warehouseId: string, productId: string, perDay: number) =>
    db.query(
      `INSERT INTO stock_movements (id, account_id, business_id, branch_id, warehouse_id, product_id, type, quantity, balance_after, entered_quantity, entered_unit_id, business_date, source_type, created_by_name)
       SELECT gen_random_uuid(), account_id, business_id, branch_id, id, $2, 'SALE', $3, 0, $3, $4, $5::date, 'SALE', 'Deneme' FROM stock_warehouses WHERE id = $1`,
      [warehouseId, productId, -28 * perDay, kg, istDay(3)],
    );
  const ask = async (warehouseId: string, productId: string, quantity: number, unitId = kg): Promise<Row> => (await api().post(PR).send({ warehouseId, supplyWarehouseId: depot, lines: [{ productId, quantity, unitId }] }).expect(201)).body;
  const share = async (q: object, p?: { token: string }): Promise<Row[]> => (await api(p).get(`${PR}/share`).query(q).expect(200)).body.items;
  const of = (productId: string) => ({ supplyWarehouseId: depot, productId });
  const branch = (item: Row, id: string) => item.branches.find((b: Row) => b.branchId === id);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Paylaşım Kafe');
    B = await signup(app, 'Yabancı Kafe');
    await as(app, B.token, B.accountId).put('/modules/STOCK').send({ enabled: true }).expect(200);
    await api().put('/modules/STOCK').send({ enabled: true }).expect(200);
    moda = await make('/branches', { businessId: A.businessId, name: 'Moda' });
    kadikoy = await make('/branches', { businessId: A.businessId, name: 'Kadıköy' });
    const units = (await api().get('/stock/units').expect(200)).body.items as Row[];
    [kg, g, piece] = ['kg', 'g', 'adet'].map((a) => units.find((u) => u.abbreviation === a)!.id);
    const whs = (await api().get('/stock/warehouses').expect(200)).body.items as Row[];
    [depot, modaDepo, kadikoyDepo] = [A.branchId, moda, kadikoy].map((b) => whs.find((w) => w.branchId === b && w.isSales)!.id);
    category = await make('/stock/categories', { businessId: A.businessId, name: 'Kuru gıda' });
    const mudur = (await api().get('/roles').expect(200)).body.find((r: Row) => r.name === 'Şube Müdürü').id;
    const invite = async (branchId: string, fullName: string) => {
      const inv = await api().post('/invitations').send({ email: uniqueEmail('pay'), roleId: mudur, units: [{ branchId }] }).expect(201);
      return { token: (await request(app.getHttpServer()).post('/invitations/accept').send({ token: inv.body.token, fullName, password: 'parola-12345', acceptTerms: true, acceptPrivacyNotice: true }).expect(200)).body.accessToken as string };
    };
    depocu = await invite(A.branchId, 'Müdür Merkez');
    modaci = await invite(moda, 'Müdür Moda');
  });
  afterAll(async () => {
    await db.end();
    await app.close();
  });

  it('şubelerin stoğu aynı gün bitecek biçimde böler; yetiyorsa öneri yoktur', async () => {
    const un = await card('Un');
    await buy(modaDepo, un, 2, 40);
    await buy(kadikoyDepo, un, 6, 40);
    await sold(modaDepo, un, 2);
    await sold(kadikoyDepo, un, 3);
    await buy(depot, un, 12);
    const m = await ask(modaDepo, un, 10);
    expect(await share(of(un))).toEqual([]);
    const k = await ask(kadikoyDepo, un, 20_000, g);
    const [item] = await share(of(un));
    // 12 + 2 + 6 = 20 kg, günde 5 kg: ikisine de 4 gün.
    expect(item).toMatchObject({ productName: 'Un', unit: 'kg', free: 12, reserved: 0, asked: 30, keep: null });
    expect(item.branches).toEqual([
      { branchId: moda, branchName: 'Moda', quantity: 6, perDay: 2, daysNow: 1, daysAfter: 4, asked: 10, carried: 0, packQuantity: null, hidden: false, requests: [{ id: m.id, documentNo: m.documentNo, asked: 10, lines: [{ lineId: m.lines[0].id, quantity: 6 }] }] },
      { branchId: kadikoy, branchName: 'Kadıköy', quantity: 6, perDay: 3, daysNow: 2, daysAfter: 4, asked: 20, carried: 0, packQuantity: null, hidden: false, requests: [{ id: k.id, documentNo: k.documentNo, asked: 20, lines: [{ lineId: k.lines[0].id, quantity: 6000 }] }] },
    ]);
    // Talepten sorulunca aynı yanıt; onaylanınca payı ayrılır, kalan ötekinindir.
    expect(await share({ requestId: m.id })).toEqual([item]);
    expect((await api().get(`${PR}/${m.id}`).expect(200)).body.canShare).toBe(true);
    await api().post(`${PR}/${m.id}/approve`).send({ lines: [{ lineId: m.lines[0].id, approvedQuantity: 6 }] }).expect(200);
    expect(await share({ requestId: m.id })).toEqual([]);
    expect(await share({ requestId: k.id })).toEqual([expect.objectContaining({ free: 6, reserved: 6, asked: 20, branches: [expect.objectContaining({ branchId: kadikoy, quantity: 6, daysAfter: 4 })] })]);
  });

  it('yoldaki sevkiyat şubenin elinde sayılır; hazırlanan ve karantinadaki mal dağıtılmaz', async () => {
    const seker = await card('Şeker', kg, { trackLots: true });
    await buy(modaDepo, seker, 1, 40);
    await buy(kadikoyDepo, seker, 1, 40);
    await sold(modaDepo, seker, 1);
    await sold(kadikoyDepo, seker, 1);
    await buy(depot, seker, 14, 0, kg, { lotNo: 'S-1' });
    await buy(depot, seker, 5, 0, kg, { lotNo: 'S-2' });
    await db.query("UPDATE stock_lots SET quarantined_at = now() WHERE product_id = $1 AND lot_no = 'S-2'", [seker]);
    await api().post('/stock/transfers').send({ sourceWarehouseId: depot, targetWarehouseId: modaDepo, prepare: true, lines: [{ productId: seker, quantity: 4, unitId: kg }] }).expect(201);
    await ask(modaDepo, seker, 10);
    await ask(kadikoyDepo, seker, 10);
    const [item] = await share(of(seker));
    // Dağıtılacak 10; Moda'nın eli 1 + 4, Kadıköy'ün 1. Toplam 16: 8'er gün.
    expect(item).toMatchObject({ free: 10, reserved: 4 });
    expect(branch(item, moda)).toMatchObject({ quantity: 3, daysNow: 5, daysAfter: 8 });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 7, daysNow: 1, daysAfter: 8 });
  });

  it('tedarik eden şube de satıyorsa kendine en çok bir haftalık ayırır', async () => {
    const pirinc = await card('Pirinç');
    await buy(depot, pirinc, 12, 40);
    await buy(modaDepo, pirinc, 1, 40);
    await sold(depot, pirinc, 1);
    await sold(modaDepo, pirinc, 1);
    await ask(modaDepo, pirinc, 20);
    const [item] = await share(of(pirinc));
    // 13 kg, günde 2 kg: ikisi de 6,5 güne yeter.
    expect(item.keep).toMatchObject({ branchId: A.branchId, quantity: 6.5, daysAfter: 6.5 });
    expect(item.branches).toEqual([expect.objectContaining({ quantity: 5.5, daysAfter: 6.5 })]);
    // Başka şubeye gönderdiği kendi kullanımı sayılmaz: hızı günde 1 kg kalır.
    await buy(depot, pirinc, 28);
    await api().post('/stock/transfers').send({ sourceWarehouseId: depot, targetWarehouseId: kadikoyDepo, transferDate: istDay(0), lines: [{ productId: pirinc, quantity: 28, unitId: kg }] }).expect(201);
    expect((await share(of(pirinc)))[0].keep).toMatchObject({ quantity: 6.5, perDay: 1 });
  });

  it('hızı bilinmeyen şube isteğinin payını alır; şubenin iki talebi eskiden yeniye dolar', async () => {
    const kutu = await card('Kutu', piece);
    await buy(depot, kutu, 9, 0, piece);
    const m1 = await ask(modaDepo, kutu, 4, piece);
    const m2 = await ask(modaDepo, kutu, 8, piece);
    await ask(kadikoyDepo, kutu, 6, piece);
    const [item] = await share(of(kutu));
    expect(branch(item, moda)).toMatchObject({ quantity: 6, perDay: null, daysNow: null, daysAfter: null, hidden: false, requests: [{ id: m1.id, lines: [{ quantity: 4 }] }, { id: m2.id, lines: [{ quantity: 2 }] }] });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 3 });
  });

  const approve = async (r: Row, quantity: number, extra: object = {}) => (await api().post(`${PR}/${r.id}/approve`).send({ lines: [{ lineId: r.lines[0].id, approvedQuantity: quantity }], ...extra }).expect(200)).body;

  it('sonraki sevkiyata bırakılan miktar öteki şubenin payını sıfırlamaz', async () => {
    const nohut = await card('Nohut');
    await buy(depot, nohut, 20);
    const m = await ask(modaDepo, nohut, 20);
    const k = await ask(kadikoyDepo, nohut, 20);
    expect((await share(of(nohut)))[0].branches.map((b: Row) => b.quantity)).toEqual([10, 10]);
    await approve(m, 10, { deferShortage: true });
    const [item] = await share(of(nohut));
    expect(item).toMatchObject({ free: 10, reserved: 10, asked: 30 });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 10, carried: 0 });
    expect(branch(item, moda)).toMatchObject({ quantity: 0, asked: 10, carried: 10, requests: [] });
    // Onay penceresi de bırakılanı ayrılmış saymaz: yalnız onaylanıp sevk bekleyen düşülür.
    expect((await api().get(`${PR}/${k.id}`).expect(200)).body.lines[0]).toMatchObject({ reserved: 10, stockAfterReserved: -10 });
  });

  it('onaylanıp gitmemiş mal şubenin elinde sayılır', async () => {
    const bulgur = await card('Bulgur');
    for (const d of [modaDepo, kadikoyDepo]) {
      await buy(d, bulgur, 1, 40);
      await sold(d, bulgur, 5);
    }
    await buy(depot, bulgur, 20);
    const m1 = await ask(modaDepo, bulgur, 20);
    const m2 = await ask(modaDepo, bulgur, 20);
    await ask(kadikoyDepo, bulgur, 20);
    await approve(m1, 10);
    const [item] = await share(of(bulgur));
    expect(branch(item, moda)).toMatchObject({ quantity: 0, daysNow: 2.2, requests: [{ id: m2.id, lines: [{ quantity: 0 }] }] });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 10, daysAfter: 2.2 });
  });

  it('kendi barının küçük talebi tedarik eden şubenin haftalık payını kaldırmaz', async () => {
    const bar = await make('/stock/warehouses', { branchId: A.branchId, name: 'Bar deposu' });
    const sirke = await card('Sirke');
    await buy(depot, sirke, 12, 40);
    await sold(depot, sirke, 1);
    await ask(bar, sirke, 1);
    await ask(modaDepo, sirke, 30);
    const [item] = await share(of(sirke));
    expect(item.keep.quantity + branch(item, A.branchId).quantity).toBeGreaterThan(1);
    expect(branch(item, A.branchId)).toMatchObject({ asked: 1, quantity: 1 });
    expect(item.keep.quantity + item.branches.reduce((n: number, b: Row) => n + b.quantity, 0)).toBeCloseTo(12);
  });

  it('koli katı korunur', async () => {
    const yag = await card('Yağ', piece, { requestPackQuantity: 6 });
    await buy(depot, yag, 20, 0, piece);
    await ask(modaDepo, yag, 18, piece);
    await ask(kadikoyDepo, yag, 18, piece);
    const [item] = await share(of(yag));
    expect(item.packQuantity).toBe(6);
    expect(item.branches.map((b: Row) => b.quantity).sort((a: number, b: number) => a - b)).toEqual([6, 12]);
  });

  it('koliyle isteyen koli, adetle isteyen artan adedi alır; bir koliden az malda öneri eldekini aşmaz', async () => {
    const box = await make('/stock/units', { name: 'Koli 24', abbreviation: 'koli24', family: 'PIECE', ratio: 24 });
    const bardak = await card('Bardak', piece);
    await buy(depot, bardak, 40, 0, piece);
    const m = await ask(modaDepo, bardak, 1, box);
    await ask(kadikoyDepo, bardak, 30, piece);
    const [item] = await share(of(bardak));
    expect(item.packQuantity).toBeNull();
    expect(branch(item, moda)).toMatchObject({ quantity: 24, packQuantity: 24, requests: [{ id: m.id, lines: [{ quantity: 1 }] }] });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 16, packQuantity: null });

    const tabak = await card('Tabak', piece);
    await buy(depot, tabak, 10, 0, piece);
    await ask(modaDepo, tabak, 1, box);
    const few = branch((await share(of(tabak)))[0], moda);
    expect(few).toMatchObject({ quantity: 10, packQuantity: null });
    expect(few.requests[0].lines[0].quantity * 24).toBeLessThanOrEqual(10);
    expect(few.requests[0].lines[0].quantity * 24).toBeGreaterThan(9.99);
  });

  it('hem koli hem adet isteyen şubeye kesirli koli önerilmez', async () => {
    const box = await make('/stock/units', { name: 'Kasa 24', abbreviation: 'kasa24', family: 'PIECE', ratio: 24 });
    const soda = await card('Soda', piece);
    await buy(depot, soda, 34, 0, piece);
    const loose = await ask(modaDepo, soda, 10, piece);
    const cased = await ask(modaDepo, soda, 1, box);
    await ask(kadikoyDepo, soda, 34, piece);
    const given = (item: Row) => Object.fromEntries(branch(item, moda).requests.map((r: Row) => [r.id, r.lines[0].quantity]));
    const [item] = await share(of(soda));
    // Hakkı 17 adet: bir kasaya yetmez, 10 adet yazılır; sığmayan 7 adet öteki şubeye gider.
    expect(branch(item, moda)).toMatchObject({ quantity: 10, asked: 34, packQuantity: null });
    expect(given(item)).toEqual({ [loose.id]: 10, [cased.id]: 0 });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 24, asked: 34 });
    await buy(depot, soda, 20, 0, piece);
    // Hakkı 27: önce kasa, sonra adet.
    expect(given((await share(of(soda)))[0])).toEqual({ [loose.id]: 3, [cased.id]: 1 });
  });

  it('artan adet, yalnız bırakılmış kolisi olan şubeye koliyi bölerek verilmez', async () => {
    const box = await make('/stock/units', { name: 'Sandık 24', abbreviation: 'sandik24', family: 'PIECE', ratio: 24 });
    const ayran = await card('Ayran', piece);
    await sold(depot, ayran, 5);
    await buy(depot, ayran, 64, 40, piece);
    const m = await ask(modaDepo, ayran, 2, box);
    await approve(m, 1, { deferShortage: true });
    await ask(kadikoyDepo, ayran, 5, piece);
    await ask(kadikoyDepo, ayran, 1, box);
    const [item] = await share(of(ayran));
    expect(item).toMatchObject({ free: 40, reserved: 24 });
    expect(branch(item, moda)).toMatchObject({ quantity: 0, carried: 24 });
    expect(branch(item, kadikoy)).toMatchObject({ quantity: 5 });
    expect(item.keep.daysAfter).toBeCloseTo(item.keep.quantity / 5, 1);
  });

  it('yalnız tedarik eden görür; göremediği şubenin stoğu ve hızı yazılmaz, hesaba katılmaz', async () => {
    const tuz = await card('Tuz');
    await buy(modaDepo, tuz, 50, 40);
    await sold(modaDepo, tuz, 1);
    await buy(depot, tuz, 10);
    const m = await ask(modaDepo, tuz, 10);
    await ask(kadikoyDepo, tuz, 10);
    expect(branch((await share(of(tuz)))[0], moda)).toMatchObject({ hidden: false, perDay: 1, daysNow: 50 });
    const [item] = await share({ requestId: m.id }, depocu);
    for (const b of item.branches) expect(b).toMatchObject({ hidden: true, quantity: 5, perDay: null, daysNow: null, daysAfter: null });
    await api(modaci).get(`${PR}/share`).query({ requestId: m.id }).expect(403);
    await api(modaci).get(`${PR}/share`).query(of(tuz)).expect(403);
    expect((await api(modaci).get(`${PR}/${m.id}`).expect(200)).body.canShare).toBe(false);
    await as(app, B.token, B.accountId).get(`${PR}/share`).query({ requestId: m.id }).expect(404);
    await api().get(`${PR}/share`).query({ supplyWarehouseId: depot }).expect(400);
    await api().get(`${PR}/share`).expect(400);
  });
});
