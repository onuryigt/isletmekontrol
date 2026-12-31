/** Sevkiyatta tekrar eden eksik ve hasar: yol, sıklık, kayıp, sorunun yeri ve kapsam. */
import { merkezKit, type Kisi, type MerkezKit } from './merkez-kit';

describe('sevkiyatta tekrar eden eksik ve hasar', () => {
  let k: MerkezKit;
  let kg: string;
  let merkezDepo: string;
  const depo: Record<string, string> = {};
  let moda: string;
  let un: string;
  let sut: string;
  let kadikoyMudur: Kisi;
  let personel: Kisi;
  const URL = '/stock/transfer-differences/repeats';
  const owner = () => k.api(k.A);
  const items = async (p: { token: string }, q: object = {}) => (await k.api(p).get(URL).query(q).expect(200)).body.items as any[];

  /** Merkezden 10 kg gönderilir; sayılan ve hasarlı miktarla teslim alınır. */
  const ship = async (branch: string, productId: string, received = 10, damagedQuantity = 0, shortageAction = 'WRITE_OFF') => {
    const t = (await owner().post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: depo[branch], receiveNow: false, lines: [{ productId, quantity: 10, unitId: kg }] }).expect(201)).body;
    await owner().post(`/stock/transfers/${t.id}/receive`).send({ shortageAction, lines: [{ lineId: t.lines[0].id, receivedQuantity: received, damagedQuantity }] }).expect(200);
    return t.id as string;
  };

  beforeAll(async () => {
    k = await merkezKit('Tekrar Sevk');
    await owner().put('/modules/STOCK').send({ enabled: true }).expect(200);
    moda = (await owner().post('/branches').send({ businessId: k.A.businessId, name: 'Moda' }).expect(201)).body.id;
    kg = (await owner().get('/stock/units').expect(200)).body.items.find((u: any) => u.abbreviation === 'kg').id;
    const whs = (await owner().get('/stock/warehouses').expect(200)).body.items;
    for (const b of [k.sube2, moda]) depo[b] = whs.find((w: any) => w.branchId === b && w.isSales).id;
    merkezDepo = whs.find((w: any) => w.branchId === k.A.branchId && w.isSales).id;
    const categoryId = (await owner().post('/stock/categories').send({ businessId: k.A.businessId, name: 'Gıda' }).expect(201)).body.id;
    const card = async (name: string) => (await owner().post('/stock/products').send({ businessId: k.A.businessId, categoryId, name, unitId: kg, type: 'RAW' }).expect(201)).body.id;
    un = await card('Un');
    sut = await card('Süt tozu');
    await owner().post('/stock/entries').send({ warehouseId: merkezDepo, lines: [un, sut].map((productId) => ({ productId, quantity: 500, unitId: kg, unitPrice: 1_000 })) }).expect(201);
    kadikoyMudur = await k.davet('Şube Müdürü', 'Kadıköy Müdürü', [{ branchId: k.sube2 }]);
    personel = await k.davet('Personel', 'Ali', [{ branchId: k.sube2 }]);
  }, 60_000);
  afterAll(() => k.kapat());

  it('tek sefer eksik gelmek tekrar değildir', async () => {
    await ship(k.sube2, un, 8);
    await ship(k.sube2, un);
    expect(await items(k.A)).toEqual([]);
  });

  it('ikinci eksikte yol listelenir; öteki şubelere tam gidiyorsa sorun bu yoldadır', async () => {
    const last = await ship(k.sube2, un, 9, 1);
    expect(await items(k.A)).toEqual([expect.objectContaining({ productName: 'Un', unit: 'kg', shipments: 3, badShipments: 2, shortShipments: 2, damagedShipments: 1, sent: 30, short: 3, damaged: 1, lossAmount: 4_000, lastTransferId: last, origin: null, others: { shipments: 0, badShipments: 0, hidden: false }, target: { branchId: k.sube2, branchName: 'Kadıköy' } })]);
    await ship(moda, un);
    await ship(moda, un);
    const [r] = await items(k.A);
    expect(r).toMatchObject({ origin: 'ROUTE', others: { shipments: 2, badShipments: 0, hidden: false }, task: { branchId: k.sube2, allowed: true } });
  });

  it('öteki şubelere de eksik gidiyorsa sorun gönderendedir ve görev oraya açılır', async () => {
    for (const b of [k.sube2, k.sube2, moda, moda]) await ship(b, sut, 7);
    const rows = (await items(k.A)).filter((r) => r.productId === sut);
    expect(rows).toHaveLength(2);
    for (const r of rows) expect(r).toMatchObject({ origin: 'SOURCE', source: { branchId: k.A.branchId }, task: { branchId: k.A.branchId, allowed: true } });
    // Şube süzgeci listeyi daraltır, kıyası daraltmaz.
    const own = (await items(k.A, { branchId: moda })).filter((r) => r.productId === sut);
    expect(own).toEqual([expect.objectContaining({ targetBranchId: moda, origin: 'SOURCE', others: { shipments: 2, badShipments: 2, hidden: false } })]);
    expect(await items(k.A, { warehouseId: depo[moda] })).toHaveLength(1);
  });

  it('şube müdürü yalnız kendi şubesinin sevkiyatını görür, ötekinin sayısını öğrenmez', async () => {
    const rows = await items(kadikoyMudur);
    expect(rows.map((r) => r.targetBranchId)).toEqual([k.sube2, k.sube2]);
    for (const r of rows) expect(r).toMatchObject({ origin: null, others: { shipments: 0, badShipments: 0, hidden: true }, task: { allowed: false } });
    await k.api(personel).get(URL).expect(403);
    expect((await k.api(k.B, k.B).get(URL)).body.items ?? []).toEqual([]);
  });

  it('teslim alınmamış sevkiyat sayılmaz, tarih dışı dönem boştur', async () => {
    await owner().post('/stock/transfers').send({ sourceWarehouseId: merkezDepo, targetWarehouseId: depo[k.sube2], receiveNow: false, lines: [{ productId: un, quantity: 10, unitId: kg }] }).expect(201);
    expect((await items(k.A)).find((r) => r.productId === un)!.shipments).toBe(3);
    expect(await items(k.A, { from: '2025-01-01', to: '2025-01-31' })).toEqual([]);
  });
});
