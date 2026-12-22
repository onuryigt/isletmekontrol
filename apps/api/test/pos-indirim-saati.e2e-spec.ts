/**
 * Kesintide yapılan işlemin kampanya saati (docs/pos-cevrimdisi.md §25):
 * kuyruktan geç gelen ekleme, sipariş verildiği anın kampanyasını alır ve
 * alınan nakitle çakışmaz. Gerçek PostgreSQL ve kısıtlı rolle.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';

import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

jest.setTimeout(120_000);

const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN);

describe('Kesintide kampanya saati', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let waiter: Person;
  let device: string;
  let session: string;
  let kolaId: string;
  let tostId: string;
  let cash: { id: string };
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(device, session);
  const P = '/pos/ops/promotions';
  const promo = async (body: Record<string, unknown>) =>
    (await api(A).post(P).send({ businessId: A.businessId, effectType: 'PERCENT', effectValue: 5000, ...body }).expect(201)).body;
  /** Şubenin (ya da verilen dilimin) duvar saati. */
  const hhmm = (at: Date, timeZone = 'Europe/Istanbul') => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at);
  /** 60 dk önce başlayıp 30 dk önce biten indirimli saat. */
  const happy = (body: Record<string, unknown> = {}, timeZone?: string) => promo({ name: 'İndirimli saat', itemIds: [kolaId], dailyStart: hhmm(ago(60), timeZone), dailyEnd: hhmm(ago(30), timeZone), ...body });
  const replay = async (ops: object[], t = W()) => {
    const res = await t.post('/pos/replay').send({ ops });
    if (res.status !== 200) throw new Error(`Beklenen 200, gelen ${res.status}: ${JSON.stringify(res.body)}`);
    return res.body.results as any[];
  };
  const openOp = (id: string, at: Date) => ({ kind: 'OPEN', body: { clientOpId: randomUUID(), id, offline: true, clientAt: at.toISOString(), tempNumber: 1 } });
  const op = (ticketId: string, version: number, at: Date, body: Record<string, unknown>) => ({ kind: 'COMMAND', ticketId, body: { clientOpId: randomUUID(), version, offline: true, clientAt: at.toISOString(), ...body } });
  const add = (menuItemId: string, extra: Record<string, unknown> = {}) => ({ type: 'ADD_ITEM', menuItemId, ...extra });
  const pay = (amount: number) => ({ type: 'PAY', paymentMethodId: cash.id, mode: 'AMOUNT', amount, tendered: amount, expectedRemaining: amount });
  const openOnline = async (body: Record<string, unknown> = {}) => (await W().post('/pos/tickets').send({ clientOpId: randomUUID(), ...body }).expect(200)).body.ticket;

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'İndirimli Büfe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    kolaId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Kola', price: 4_000, taxRateBp: 1000 }).expect(201)).body.id;
    tostId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Tost', price: 10_000, taxRateBp: 1000 }).expect(201)).body.id;
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH');
    device = (await pairedTerminal(A, A.branchId, 'Kasa')).deviceToken;
    session = await login(device, waiter.membershipId, '1357');
  });
  // Her test kendi kampanyasıyla: öncekiler arşive.
  beforeEach(async () => {
    for (const p of (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions) await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('indirimli saatte kesintide satılan ürün, saat bittikten sonra eşitlenince de indirimli kalır; alınan nakit adisyonu kapatır', async () => {
    await happy();
    const id = randomUUID();
    const res = await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId)), op(id, 2, ago(44), pay(2_000))]);
    expect(res.map((r) => [r.status, r.error?.code])).toEqual([['ok', undefined], ['ok', undefined], ['ok', undefined]]);
    expect(res[2].ticket).toMatchObject({ status: 'PAID', total: 2_000, promoTotal: 2_000 });
  });

  it('kategorisi arşivlenmiş üründe kasa ile sunucu aynı kampanyayı bulur', async () => {
    const cat = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Eski içecekler' }).expect(201)).body;
    const item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3_000, taxRateBp: 1000, menuCategoryId: cat.id }).expect(201)).body.id;
    await promo({ name: 'Kategori %50', categoryIds: [cat.id] });
    await api(A).patch(`/pos/menu/categories/${cat.id}`).send({ archived: true }).expect(200);
    const t = (await cmd(W(), await openOnline(), add(item))).ticket;
    const menu = (await W().get('/pos/menu/terminal').expect(200)).body;
    const auto = (await W().get('/pos/terminal/ops').expect(200)).body.autoPromotions;
    const { applyPromotions } = await import('../src/pos/promotions');
    const local = applyPromotions(auto.items, [{ id: 'x', menuItemId: item, categoryId: menu.items.find((i: any) => i.id === item).categoryId, quantity: 1, unitGross: 3_000, gross: 3_000, at: new Date(), excluded: false }],
      { now: new Date(), timezone: auto.timezone, orderType: 'TAKEAWAY', branchId: A.branchId, hasCustomer: false });
    expect(local.lines.get('x')?.amount ?? 0).toBe(t.promoTotal);
  });
});
