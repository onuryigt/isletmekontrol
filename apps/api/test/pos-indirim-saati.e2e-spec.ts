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
import { applyPromotions } from '../src/pos/promotions';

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
  const promoNow = async (body: Record<string, unknown>) =>
    (await api(A).post(P).send({ businessId: A.businessId, effectType: 'PERCENT', effectValue: 5000, ...body }).expect(201)).body;
  /** Dünden beri var olan kampanya: testler siparişi geçmişte verir. */
  const promo = async (body: Record<string, unknown>) => {
    const p = await promoNow(body);
    await db.query(`UPDATE pos_promotions SET created_at = created_at - interval '7 days' WHERE id = $1`, [p.id]);
    return p;
  };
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

  it('aynı kuyruk yeniden gelirse kalem, sipariş anı ve tutar değişmez; kayıt anı sunucu saatidir', async () => {
    await happy();
    const id = randomUUID();
    const ops = [openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))];
    const first = (await replay(ops))[1].ticket;
    const again = await replay(ops);
    expect(again.map((r) => r.status)).toEqual(['duplicate', 'duplicate']);
    expect(again[1].ticket).toEqual(first);
    expect(first.lines).toHaveLength(1);
    expect(first.lines[0].orderedAt).toBe(ops[1].body.clientAt);
    expect(first.promotionsAt).toBe(ops[1].body.clientAt);
    const row = (await db.query(`SELECT created_at > now() - interval '5 minutes' AS fresh FROM pos_ticket_lines WHERE ticket_id = $1`, [id])).rows;
    expect(row).toEqual([{ fresh: true }]);
  });

  it('saat bitmeden ve bittikten sonra eklenenler ayrılır; adet, not, müşteri ve taslak silme sonrası indirim korunur, ödeme tutar', async () => {
    await happy({ itemIds: [kolaId, tostId] });
    const id = randomUUID();
    let r = await replay([openOp(id, ago(32)), op(id, 1, ago(31), add(kolaId)), op(id, 2, ago(29), add(tostId)), op(id, 3, ago(28), add(tostId, { note: 'Kesik' }))]);
    expect(r.map((x) => x.status)).toEqual(['ok', 'ok', 'ok', 'ok']);
    const [kola, tost, extra] = r[3].ticket.lines;
    expect([kola.promo?.amount, tost.promo, extra.promo]).toEqual([2_000, null, null]);
    r = await replay([
      op(id, 4, ago(27), { type: 'SET_QUANTITY', lineId: kola.id, quantity: 3 }),
      op(id, 5, ago(26), { type: 'SET_QUANTITY', lineId: kola.id, quantity: 2 }),
      op(id, 6, ago(26), { type: 'SET_CUSTOMER', customer: '05321234567' }),
      op(id, 7, ago(25), { type: 'REMOVE_LINE', lineId: extra.id }),
      op(id, 8, ago(25), { type: 'UPDATE_LINE', lineId: tost.id, note: 'Az pişmiş' }),
      op(id, 9, ago(24), pay(14_000)),
    ]);
    expect(r.map((x) => [x.status, x.error?.code])).toEqual(Array(6).fill(['ok', undefined]));
    expect(r[5].ticket).toMatchObject({ status: 'PAID', total: 14_000, promoTotal: 4_000 });
  });

  it('adet adet seçilen ekleme de sipariş anını taşır', async () => {
    await happy();
    const id = randomUUID();
    const r = await replay([openOp(id, ago(46)), op(id, 1, ago(45), { type: 'ADD_ITEM', menuItemId: kolaId, units: [{ note: 'Buzlu' }, {}] })]);
    expect(r[1].ticket.lines.map((l: any) => l.promo?.amount)).toEqual([2_000, 2_000]);
  });

  it('adisyon kampanyası son komutun anıyla hesaplanır; geç gelen eski komut hesabı geriye çevirmez', async () => {
    await happy({ name: 'Saatli sepet', itemIds: [], scope: 'TICKET' });
    const t0 = await openOnline();
    // Adisyon 50 dakika önce açılmış sayılır.
    await db.query(`UPDATE pos_tickets SET opened_at = $2::timestamp WHERE id = $1`, [t0.id, ago(50).toISOString()]);
    const early = (await replay([op(t0.id, t0.version, ago(45), add(kolaId))]))[0].ticket;
    expect(early.promoTotal).toBe(2_000);
    const online = (await cmd(W(), early, { type: 'SET_TICKET_NOTE', ticketNote: 'Cam kenarı' })).ticket;
    expect(online.promoTotal).toBe(0);
    const late = (await replay([op(t0.id, online.version, ago(40), add(tostId))]))[0].ticket;
    expect(late.promoTotal).toBe(0);
    expect(Date.parse(late.promotionsAt)).toBeGreaterThanOrEqual(Date.parse(online.promotionsAt));
    expect(Date.now() - Date.parse(late.lines[1].orderedAt)).toBeGreaterThan(39 * MIN);
  });

  it('eşitlemeden sonraki çevrimiçi ekleme gerçek saatle, kesintideki kalem kendi anıyla; ilk ödemeden sonra kampanya donar', async () => {
    const p = await happy({ itemIds: [kolaId, tostId] });
    const id = randomUUID();
    const synced = (await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]))[1].ticket;
    const both = (await cmd(W(), synced, add(tostId))).ticket;
    expect(both.lines.map((l: any) => l.promo?.amount ?? 0)).toEqual([2_000, 0]);
    const part = (await cmd(W(), both, { ...pay(1_000), expectedRemaining: 12_000 })).ticket;
    await api(A).patch(`${P}/${p.id}`).send({ active: false }).expect(200);
    const after = (await replay([op(id, part.version, ago(1), add(tostId))]))[0].ticket;
    expect(after).toMatchObject({ status: 'OPEN', promoTotal: 2_000 });
  });

  it('elle kampanya yalnız çevrimiçi seçilir: bitmiş kampanya hiçbir beyanla seçilemez', async () => {
    const manual = await promo({ name: 'Öğrenci', applyMode: 'MANUAL', itemIds: [kolaId], startsAt: ago(60).toISOString(), endsAt: ago(30).toISOString() });
    const id = randomUUID();
    const t = (await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]))[1].ticket;
    const refused = await W().post(`/pos/tickets/${id}/commands`).send({ clientOpId: randomUUID(), version: t.version, type: 'APPLY_PROMOTION', promotionId: manual.id, clientAt: ago(44).toISOString() }).expect(400);
    expect(refused.body).toMatchObject({ code: 'POS_PROMO_UNAVAILABLE', reason: 'EXPIRED' });
    const r = await replay([op(id, t.version, ago(44), { type: 'APPLY_PROMOTION', promotionId: manual.id })]);
    expect(r[0]).toMatchObject({ status: 'error', error: { code: 'POS_PROMO_UNAVAILABLE' } });
  });

  it('çevrimiçi istekte clientAt okunmaz: ne eklemede, ne kuyruk ucunda, ne de açılış saatiyle', async () => {
    await happy();
    const clientAt = ago(45).toISOString();
    const t = await openOnline({ clientAt: ago(50).toISOString() });
    const openedAt = (at: Date) => db.query(`UPDATE pos_tickets SET opened_at = $2::timestamp WHERE id = $1`, [t.id, at.toISOString()]);
    // Adisyon 50 dakikadır açık: beyanı açılış sınırı değil, isteğin çevrimiçi olması durdurur.
    await openedAt(ago(50));
    const a = (await cmd(W(), t, { ...add(kolaId), clientAt })).ticket;
    expect(a.promoTotal).toBe(0);
    const b = (await replay([{ kind: 'COMMAND', ticketId: t.id, body: { clientOpId: randomUUID(), version: a.version, ...add(kolaId, { note: 'Limonlu' }), clientAt } }]))[0].ticket;
    expect(b.promoTotal).toBe(0);
    await openedAt(new Date());
    // Açılışı çevrimiçi olan adisyonda beyan edilen açılış saati alt sınırı geriye çekmez.
    const c = (await replay([op(t.id, b.version, ago(45), add(kolaId, { note: 'Buzsuz' }))]))[0].ticket;
    expect(c.promoTotal).toBe(0);
    for (const l of c.lines) expect(Date.now() - Date.parse(l.orderedAt)).toBeLessThan(5 * MIN);
  });

  it('cihaz saati yanlışsa sunucu saati geçerlidir: 90 dakika ileri, 2 gün geri, saati olmayan', async () => {
    const soon = await promo({ name: 'Birazdan', itemIds: [kolaId], startsAt: ago(-60).toISOString(), endsAt: ago(-120).toISOString() });
    let id = randomUUID();
    const ahead = await replay([openOp(id, ago(-89)), op(id, 1, ago(-90), add(kolaId))]);
    expect(ahead[1].ticket.promoTotal).toBe(0);
    expect(Date.parse(ahead[1].ticket.lines[0].orderedAt)).toBeLessThanOrEqual(Date.now());
    await api(A).patch(`${P}/${soon.id}`).send({ archived: true }).expect(200);
    await promo({ name: 'Önceki gün', itemIds: [kolaId], startsAt: ago(3 * 1440).toISOString(), endsAt: ago(1440).toISOString() });
    id = randomUUID();
    const behind = await replay([openOp(id, ago(2 * 1440)), op(id, 1, ago(2 * 1440 - 1), add(kolaId))]);
    expect(behind[1].ticket.promoTotal).toBe(0);
    expect(Date.now() - Date.parse(behind[1].ticket.lines[0].orderedAt)).toBeLessThan(5 * MIN);
    const none = await replay([{ kind: 'COMMAND', ticketId: id, body: { clientOpId: randomUUID(), version: behind[1].ticket.version, ...add(kolaId, { note: 'Saatsiz' }), offline: true } }]);
    expect(none[0]).toMatchObject({ status: 'ok', ticket: { promoTotal: 0 } });
  });

  it('bölerek taşıma, birleştirme ve kısmi iptal sipariş anını korur; bu komutlar kuyruğa girmez, adisyon kampanyası gerçek saatle hesaplanır', async () => {
    await happy({ name: 'Saatli kola' });
    await happy({ name: 'Saatli sepet', itemIds: [tostId], scope: 'TICKET' });
    const [a, b] = [randomUUID(), randomUUID()];
    const ra = await replay([openOp(a, ago(46)), op(a, 1, ago(45), add(kolaId, { quantity: 3 }))]);
    const rb = await replay([openOp(b, ago(46)), op(b, 1, ago(45), add(tostId))]);
    const line = ra[1].ticket.lines[0];
    const move = await replay([op(a, ra[1].ticket.version, ago(44), { type: 'MOVE_LINES', targetTicketId: b, lines: [{ lineId: line.id, quantity: 1 }] })]);
    expect(move[0]).toMatchObject({ status: 'ok', ticket: { promoTotal: 4_000 } });
    expect(Date.now() - Date.parse(move[0].ticket.promotionsAt)).toBeLessThan(5 * MIN);
    const target = (await W().get(`/pos/tickets/${b}`).expect(200)).body;
    // Kola kendi anını korur; tostun adisyon kampanyasının saati bitti.
    expect(target.promoTotal).toBe(2_000);
    expect(target.lines.map((l: any) => l.orderedAt)).toEqual([rb[1].ticket.lines[0].orderedAt, line.orderedAt]);
    const merged = await replay([op(a, move[0].ticket.version, ago(43), { type: 'MERGE', targetTicketId: b })]);
    expect(merged[0].status).toBe('ok');
    const all = (await W().get(`/pos/tickets/${b}`).expect(200)).body;
    expect(all.promoTotal).toBe(6_000);
    await db.query(`UPDATE pos_ticket_lines SET sent_at = now() WHERE ticket_id = $1`, [b]);
    const two = all.lines.find((l: any) => l.quantity === 2);
    const voided = (await cmd(W(), all, { type: 'VOID_LINE', lineId: two.id, quantity: 1, reason: 'Müşteri vazgeçti' })).ticket;
    expect(voided.promoTotal).toBe(4_000);
  });

  it('haftanın günü ve saat, şubenin saat dilimindeki sipariş anıyla okunur (gece yarısını yeni geçmiş şube)', async () => {
    // Yerel saati 00:00–00:59 olan dilim: 61 dakika önceki satış bir önceki gündür.
    const h = new Date().getUTCHours();
    const offset = h <= 12 ? -h : 24 - h;
    const zone = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    const branchId = (await api(A).post('/branches').send({ businessId: A.businessId, name: 'Uzak' }).expect(201)).body.id;
    await db.query(`UPDATE branches SET timezone = $2, day_cutoff_hour = 4 WHERE id = $1`, [branchId, zone]);
    const boss = await invite('Şube Müdürü', [{ branchId }], 'Uzak Müdür');
    await api(A).put(`/pos/staff/${boss.membershipId}/pin`).send({ pin: '2468' }).expect(200);
    const dev = (await pairedTerminal(A, branchId, 'Uzak Kasa')).deviceToken;
    const far = terminal(dev, await login(dev, boss.membershipId, '2468'));
    const at = ago(61);
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const weekday = names.indexOf(new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(at)) || 7;
    await promo({ name: 'Dünkü gün', itemIds: [kolaId], weekdays: [weekday], branchIds: [branchId] });
    await promo({ name: 'Dünkü saat', itemIds: [tostId], branchIds: [branchId], schedule: [{ weekday, start: hhmm(ago(75), zone), end: hhmm(ago(60), zone) }] });
    const id = randomUUID();
    const r = await replay([openOp(id, ago(62)), op(id, 1, at, add(kolaId)), op(id, 2, at, add(tostId)), op(id, 3, at, pay(7_000))], far);
    expect(r.map((x) => [x.status, x.error?.code])).toEqual(Array(4).fill(['ok', undefined]));
    const now = (await far.post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await cmd(far, (await cmd(far, now, add(kolaId))).ticket, add(tostId))).ticket.promoTotal).toBe(0);
  });

  it('sınırlı kampanya kesintide uygulanmaz, bağlantı gelince sipariş anıyla uygulanır ve hakkı ödeyen alır; günlük satış sınırı aynen işler', async () => {
    await happy({ usageLimit: 1 });
    const sale = async () => {
      const id = randomUUID();
      return (await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]))[1].ticket;
    };
    const online = async (t: { id: string; version: number }, body: Record<string, unknown>) => (await W().post(`/pos/tickets/${t.id}/commands`).send({ clientOpId: randomUUID(), version: t.version, ...body }).expect(200)).body.ticket;
    const touch = { type: 'SET_CUSTOMER', customer: '05321234567' };
    const [first, second] = [await sale(), await sale()];
    expect([first.promoTotal, second.promoTotal]).toEqual([0, 0]);
    expect(first.promotions).toEqual([expect.objectContaining({ applied: false, offline: true })]);
    const [a, b] = [await online(first, touch), await online(second, touch)];
    expect([a.promoTotal, b.promoTotal]).toEqual([2_000, 2_000]);
    expect(await online(a, pay(2_000))).toMatchObject({ status: 'PAID', total: 2_000 });
    expect((await online(b, { ...touch, customer: '' })).promoTotal).toBe(0);

    const limited = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Günün tatlısı', price: 5_000, taxRateBp: 1000 }).expect(201)).body.id;
    await db.query(`INSERT INTO pos_daily_limits (account_id, branch_id, item_id, limits) VALUES ($1, $2, $3, '{2,2,2,2,2,2,2}')`, [A.accountId, A.branchId, limited]);
    const id = randomUUID();
    const r = await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(limited)), op(id, 2, ago(44), add(limited)), op(id, 3, ago(43), add(limited))]);
    // İkinci ekleme taslak kalemle birleşir; üçüncü sınıra takılır.
    expect(r[2].ticket.lines).toEqual([expect.objectContaining({ quantity: 2 })]);
    expect(r[3]).toMatchObject({ status: 'error', error: { code: 'POS_ITEM_UNAVAILABLE' } });
  });

  /** Boy seçimli ürün: kasa seçimli kalemleri birleştirmez. */
  const sized = async (name: string) => {
    const made = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: `${name} boyu`, kind: 'PORTION', options: [{ name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 1_000 }] }).expect(201)).body;
    const group = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((g: any) => g.id === made.id);
    const itemId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price: 5_000, taxRateBp: 1000 }).expect(201)).body.id;
    await api(A).put(`/pos/menu/items/${itemId}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    return { itemId, options: [{ optionId: group.options.find((o: any) => o.name === 'Büyük').id }] };
  };

  it('kesintide saat bitmeden ve bittikten sonra eklenen aynı seçimli ürün ayrı kalemdir: kasanın aldığı tutar kapanır', async () => {
    const { itemId, options } = await sized('Latte');
    await happy({ itemIds: [itemId] });
    const id = randomUUID();
    const r = await replay([openOp(id, ago(32)), op(id, 1, ago(31), add(itemId, { options })), op(id, 2, ago(29), add(itemId, { options }))]);
    expect(r[2].ticket.lines.map((l: any) => [l.quantity, l.promo?.amount ?? 0])).toEqual([[1, 3_000], [1, 0]]);
    // Kasada ikinci kalemin adedi 2 yapılır: ilk kalem eksilmez.
    expect(r[2].addedLineIds).toEqual([r[2].ticket.lines[1].id]);
    const last = await replay([op(id, 3, ago(28), { type: 'SET_QUANTITY', lineId: r[2].addedLineIds[0], quantity: 2 }), op(id, 4, ago(27), pay(15_000))]);
    expect(last.map((x) => [x.status, x.error?.code])).toEqual([['ok', undefined], ['ok', undefined]]);
    expect(last[1].ticket).toMatchObject({ status: 'PAID', total: 15_000 });
    // Tek eklemede dağıtılan aynı seçimler kasadaki gibi tek kalemde toplanır.
    const other = randomUUID();
    const units = await replay([openOp(other, ago(46)), op(other, 1, ago(45), { type: 'ADD_ITEM', menuItemId: itemId, units: [{ options }, { options }] })]);
    expect(units[1].ticket.lines).toEqual([expect.objectContaining({ quantity: 2, promo: expect.objectContaining({ amount: 6_000 }) })]);
  });

  it('tam aynı milisaniyede verilen iki ayrı sipariş ayrı kalemdir: biri çıkarılınca öteki durur', async () => {
    const { itemId, options } = await sized('Mocha');
    const id = randomUUID();
    const at = ago(31);
    const r = await replay([openOp(id, ago(32)), op(id, 1, at, add(itemId, { options })), op(id, 2, at, add(itemId, { options }))]);
    expect(r[2].ticket.lines.map((l: any) => l.quantity)).toEqual([1, 1]);
    expect(r[2].addedLineIds).not.toEqual(r[1].addedLineIds);
    const last = await replay([op(id, 3, ago(30), { type: 'SET_QUANTITY', lineId: r[1].addedLineIds[0], quantity: 0 }), op(id, 4, ago(29), pay(6_000))]);
    expect(last.map((x) => [x.status, x.error?.code])).toEqual(Array(2).fill(['ok', undefined]));
    expect(last[1].ticket).toMatchObject({ status: 'PAID', total: 6_000 });
  });

  it('isteğe bağlı seçeneği olan ürün seçimsiz eklense de kasada ayrı kalemdir', async () => {
    const itemId = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Gözleme', price: 6_000, taxRateBp: 1000 }).expect(201)).body.id;
    const group = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Ekstra', options: [{ name: 'Kaşar', priceDelta: 500 }] }).expect(201)).body;
    await api(A).put(`/pos/menu/items/${itemId}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    await happy({ itemIds: [itemId] });
    const id = randomUUID();
    const r = await replay([openOp(id, ago(32)), op(id, 1, ago(31), add(itemId)), op(id, 2, ago(29), add(itemId)), op(id, 3, ago(28), pay(9_000))]);
    expect(r.map((x) => [x.status, x.error?.code])).toEqual(Array(4).fill(['ok', undefined]));
    expect(r[3].ticket).toMatchObject({ status: 'PAID', total: 9_000 });
  });

  it('kesinti öncesi eklenmiş yalın üründen kesintide bir daha eklenince kasadaki gibi o kaleme katılır', async () => {
    await happy();
    const t = (await cmd(W(), await openOnline(), add(kolaId))).ticket;
    // Kola 45 dk önce çevrimiçi eklenmiş, kira kesintide dolmuş sayılır.
    await db.query(`UPDATE pos_tickets SET opened_at = $2::timestamp, lock_since = $2::timestamp, lock_expires_at = $3::timestamp WHERE id = $1`, [t.id, ago(46).toISOString(), ago(44).toISOString()]);
    await db.query(`UPDATE pos_ticket_lines SET created_at = $2::timestamp WHERE ticket_id = $1`, [t.id, ago(45).toISOString()]);
    // Kasa kolayı "2 adet, 45 dk önce" gösterir: 4.000 + tost 10.000.
    const r = await replay([op(t.id, t.version, ago(29), add(tostId)), op(t.id, t.version + 1, ago(28), add(kolaId))]);
    expect(r[1].addedLineIds).toEqual([t.lines[0].id]);
    // Kasadaki tek kalem 3 yapılınca sunucuda da toplam 3 kola olur.
    const last = await replay([op(t.id, t.version + 2, ago(27), { type: 'SET_QUANTITY', lineId: t.lines[0].id, quantity: 3 }), op(t.id, t.version + 3, ago(26), pay(16_000))]);
    expect(last.map((x) => [x.status, x.error?.code])).toEqual(Array(2).fill(['ok', undefined]));
    expect(last[1].ticket).toMatchObject({ status: 'PAID', total: 16_000, promoTotal: 6_000 });
  });

  it('çevrimdışı satış kapalıysa cihazın bildirdiği saat kampanyaya etki etmez', async () => {
    await happy();
    await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { enabled: false } }).expect(200);
    try {
      const id = randomUUID();
      const r = await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]);
      expect(r[1]).toMatchObject({ status: 'ok', ticket: { promoTotal: 0, total: 4_000 } });
    } finally {
      await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { enabled: true } }).expect(200);
    }
  });

  it('kesinti sürerken açılan kampanya, ondan önce alınmış siparişe uygulanmaz: alınan nakit adisyonu kapatır', async () => {
    const id = randomUUID();
    const ops = [openOp(id, ago(6)), op(id, 1, ago(5), add(kolaId)), op(id, 2, ago(4), pay(4_000))];
    // Süresiz, başlangıcı geçmişe yazılmış ve sepet kampanyası: üçü de siparişten sonra açıldı.
    await promoNow({ name: 'Yeni süresiz', itemIds: [kolaId] });
    await promoNow({ name: 'Yeni ama dünden', itemIds: [kolaId], startsAt: ago(1440).toISOString() });
    await promoNow({ name: 'Yeni sepet', itemIds: [], scope: 'TICKET' });
    const r = await replay(ops);
    expect(r.map((x) => [x.status, x.error?.code])).toEqual(Array(3).fill(['ok', undefined]));
    expect(r[2].ticket).toMatchObject({ status: 'PAID', total: 4_000, promoTotal: 0 });
  });

  it('kampanya açıldıktan sonra verilen sipariş indirimi alır, aynı adisyonda önceki kalem almaz', async () => {
    const t0 = await openOnline();
    const before = (await cmd(W(), t0, add(tostId))).ticket;
    await promoNow({ name: 'Yeni süresiz', itemIds: [kolaId, tostId] });
    const after = (await cmd(W(), before, add(kolaId))).ticket;
    expect(after.lines.map((l: any) => l.promo?.amount ?? 0)).toEqual([0, 2_000]);
  });

  it('elle seçilen kampanya, açılmadan önce verilmiş siparişe de uygulanır: personel bilerek seçer', async () => {
    const t0 = await openOnline();
    const t1 = (await cmd(W(), t0, add(kolaId))).ticket;
    const manual = await promoNow({ name: 'Özür indirimi', applyMode: 'MANUAL', itemIds: [kolaId] });
    expect((await cmd(W(), t1, { type: 'APPLY_PROMOTION', promotionId: manual.id })).ticket.promoTotal).toBe(2_000);
  });

  it('kasaya sunucu saati ve kampanyanın açıldığı an verilir', async () => {
    const p = await promoNow({ name: 'Yeni', itemIds: [kolaId] });
    const start = Date.now();
    const { autoPromotions } = (await W().get('/pos/terminal/ops').expect(200)).body;
    expect(Math.abs(Date.parse(autoPromotions.serverNow) - start)).toBeLessThan(30_000);
    expect(Date.parse(autoPromotions.items.find((x: any) => x.id === p.id).createdAt)).toBeLessThanOrEqual(Date.parse(autoPromotions.serverNow));
  });

  it('süresi biten kampanya, onu taşıyan açık adisyon durdukça kasaya verilir', async () => {
    const p = await promo({ name: 'Bitmek üzere', itemIds: [kolaId], startsAt: ago(60).toISOString(), endsAt: ago(30).toISOString() });
    const given = async () => (await W().get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.map((x: any) => x.id);
    const id = randomUUID();
    const t = (await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]))[1].ticket;
    expect(t.promoTotal).toBe(2_000);
    // Bitişin üstünden 12 saatten çok geçse de adisyon açıkken kural elde kalır.
    await db.query(`UPDATE pos_promotions SET starts_at = $2::timestamp, ends_at = $3::timestamp WHERE id = $1`, [p.id, ago(24 * 60).toISOString(), ago(13 * 60).toISOString()]);
    expect(await given()).toEqual([p.id]);
    await cmd(W(), t, pay(2_000));
    expect(await given()).toEqual([]);
  });

  it('yeni biten kampanya 12 saat daha kasaya verilir: kuyruk gitmeden yenilenen kasa indirimi düşürmez', async () => {
    const given = async () => (await W().get('/pos/terminal/ops').expect(200)).body.autoPromotions.items.map((x: any) => x.id);
    const p = await promo({ name: 'Az önce bitti', itemIds: [kolaId], startsAt: ago(60).toISOString(), endsAt: ago(30).toISOString() });
    const old = await promo({ name: 'Çoktan bitti', itemIds: [kolaId], startsAt: ago(24 * 60).toISOString(), endsAt: ago(12 * 60 + 5).toISOString() });
    // Kuyruk daha gönderilmedi: sunucu bu adisyonu bilmiyor.
    expect(await given()).toEqual([p.id]);
    const id = randomUUID();
    const r = await replay([openOp(id, ago(46)), op(id, 1, ago(45), add(kolaId))]);
    expect(r[1].ticket).toMatchObject({ promoTotal: 2_000, total: 2_000 });
    // Bitişten sonra verilen sipariş indirim almaz.
    const late = randomUUID();
    const after = await replay([openOp(late, ago(21)), op(late, 1, ago(20), add(kolaId))]);
    expect(after[1].ticket).toMatchObject({ promoTotal: 0, total: 4_000 });
    expect(await given()).not.toContain(old.id);
  });

  describe('kuyruktaki azaltma ve silme', () => {
    const less = (lineId: string, quantity = 1) => ({ type: 'SET_QUANTITY', lineId, quantity });
    const lapse = (id: string) => db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 hour' WHERE id = $1`, [id]);
    const shape = (r: any[]) => r.map((x) => [x.status, x.error?.code]);
    const ok = ['ok', undefined];
    const cola2 = async () => (await cmd(W(), await openOnline(), add(kolaId, { quantity: 2 }))).ticket;

    it('düzenleme kirası kesintide dolmuşsa da taslak kalem azalır, silinir ve alınan nakit adisyonu kapatır', async () => {
      const t = await cola2();
      const extra = (await cmd(W(), t, add(tostId, { note: 'Kesik' }))).ticket;
      const [kola, tost] = extra.lines;
      await lapse(t.id);
      const r = await replay([
        op(t.id, 3, ago(3), add(tostId)),
        op(t.id, 4, ago(2), less(kola.id)),
        op(t.id, 5, ago(2), { type: 'REMOVE_LINE', lineId: tost.id }),
        op(t.id, 6, ago(1), pay(14_000)),
      ]);
      expect(shape(r)).toEqual([ok, ok, ok, ok]);
      expect(r[3].ticket).toMatchObject({ status: 'PAID', total: 14_000 });
      const ev = (await db.query(`SELECT count(*)::int AS n FROM pos_ticket_events WHERE ticket_id = $1 AND type IN ('SET_QUANTITY', 'REMOVE_LINE')`, [t.id])).rows;
      expect(ev).toEqual([{ n: 2 }]);
    });

    it('bağlantı varken kural aynı: kira dolduktan sonra kayda geçmiş sayılan kalem azaltılamaz', async () => {
      const t = await cola2();
      await lapse(t.id);
      const next = (await cmd(W(), t, add(tostId))).ticket;
      expect((await cmd(W(), next, less(t.lines[0].id), 400)).code).toBe('POS_LINE_SENT');
    });

    it('mutfağa gönderilmiş ya da başkasının eklediği kalem kuyruktan da azaltılamaz', async () => {
      const saved = await cola2();
      await W().post(`/pos/tickets/${saved.id}/unlock`).send({}).expect(200);
      const other = await cola2();
      await lapse(other.id);
      await db.query(`UPDATE pos_ticket_lines SET added_by_membership_id = $2 WHERE ticket_id = $1`, [other.id, randomUUID()]);
      for (const t of [saved, other]) {
        const { version } = (await db.query(`SELECT version FROM pos_tickets WHERE id = $1`, [t.id])).rows[0];
        const [r] = await replay([op(t.id, version, ago(1), less(t.lines[0].id))]);
        expect([r.status, r.error?.code]).toEqual(['error', 'POS_LINE_SENT']);
      }
    });

    it('çevrimdışı satışı kapalı kasada kesinti beyanı bu kuralı gevşetmez', async () => {
      const t = await cola2();
      await lapse(t.id);
      const next = (await cmd(W(), t, add(tostId))).ticket;
      await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { enabled: false } }).expect(200);
      try {
        const body = { ...op(t.id, next.version, ago(1), less(t.lines[0].id)).body, version: next.version } as any;
        const res = await W().post(`/pos/tickets/${t.id}/commands`).send(body);
        expect([res.status, res.body.code]).toEqual([400, 'POS_LINE_SENT']);
      } finally {
        await api(A).put('/pos/settings').send({ businessId: A.businessId, offline: { enabled: true } }).expect(200);
      }
    });
  });

  it('kategorisi arşivlenmiş üründe kasa ile sunucu aynı kampanyayı bulur: kapsam, tetik ve koşul', async () => {
    const cat = (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name: 'Eski içecekler' }).expect(201)).body;
    const item = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Ayran', price: 3_000, taxRateBp: 1000, menuCategoryId: cat.id }).expect(201)).body.id;
    await api(A).patch(`/pos/menu/categories/${cat.id}`).send({ archived: true }).expect(200);
    const side = (categoryIds: string[], itemIds: string[] = []) => ({ qty: 1, categoryIds, itemIds });
    const cases: [Record<string, unknown>, number][] = [
      [{ name: 'Kapsam', categoryIds: [cat.id] }, 1_500],
      [{ name: 'Tetik', itemIds: [kolaId], triggerCategoryIds: [cat.id] }, 2_000],
      [{ name: 'Koşul', effectType: 'CONDITIONS', effectValue: 0, conditions: [{ title: 'Kola yanında', primary: side([], [kolaId]), secondary: side([cat.id]), effectType: 'PERCENT', effectValue: 10_000 }] }, 3_000],
    ];
    for (const [body, expected] of cases) {
      const p = await promo(body);
      const t = (await cmd(W(), (await cmd(W(), await openOnline(), add(item))).ticket, add(kolaId))).ticket;
      expect(t.promoTotal).toBe(expected);
      const menu = (await W().get('/pos/menu/terminal').expect(200)).body;
      const auto = (await W().get('/pos/terminal/ops').expect(200)).body.autoPromotions;
      const lines = t.lines.map((l: any) => ({
        id: l.id, menuItemId: l.menuItemId, categoryId: menu.items.find((i: any) => i.id === l.menuItemId).categoryId, quantity: l.quantity,
        unitGross: l.displayUnitPrice, gross: l.displayTotal, at: new Date(l.orderedAt), excluded: false,
      }));
      const local = applyPromotions(auto.items, lines, { now: new Date(), timezone: auto.timezone, orderType: t.orderType, branchId: A.branchId, hasCustomer: false });
      expect([...local.lines.values()].reduce((a, l) => a + l.amount, 0)).toBe(expected);
      await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
    }
  });
});
