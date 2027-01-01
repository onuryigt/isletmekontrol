/** "Bugün depoda": kişi yalnız yapabileceği bekleyen işleri görür; kayıt yazılmaz. */
import { INestApplication } from '@nestjs/common';
import { Client } from 'pg';

import { as, createTestApp, signup, SignedUp, testEnv } from './helpers';
import { posKit } from './pos-helpers';

jest.setTimeout(180_000);

describe('depoda bekleyen işler', () => {
  let app: INestApplication;
  let db: Client;
  let A: SignedUp;
  let B: SignedUp;
  let second: string;
  let depo1: string;
  let depo2: string;
  let keeper: SignedUp;
  let counter: SignedUp;
  const api = (x: SignedUp = A) => as(app, x.token, x.accountId);
  const today = async (x: SignedUp = A, qs = '') => (await api(x).get(`/stock/today${qs}`).expect(200)).body.items as any[];
  const keys = (items: any[]) => items.map((i) => i.key);
  const person = async (role: string, permissions: string[], branchId: string) => {
    await api().post('/roles').send({ name: role, permissions: permissions.map((permission) => ({ permission, scope: 'BRANCH' })) }).expect(201);
    const p = await posKit(() => app, () => A).invite(role, [{ branchId }], role);
    return { ...A, token: p.token };
  };

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Depo Kafe');
    B = await signup(app, 'Komşu Depo');
    for (const x of [A, B]) await api(x).put('/modules/STOCK').send({ enabled: true }).expect(200);
    second = (await api().post('/branches').send({ businessId: A.businessId, name: 'İkinci şube' }).expect(201)).body.id;
    const warehouses = (await api().get('/stock/warehouses').expect(200)).body.items;
    depo1 = warehouses.find((w: any) => w.branchId === A.branchId).id;
    depo2 = warehouses.find((w: any) => w.branchId === second)?.id ?? (await api().post('/stock/warehouses').send({ branchId: second, name: 'İkinci depo' }).expect(201)).body.id;
    const unitId = (await api().get('/stock/units').expect(200)).body.items[0].id;
    const categoryId = (await api().post('/stock/categories').send({ businessId: A.businessId, name: 'Genel' }).expect(201)).body.id;
    const un = (await api().post('/stock/products').send({ businessId: A.businessId, categoryId, name: 'Un', unitId }).expect(201)).body.id;
    await api().post('/stock/entries').send({ warehouseId: depo1, lines: [{ productId: un, quantity: 5, unitId, unitPrice: 1_000 }] }).expect(201);
    await api().post('/stock/transfers').send({ sourceWarehouseId: depo1, targetWarehouseId: depo2, lines: [{ productId: un, quantity: 1, unitId }], receiveNow: false }).expect(201);
    await api().post('/stock/counts').send({ warehouseIds: [depo1] }).expect(201);
    keeper = await person('Depocu', ['STOCK_VIEW', 'STOCK_TRANSFER'], second);
    counter = await person('Sayımcı', ['STOCK_VIEW', 'STOCK_COUNT'], A.branchId);
  });
  afterAll(async () => { await db?.end(); await app?.close(); });

  it('sahip bütün bekleyenleri, kişi yalnız kendi şubesinde yapabildiğini görür', async () => {
    const all = await today();
    expect(keys(all)).toEqual(['INCOMING', 'COUNT_OPEN']);
    expect(all[0]).toMatchObject({ count: 1, late: 0, first: { no: expect.any(String), who: expect.any(String) } });
    expect(all[0].since).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(keys(await today(keeper))).toEqual(['INCOMING']);
    expect(keys(await today(counter))).toEqual(['COUNT_OPEN']);
    expect(keys(await today(A, `?branchId=${second}`))).toEqual(['INCOMING']);
    expect(await today(B)).toEqual([]);
  });

  it('plan saati geçen transfer gecikmiş sayılır, plansız olan sayılmaz; en eski gün listeyi açacak tarihtir', async () => {
    await db.query(`UPDATE stock_transfers SET transfer_date = transfer_date - 45 WHERE account_id = $1`, [A.accountId]);
    const day = (await db.query(`SELECT to_char(transfer_date, 'YYYY-MM-DD') AS d FROM stock_transfers WHERE account_id = $1`, [A.accountId])).rows[0].d;
    expect((await today(keeper))[0]).toMatchObject({ key: 'INCOMING', count: 1, late: 0, since: day });
    await db.query(`UPDATE stock_transfers SET planned_at = now() + interval '1 hour' WHERE account_id = $1`, [A.accountId]);
    expect((await today(keeper))[0].late).toBe(0);
    await db.query(`UPDATE stock_transfers SET planned_at = now() - interval '1 hour' WHERE account_id = $1`, [A.accountId]);
    expect((await today(keeper))[0].late).toBe(1);
    await db.query(`UPDATE stock_counts SET status = 'SUBMITTED' WHERE account_id = $1`, [A.accountId]);
    expect(keys(await today())).toEqual(['INCOMING', 'COUNT_APPROVE']);
    expect(await today(counter)).toEqual([]);
  });

  it('stok işi yapamayana kapalıdır', async () => {
    const viewer = await person('Bakan', ['STOCK_VIEW'], A.branchId);
    await api(viewer).get('/stock/today').expect(403);
  });
});
