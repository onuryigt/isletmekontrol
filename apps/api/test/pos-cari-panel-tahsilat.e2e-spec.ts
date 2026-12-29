import { randomUUID } from 'node:crypto';
import { signup } from './helpers';
import { Till, tillKit } from './pos-kasa-gun-kit';

jest.setTimeout(240000);

/** Panelden cari tahsilat: adisyon seçilir, para hiçbir kasaya girmez; nakit ve kart yalnız kasadan alınır. */
describe('Panelden caride adisyon seçerek tahsilat', () => {
  let k: Till, method: string;
  const query = async (sql: string, values: unknown[] = []) => (await k.db.query(sql, values)).rows;
  const url = (id: string, path: string, branch = k.A.branchId) => `/pos-admin/branches/${branch}/accounts/${id}/${path}`;
  const api = () => k.kit.api(k.A);
  const party = async () => {
    const { id } = (await k.M().post('/pos/accounts').send({ name: 'Cari ' + randomUUID().slice(0, 8) }).expect(200)).body;
    await query('UPDATE ledger_parties SET allow_negative=true WHERE id=$1', [id]);
    return id as string;
  };
  const buy = async (id: string) => (await k.kit.cmd(k.M(), await k.ticketWith(k.M(), [[k.items.kebap, 1]]), { type: 'PAY', paymentMethodId: method, partyId: id })).ticket;
  const sheet = async (id: string) => (await api().get(url(id, 'open-tickets')).expect(200)).body;
  const pay = (amount: number, extra: object = {}) => ({ clientRequestId: randomUUID(), amount, method: 'EFT', ...extra });
  const rows = (id: string) => query("SELECT amount, method, terminal_id AS t, drawer_session_id AS s, reversed_at IS NOT NULL AS undone FROM pos_account_entries WHERE party_id=$1 AND kind='COLLECTION' ORDER BY created_at", [id]);
  const till = async () => (await k.M().get('/pos/day-end').expect(200)).body;

  beforeAll(async () => {
    k = await tillKit('Panelden tahsil eden kafe', ['FINANCE']);
    await api().put('/pos/ops/policy').send({ businessId: k.A.businessId, serviceChargeType: 'NONE', serviceChargeValue: 0, serviceChargeAuto: false,
      serviceChargeOrderTypes: ['DINE_IN'], allowedDiscountRates: [], onlyDefinedDiscounts: false, accountsEnabled: true }).expect(200);
    method = (await api().post('/pos/payment-methods').send({ businessId: k.A.businessId, kind: 'ACCOUNT', name: 'Cari' }).expect(201)).body.id;
    await k.open(0);
  });
  afterAll(async () => k?.close());

  it('havale seçilen adisyona yazılır; kasanın beklenen nakdi değişmez, para hiçbir kasaya girmez', async () => {
    const id = await party(), a = await buy(id), b = await buy(id), before = await till();
    const open = await sheet(id);
    expect(open).toMatchObject({ canReverseCollection: true, canDiscount: true, totals: { balance: -60000, due: 60000 }, items: [{ id: a.id, due: 30000 }, { id: b.id, due: 30000 }],
      methods: [{ key: 'EFT', label: 'EFT / havale' }, { key: 'PAID_TO_ACCOUNT', label: 'Hesaba ödeme' }, { key: 'OTHER', label: 'Diğer' }] });
    const body = pay(40000, { expectedBalance: -60000, tickets: [{ id: b.id, remaining: 30000 }, { id: a.id, amount: 10000, remaining: 30000 }] });
    const r = (await api().post(url(id, 'collect')).send(body).expect(200)).body;
    expect(r).toMatchObject({ account: { balance: -20000 }, net: 40000, matching: { advance: 0 } });
    expect((await sheet(id)).items).toMatchObject([{ id: a.id, remaining: 20000, status: 'PARTIAL' }]);
    // Yanıtı kaybolan istek ikinci kez yazılmaz; sonucu sorulabilir.
    expect((await api().post(url(id, 'collect')).send(body).expect(200)).body).toMatchObject({ duplicate: true, account: { balance: -20000 } });
    expect((await api().get(`/pos-admin/branches/${k.A.branchId}/accounts/requests/${body.clientRequestId}`).expect(200)).body).toMatchObject({ recorded: true, partyId: id, amount: 40000 });
    expect(await rows(id)).toEqual([{ amount: 40000, method: 'EFT', t: null, s: null, undone: false }]);
    expect((await till()).expectedCash).toBe(before.expectedCash);
    // Kasadaki cari ekranı aynı borcu görür.
    expect((await k.M().get(`/pos/accounts/${id}/open-tickets`).expect(200)).body.totals).toMatchObject({ balance: -20000 });
  });

  it('nakit ve kart panelden alınmaz; bakiye ya da adisyon bu arada değiştiyse hiçbir şey yazılmaz', async () => {
    const id = await party(), a = await buy(id);
    for (const m of ['CASH', 'CARD']) expect((await api().post(url(id, 'collect')).send(pay(1000, { method: m })).expect(409)).body.code).toBe('COLLECTION_NEEDS_TILL');
    // Kasa bu arada 100 lira aldı.
    await k.M().post(`/pos/accounts/${id}/collect`).send(pay(10000)).expect(200);
    expect((await api().post(url(id, 'collect')).send(pay(30000, { expectedBalance: -30000 })).expect(409)).body).toMatchObject({ code: 'ACCOUNT_BALANCE_CHANGED', balance: -20000 });
    expect((await api().post(url(id, 'collect')).send(pay(30000, { tickets: [{ id: a.id, remaining: 30000 }] })).expect(409)).body).toMatchObject({ code: 'ACCOUNT_TICKET_CHANGED', remaining: 20000 });
    expect((await rows(id)).length).toBe(1);
  });

  it('panel ile kasa aynı borcu aynı anda kapatamaz', async () => {
    const id = await party(), a = await buy(id);
    const body = () => pay(30000, { tickets: [{ id: a.id, remaining: 30000 }] });
    const both = await Promise.all([api().post(url(id, 'collect')).send(body()), k.M().post(`/pos/accounts/${id}/collect`).send(body())]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    expect((await sheet(id)).totals).toMatchObject({ remaining: 0, balance: 0, advance: 0 });
  });

  it('panelden geri alınır, adisyon yeniden açılır; kasada alınan nakit panelden geri alınamaz', async () => {
    const id = await party(), a = await buy(id), own = pay(30000);
    await api().post(url(id, 'collect')).send(own).expect(200);
    expect((await sheet(id)).items).toEqual([]);
    const back = (await api().post(url(id, `collections/${own.clientRequestId}/reverse`)).send({ reason: 'Yanlış cari' }).expect(200)).body;
    expect(back).toMatchObject({ account: { balance: -30000 }, items: [{ id: a.id, remaining: 30000 }] });
    expect((await api().post(url(id, `collections/${own.clientRequestId}/reverse`)).send({ reason: 'Yanlış cari' }).expect(200)).body.duplicate).toBe(true);
    const cash = pay(5000, { method: 'CASH' });
    await k.M().post(`/pos/accounts/${id}/collect`).send(cash).expect(200);
    expect((await api().post(url(id, `collections/${cash.clientRequestId}/reverse`)).send({ reason: 'Olmaz' }).expect(409)).body.code).toBe('COLLECTION_NEEDS_TILL');
    expect((await rows(id)).map((r) => [r.amount, r.undone])).toEqual([[30000, true], [5000, false]]);
  });

  it('yetkisi olmayan, başka şubeyi ya da başka hesabı isteyen kişi göremez ve yazamaz', async () => {
    const id = await party();
    await buy(id);
    const other = await signup(k.app, 'cari-panel-baska');
    expect((await k.kit.api(other).get(url(id, 'open-tickets'))).status).toBeGreaterThanOrEqual(403);
    expect((await api().get(url(id, 'open-tickets', randomUUID()))).status).toBe(404);
    expect((await api().post(url(randomUUID(), 'collect')).send(pay(1000))).status).toBe(404);
    expect(await rows(id)).toEqual([]);
  });
});
