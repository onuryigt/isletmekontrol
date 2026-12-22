/**
 * Kesintide ekranda görünen tutar ile sunucunun aynı kuyruktan hesapladığı tutar
 * (docs/pos-cevrimdisi.md §25). İki taraf da gerçektir: menü, kampanyalar ve adisyon
 * sunucudan okunur, ekranın kendi hesabına (`apps/web`) verilir; aynı kuyruk
 * PostgreSQL'e bağlı API'ye oynatılır. Tutarlar kuruşu kuruşuna aynı olmalıdır.
 */
import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Client } from 'pg';

import { signOp } from '../src/pos/hub.sign';
import { createTestApp, signup, SignedUp, testEnv } from './helpers';
import { Person, posKit } from './pos-helpers';

const WEB = join(__dirname, '../../web/src');
// Ekranın hesap dosyaları tarayıcıya bağlı değildir; yalnız dil katmanı React ister.
jest.mock('../../web/src/i18n', () => ({ t: (x: string) => x, tx: (x: string) => x, numberFormat: () => new Intl.NumberFormat('tr-TR'), currentLocale: () => 'tr-TR' }), { virtual: true });
jest.mock('../../web/src/api/client', () => ({ ApiError: class extends Error {} }), { virtual: true });
/* eslint-disable @typescript-eslint/no-require-imports */
const { requiresOnlinePrice } = require(join(WEB, 'pages/pos/automaticPricing')) as { requiresOnlinePrice: (...a: unknown[]) => boolean };
const { applyOptimistic } = require(join(WEB, 'pages/pos/ticketModel')) as { applyOptimistic: (...a: unknown[]) => any };
const { hubView, fromHubTicket } = require(join(WEB, 'pages/pos/offline/hub/adapt')) as { hubView: (...a: unknown[]) => any; fromHubTicket: (h: unknown, own?: Set<string>) => any };

jest.setTimeout(240_000);

const MIN = 60_000;
const ago = (minutes: number) => new Date(Date.now() - minutes * MIN);
type Cmd = { type: string } & Record<string, unknown>;
/** Kuyruk kaydı: işlem, yapıldığı an (cihaz saati). */
interface Entry { opId: string; cmd: Cmd; createdAt: string }
const entry = (at: Date, cmd: Cmd): Entry => ({ opId: randomUUID(), cmd, createdAt: at.toISOString() });
const tmp = (e: Entry) => `tmp-${e.opId}`;
const wire = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe('Kesintide ekranın gösterdiği tutar sunucunun tutarıdır', () => {
  let app: INestApplication;
  let A: SignedUp;
  let db: Client;
  let device: { id: string; deviceToken: string };
  let second: { id: string; deviceToken: string };
  let waiter: Person;
  let session: string;
  let cash: string;
  let hubKey: Buffer;
  const id: Record<string, string> = {};
  let buyuk: string;
  const kit = posKit(() => app, () => A);
  const { api, invite, pairedTerminal, terminal, login, cmd } = kit;
  const W = () => terminal(device.deviceToken, session);
  const P = '/pos/ops/promotions';
  const promo = async (body: Record<string, unknown>) =>
    (await api(A).post(P).send({ businessId: A.businessId, name: 'Kampanya', effectType: 'PERCENT', effectValue: 5000, ...body }).expect(201)).body;
  /** `from` ile `to` dakika önce arasında geçerli kampanya. */
  const between = (from: number, to: number, body: Record<string, unknown> = {}) => promo({ startsAt: ago(from).toISOString(), endsAt: ago(to).toISOString(), ...body });
  const add = (menuItemId: string, quantity = 1, extra: Record<string, unknown> = {}): Cmd => ({ type: 'ADD_ITEM', menuItemId, quantity, ...extra });
  const pay = (amount: number): Cmd => ({ type: 'PAY', paymentMethodId: cash, mode: 'AMOUNT', amount, tendered: amount, expectedRemaining: amount });

  /** Kasanın bağlantı varken öğrendikleri. Kesinti, kampanyalar bitmeden başlamıştır: liste o anki hâliyle okunur. */
  async function known() {
    const menu = (await W().get('/pos/menu/terminal').expect(200)).body;
    const ends = (await db.query(`SELECT id, ends_at AT TIME ZONE 'UTC' AS ends_at FROM pos_promotions WHERE business_id = $1 AND archived_at IS NULL AND ends_at IS NOT NULL`, [A.businessId])).rows;
    const set = (r: { id: string; ends_at: Date }, at: Date) => db.query(`UPDATE pos_promotions SET ends_at = $2::timestamp WHERE id = $1`, [r.id, at.toISOString()]);
    for (const r of ends) await set(r, ago(-60));
    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    for (const r of ends) {
      await set(r, r.ends_at);
      ops.autoPromotions.items.find((p: any) => p.id === r.id).endsAt = r.ends_at.toISOString();
    }
    return {
      items: new Map(menu.items.map((i: any) => [i.id, i])), groups: new Map((menu.optionGroups ?? []).map((g: any) => [g.id, g])),
      pricing: { policy: ops.policy, autoPromotions: ops.autoPromotions },
    };
  }
  type Known = Awaited<ReturnType<typeof known>>;
  const local = (ticketId: string, at: Date) => ({
    id: ticketId, number: 0, localOnly: true, status: 'OPEN', version: 0, orderType: 'TAKEAWAY', openedAt: at.toISOString(), openedByName: '', closedAt: null, closedByName: null, terminalName: null,
    businessDate: null, total: 0, taxTotal: 0, paidTotal: 0, changeGiven: 0, itemCount: 0, customerLabel: null, hasSale: false, lines: [], payments: [],
  });
  const money = (t: any) => ({ total: t.total, promoTotal: t.promoTotal ?? 0, discountTotal: t.discountTotal ?? 0, taxTotal: t.taxTotal });
  /** Aynı kuyruk: kasanın kendi ekranı, ana kasanın yayını, ikinci kasa. */
  function screens(base: unknown, entries: Entry[], k: Known) {
    const own = applyOptimistic(base, entries.map((e) => ({ ...e, queued: true, outbox: true })), k.items, k.groups, k.pricing);
    const hub = hubView(base, entries.map((e) => ({ ...e, kind: 'COMMAND' })), () => undefined, k).ticket;
    return { own, hub, second: fromHubTicket(wire(hub)) };
  }
  const openBody = (ticketId: string, at: Date) => ({ clientOpId: randomUUID(), id: ticketId, offline: true, clientAt: at.toISOString(), tempNumber: 1 });
  async function openOffline(ticketId: string, at: Date) {
    const r = (await W().post('/pos/replay').send({ ops: [{ kind: 'OPEN', body: openBody(ticketId, at) }] }).expect(200)).body.results[0];
    expect(r.status).toBe('ok');
    return r.ticket;
  }
  /** Eşitleyicinin yaptığı: geçici kalem kimliği sunucunun verdiğine çevrilir, komut kendi saatiyle gider. */
  async function sync(ticketId: string, version: number, entries: Entry[]) {
    const lines = new Map<string, string>();
    let ticket: any = null;
    for (const e of entries) {
      const lineId = e.cmd.lineId as string | undefined;
      const body = { ...e.cmd, ...(lineId ? { lineId: lines.get(lineId) ?? lineId } : {}), clientOpId: e.opId, version, offline: true, clientAt: e.createdAt };
      const r = (await W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId, body }] }).expect(200)).body.results[0];
      if (r.status !== 'ok') throw new Error(`${e.cmd.type}: ${JSON.stringify(r.error)}`);
      if (r.addedLineIds?.length) lines.set(tmp(e), r.addedLineIds[0]);
      ticket = r.ticket;
      version = ticket.version;
    }
    return ticket;
  }
  /** Üç ekran ile sunucu aynı; `total` elle hesaplanmış tutardır. */
  async function expectSame(base: any, entries: Entry[], total?: number) {
    const s = screens(base, entries, await known());
    const t = base.localOnly ? await openOffline(base.id, new Date(base.openedAt)) : base;
    const server = await sync(base.id, t.version, entries);
    if (total !== undefined) expect({ sunucu: server.total }).toEqual({ sunucu: total });
    expect(s.own.localPriceIssue).toBeUndefined();
    expect(money(s.own)).toEqual(money(server));
    expect(money(s.second)).toEqual(money(server));
    expect(s.hub.net).toBe(server.total);
    return { ...s, server };
  }
  const sale = (minutes: number) => local(randomUUID(), ago(minutes));
  const openedAt = (ticketId: string, at: Date) => db.query(`UPDATE pos_tickets SET opened_at = $2::timestamp WHERE id = $1`, [ticketId, at.toISOString()]);

  beforeAll(async () => {
    app = await createTestApp();
    db = new Client({ connectionString: testEnv().ownerUrl });
    await db.connect();
    A = await signup(app, 'Ekran Büfe');
    await api(A).put('/modules/POS').send({ enabled: true }).expect(200);
    waiter = await invite('Şube Müdürü', [{ branchId: A.branchId }], 'Mine Müdür');
    await api(A).put(`/pos/staff/${waiter.membershipId}/pin`).send({ pin: '1357' }).expect(200);
    const category = async (name: string) => (await api(A).post('/pos/menu/categories').send({ businessId: A.businessId, name }).expect(201)).body.id;
    id.yemek = await category('Yemek');
    id.icecek = await category('İçecek');
    const item = async (name: string, price: number, taxRateBp: number, menuCategoryId: string) =>
      (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price, taxRateBp, menuCategoryId }).expect(201)).body.id;
    id.tost = await item('Tost', 10_000, 1000, id.yemek);
    id.cay = await item('Çay', 2_000, 1000, id.icecek);
    id.simit = await item('Simit', 333, 100, id.yemek);
    id.sarap = await item('Şarap', 1_999, 2000, id.icecek);
    id.latte = await item('Latte', 5_000, 1000, id.icecek);
    const made = (await api(A).post('/pos/option-groups').send({ businessId: A.businessId, name: 'Boy', kind: 'PORTION', options: [{ name: 'Orta', isDefault: true }, { name: 'Büyük', priceDelta: 1_000 }] }).expect(201)).body;
    const group = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.find((g: any) => g.id === made.id);
    buyuk = group.options.find((o: any) => o.name === 'Büyük').id;
    await api(A).put(`/pos/menu/items/${id.latte}/option-groups`).send({ groupIds: [group.id] }).expect(200);
    cash = (await api(A).get('/pos/payment-methods').query({ businessId: A.businessId }).expect(200)).body.methods.find((m: any) => m.kind === 'CASH').id;
    device = await pairedTerminal(A, A.branchId, 'Ana kasa');
    session = await login(device.deviceToken, waiter.membershipId, '1357');
    second = await pairedTerminal(A, A.branchId, 'Kasa 2');
    await login(second.deviceToken, waiter.membershipId, '1357');
    await terminal(device.deviceToken).post('/pos/bridge/hello').send({ version: '1.0.0', platform: 'windows kasa', capabilities: { hub: { addresses: ['192.168.1.20'], port: 47820 } } }).expect(200);
    await api(A).put(`/pos/branches/${A.branchId}/hub`).send({ terminalId: device.id }).expect(200);
    hubKey = Buffer.from((await terminal(second.deviceToken).get('/pos/hub').expect(200)).body.hub.opKey, 'base64url');
    await db.query(`UPDATE pos_terminals SET paired_at = now() - interval '2 days' WHERE id = $1`, [second.id]);
    await db.query(`UPDATE pos_staff_logins SET last_at = now() - interval '3 hours', recent = ARRAY[now() - interval '3 hours']::timestamp[] WHERE terminal_id = $1`, [second.id]);
  });
  // Her test kendi kampanyasıyla: öncekiler arşive.
  beforeEach(async () => {
    for (const p of (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions) if (!p.archivedAt) await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
  });
  afterAll(async () => {
    await db?.end();
    await app?.close();
  });

  it('önce, içinde ve sonra eklenen ürünler; ödeme saat bittikten sonra alınır ve sırada bekler: ekrandaki tutar adisyonu kapatır', async () => {
    await between(60, 30, { itemIds: [id.tost, id.cay, id.sarap] });
    const entries = [entry(ago(61), add(id.sarap)), entry(ago(45), add(id.cay, 2)), entry(ago(29), add(id.tost))];
    const base = sale(62);
    const { own } = screens(base, entries, await known());
    // 19,99 + 40,00 / 2 + 100,00
    expect(own.total).toBe(13_999);
    const { server } = await expectSame(base, [...entries, entry(ago(5), pay(own.total))], 13_999);
    expect(server).toMatchObject({ status: 'PAID', promoTotal: 2_000 });
  });

  it('adet saat bittikten sonra artar: bütün adetler ilk siparişin saatindedir; not, müşteri ve silme de aynı', async () => {
    await between(60, 30, { itemIds: [id.cay], effectValue: 3333 });
    const [cay, simit] = [entry(ago(45), add(id.cay)), entry(ago(44), add(id.simit, 3))];
    await expectSame(sale(46), [
      cay, simit, entry(ago(20), { type: 'SET_QUANTITY', lineId: tmp(cay), quantity: 5 }), entry(ago(19), { type: 'UPDATE_LINE', lineId: tmp(cay), note: 'Açık' }),
      entry(ago(18), { type: 'SET_CUSTOMER', customer: '05321234567' }), entry(ago(17), { type: 'REMOVE_LINE', lineId: tmp(simit) }),
    ], 6_667);
  });

  it('adisyon kampanyası: son komut pencerenin içindeyse uygulanır, not bile olsa dışındaysa kalkar; ödeme anı değiştirmez', async () => {
    await between(60, 30, { scope: 'TICKET', effectValue: 1000 });
    await expectSame(sale(50), [entry(ago(45), add(id.tost)), entry(ago(40), add(id.cay))], 10_800);
    await expectSame(sale(50), [entry(ago(45), add(id.tost)), entry(ago(20), add(id.cay))], 12_000);
    const tost = entry(ago(45), add(id.tost));
    await expectSame(sale(50), [tost, entry(ago(20), { type: 'UPDATE_LINE', lineId: tmp(tost), note: 'Az pişmiş' })], 10_000);
    await expectSame(sale(50), [entry(ago(45), add(id.tost)), entry(ago(5), pay(9_000))], 9_000);
  });

  it('kesintiden önce sunucuda değerlendirilmiş adisyon: hesap anı sunucunun son değerlendirmesinden geriye gitmez', async () => {
    await between(60, 30, { scope: 'TICKET', effectValue: 1000 });
    const online = async (promoAt: Date | null) => {
      const t0 = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      await cmd(W(), t0, add(id.tost));
      await openedAt(t0.id, ago(100));
      await db.query(`UPDATE pos_tickets SET promo_at = $2::timestamp WHERE id = $1`, [t0.id, promoAt?.toISOString() ?? null]);
      return (await W().get(`/pos/tickets/${t0.id}`).expect(200)).body;
    };
    const late = [entry(ago(45), add(id.cay))];
    // Sunucu 20 dakika önce baktı (pencere kapalı): 45 dakika önceki geç komut indirimi geri getirmez.
    await expectSame(await online(ago(20)), late, 12_000);
    // Sunucu 50 dakika önce baktı: son an 45 dakika öncesidir, pencere açıktır.
    await expectSame(await online(ago(50)), [entry(ago(45), add(id.cay))], 10_800);
    // Göçten önce açılmış adisyonda değerlendirme anı yoktur: komutun anı geçerlidir.
    const old = await online(null);
    expect(old.promotionsAt).toBeNull();
    await expectSame(old, [entry(ago(45), add(id.cay))], 10_800);
  });

  it('kampanya bitti, kurallar tazelendi, sonra bağlantı gitti: açık adisyondaki indirimli kalem indirimini ekranda da korur', async () => {
    await promo({ name: 'Şarap', itemIds: [id.sarap] });
    await promo({ itemIds: [id.cay], startsAt: ago(60).toISOString(), endsAt: ago(-60).toISOString() });
    const t0 = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    expect((await cmd(W(), t0, add(id.cay))).ticket.total).toBe(1_000);
    // Yarım saat geçti: kalem 30 dakika önce eklendi, kampanya 10 dakika önce bitti.
    await openedAt(t0.id, ago(40));
    await db.query(`UPDATE pos_tickets SET promo_at = $2::timestamp WHERE id = $1`, [t0.id, ago(30).toISOString()]);
    await db.query(`UPDATE pos_ticket_lines SET created_at = $2::timestamp WHERE ticket_id = $1`, [t0.id, ago(30).toISOString()]);
    await db.query(`UPDATE pos_promotions SET ends_at = $2::timestamp WHERE business_id = $1 AND archived_at IS NULL AND ends_at IS NOT NULL`, [A.businessId, ago(10).toISOString()]);
    const base = (await W().get(`/pos/tickets/${t0.id}`).expect(200)).body;
    expect(base.total).toBe(1_000);
    const k = await known();
    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    k.pricing = { policy: ops.policy, autoPromotions: ops.autoPromotions };
    const queue = [entry(ago(2), add(id.tost))];
    const own = screens(base, queue, k).own;
    const server = await sync(base.id, base.version, queue);
    expect(server.total).toBe(11_000);
    expect(own.total).toBe(server.total);
  });

  it('17 saat bekleyen tek ekleme: 12 saatten eski olduğu için sunucu kendi saatini kullanır; 11 saat bekleyen kendi saatini korur', async () => {
    const H = 60;
    await between(18 * H, 16 * H, { scope: 'TICKET', effectType: 'AMOUNT', effectValue: 3_333 });
    const base = sale(17 * H + 1);
    const queue = [entry(ago(17 * H), add(id.cay, 2))];
    // Satış anındaki tutar 6,67'dir; sunucu 12 saatten sonra 40,00 der. Ekran ikisinden birini gösterir ve ödemeyi kapalı tutar.
    expect([667, 4_000]).toContain(screens(base, queue, await known()).own.total);
    const t = await openOffline(base.id, new Date(base.openedAt));
    expect((await sync(base.id, t.version, queue)).total).toBe(4_000);
    await between(12 * H, 10 * H, { scope: 'TICKET', effectType: 'AMOUNT', effectValue: 3_333 });
    await expectSame(sale(11 * H + 1), [entry(ago(11 * H), add(id.cay, 2))], 667);
  });

  it('açılış anı üründen geç gönderilirse sunucu ürünün saatini kabul etmez; ürün aktarılırken açılış anı en eski ürününki olmalı', async () => {
    await between(60, 30, { itemIds: [id.cay] });
    const send = async (open: Date) => {
      const t = await openOffline(randomUUID(), open);
      return (await sync(t.id, t.version, [entry(ago(45), add(id.cay))])).total;
    };
    expect(await send(new Date())).toBe(2_000);
    expect(await send(ago(45))).toBe(1_000);
  });

  it('kapanışı gece yarısından sonra olan şubede gün takvim günüdür; saat dilimi şubenindir', async () => {
    const zone = async (z: string) => db.query(`UPDATE branches SET timezone = $2, day_cutoff_hour = 4 WHERE id = $1`, [A.branchId, z]);
    const before = (await db.query(`SELECT timezone, day_cutoff_hour FROM branches WHERE id = $1`, [A.branchId])).rows[0];
    // Yerel saati 00:00–00:59 olan dilim: 61 dakika önce takvimde dündür, iş günü aynıdır.
    const h = new Date().getUTCHours();
    const offset = h <= 12 ? -h : 24 - h;
    const z = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    await zone(z);
    try {
      const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Intl.DateTimeFormat('en-US', { timeZone: z, weekday: 'short' }).format(ago(61))) || 7;
      await promo({ itemIds: [id.cay], weekdays: [weekday] });
      await expectSame(sale(62), [entry(ago(61), add(id.cay)), entry(new Date(), add(id.cay, 1, { note: 'Gece' }))], 3_000);
    } finally {
      await db.query(`UPDATE branches SET timezone = $2, day_cutoff_hour = $3 WHERE id = $1`, [A.branchId, before.timezone, before.day_cutoff_hour]);
    }
  });

  it('iki kasa: saatleri 3 dakika farklı; ana kasa işlemleri saniyesiyle aktarır, yayındaki tutar buluttaki tutardır', async () => {
    const base = sale(50);
    // İkinci kasa pencerenin bitişinden 1 saniye önce, ana kasa kendi saatiyle 1 saniye sonra ekler.
    const end = Math.floor(ago(30).getTime() / 1_000) * 1_000;
    await promo({ itemIds: [id.cay, id.tost], startsAt: ago(60).toISOString(), endsAt: new Date(end).toISOString() });
    await promo({ name: 'Sepet', scope: 'TICKET', effectValue: 1000, itemIds: [id.simit], startsAt: ago(60).toISOString(), endsAt: new Date(end + 1_000).toISOString() });
    const [cay, tost, simit] = [entry(new Date(end - 1_000), add(id.cay)), entry(new Date(end + 1_000), add(id.tost)), entry(ago(40), add(id.simit))];
    const s = screens(base, [cay, tost, simit], await known());
    // 10,00 + 100,00 + 3,33 − 0,33: son an (ana kasanınki) Sepet penceresinin son saniyesidir.
    expect(s.hub.net).toBe(11_300);
    await openOffline(base.id, new Date(base.openedAt));
    const relay = async (e: Entry, version: number, hubAt: number) => {
      const body = { ...e.cmd, clientOpId: e.opId, version, offline: true, clientAt: e.createdAt };
      const sig = signOp(hubKey, { opId: e.opId, ticketId: base.id, kind: 'COMMAND', membershipId: waiter.membershipId, body });
      const res = await terminal(device.deviceToken).post('/pos/hub/replay').send({ sentAt: Date.now(), ops: [{ kind: 'COMMAND', ticketId: base.id, body, origin: { terminalId: second.id, membershipId: waiter.membershipId, staffName: 'Mine Müdür', deviceTime: e.createdAt, sig, hubAt } }] }).expect(200);
      expect(res.body.results[0]).toMatchObject({ status: 'ok' });
      return res.body.results[0].ticket;
    };
    // Ana kasanın saati 3 dakika geridedir: işlemi cihazın dediğinden önce almış görünür; beyan yine geçerlidir.
    let t = await relay(cay, 1, Date.parse(cay.createdAt) - 3 * MIN);
    expect(t.lines[0].orderedAt).toBe(cay.createdAt);
    t = await sync(base.id, t.version, [tost]);
    t = await relay(simit, t.version, Date.parse(simit.createdAt) + 3 * MIN);
    expect(t.promotionsAt).toBe(tost.createdAt);
    expect(money(t)).toEqual(money(s.own));
    expect(money(s.second)).toEqual(money(t));
  });

  it('rastgele kuyruklar: çok kampanya, farklı KDV, yuvarlama; ekran ile sunucu aynı', async () => {
    let s = 20_202;
    const next = () => ((s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff) >> 8) / 0x7fffff;
    const pick = <T>(a: readonly T[]): T => a[Math.min(a.length - 1, Math.floor(next() * a.length))];
    let discounted = 0;
    for (let round = 0; round < 6; round++) {
      for (const p of (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions) if (!p.archivedAt) await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
      for (let i = 0; i < 3; i++) {
        const [from, to] = pick([[70, 40], [50, 20], [30, 5], [200, 100]] as const);
        const effectType = pick(['PERCENT', 'AMOUNT', 'FIXED_PRICE', 'BUY_X_PAY_Y'] as const);
        await between(from, to, {
          name: `K${i}`, priority: i, stackable: next() < 0.6, scope: effectType === 'PERCENT' || effectType === 'AMOUNT' ? pick(['LINE', 'TICKET']) : 'LINE', effectType, effectValue: effectType === 'BUY_X_PAY_Y' ? 0 : pick([250, 1_500, 3_333]),
          ...(effectType === 'BUY_X_PAY_Y' ? { buyQty: 3, payQty: 2 } : {}), ...pick([{ itemIds: [id.simit, id.cay] }, { categoryIds: [id.icecek] }, { categoryIds: [id.yemek] }, {}]),
          ...(next() < 0.3 ? { minSubtotal: 5_000 } : {}),
        });
      }
      for (let n = 0; n < 8; n++) {
        const queue: Entry[] = [];
        const alive: Entry[] = [];
        let at = 65;
        for (let i = 0, len = 2 + Math.floor(next() * 5); i < len; i++) {
          at -= 1 + Math.floor(next() * 12);
          const target = alive.length ? pick(alive) : null;
          const kind = target ? pick(['ADD', 'ADD', 'ADD', 'QTY', 'REMOVE', 'NOTE']) : 'ADD';
          if (kind === 'ADD') {
            // Notlu ekleme ayrı kalemdir; notsuz aynı ürün ilk notsuz kaleme katılır, kimliği o kalemdir.
            const e = entry(ago(at), add(pick([id.tost, id.cay, id.simit, id.sarap]), 1 + Math.floor(next() * 3), next() < 0.5 ? { note: 'Ayrı' } : {}));
            queue.push(e);
            if (e.cmd.note || !alive.some((x) => !x.cmd.note && x.cmd.menuItemId === e.cmd.menuItemId)) alive.push(e);
          } else if (kind === 'QTY') queue.push(entry(ago(at), { type: 'SET_QUANTITY', lineId: tmp(target!), quantity: 1 + Math.floor(next() * 5) }));
          else if (kind === 'NOTE') queue.push(entry(ago(at), { type: 'SET_CUSTOMER', customer: '05321234567' }));
          else {
            queue.push(entry(ago(at), { type: 'REMOVE_LINE', lineId: tmp(target!) }));
            alive.splice(alive.indexOf(target!), 1);
          }
        }
        const { server } = await expectSame(sale(66), queue);
        if (server.promoTotal) discounted++;
      }
    }
    expect(discounted).toBeGreaterThan(15);
  });

  /** İkinci kasanın işlemi: kendi anahtarıyla imzalar, ana kasa taşır. `hubAt`: ana kasanın işlemi aldığı an. */
  async function relayOne(ticketId: string, version: number, e: Entry, lines: Map<string, string>, hubAt: number | null) {
    const lineId = e.cmd.lineId as string | undefined;
    const own = { ...e.cmd, clientOpId: e.opId, version, offline: true, clientAt: e.createdAt };
    const sig = signOp(hubKey, { opId: e.opId, ticketId, kind: 'COMMAND', membershipId: waiter.membershipId, body: own });
    const real = lineId ? (lines.get(lineId) ?? lineId) : undefined;
    const origin = { terminalId: second.id, membershipId: waiter.membershipId, staffName: 'Mine Müdür', deviceTime: e.createdAt, sig, ...(hubAt === null ? {} : { hubAt }), ...(real && real !== lineId ? { lines: [{ tmp: lineId, id: real }] } : {}) };
    const res = await terminal(device.deviceToken).post('/pos/hub/replay').send({ ...(hubAt === null ? {} : { sentAt: Date.now() }), ops: [{ kind: 'COMMAND', ticketId, body: { ...own, ...(real ? { lineId: real } : {}) }, origin }] }).expect(200);
    const r = res.body.results[0];
    if (r.status !== 'ok') throw new Error(`${e.cmd.type}: ${JSON.stringify(r.error)}`);
    return r;
  }

  it('ileri saatli kayıt: ne kadar ileri olursa olsun sunucu eşitleme anını kullanır; ekran da aynı anı kullanır', async () => {
    const future = () => [entry(ago(-60), add(id.cay))];
    // Yalnız ileride açılacak pencere: indirim yok. Şimdi açık olan pencere: indirim var.
    await between(-30, -90, { itemIds: [id.cay] });
    await expectSame(sale(5), future(), 2_000);
    await between(30, -30, { name: 'Şimdi', itemIds: [id.cay] });
    const { server } = await expectSame(sale(5), future(), 1_000);
    expect(Math.abs(Date.now() - Date.parse(server.lines[0].orderedAt))).toBeLessThan(MIN);
    expect(server.promotionsAt).toBe(server.lines[0].orderedAt);
  });

  it('örnek 10071: son işlem pencerenin son dakikasında, ondan sonra gelen ekleme daha eski: adisyon indirimi kalır, eşitleme anı bakılmaz', async () => {
    await between(90, 30, { scope: 'TICKET', effectType: 'AMOUNT', effectValue: 1_500, minSubtotal: 5_000, itemIds: [id.tost] });
    const online = async (promoAt: Date | null) => {
      let t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      t = (await cmd(W(), t, add(id.cay))).ticket;
      t = (await cmd(W(), t, add(id.tost))).ticket;
      t = (await cmd(W(), t, add(id.tost, 4, { note: 'Ayrı' }))).ticket;
      await cmd(W(), t, { type: 'SEND' });
      await openedAt(t.id, ago(200));
      await db.query(`UPDATE pos_tickets SET promo_at = $2::timestamp WHERE id = $1`, [t.id, promoAt?.toISOString() ?? null]);
      return (await W().get(`/pos/tickets/${t.id}`).expect(200)).body;
    };
    for (const [seen, total] of [[ago(31), 12_500], [null, 12_500], [ago(10), 14_000]] as const) {
      const base = await online(seen);
      const extra = base.lines.find((l: any) => l.quantity === 4);
      // Silinecek kalem kayda geçmemiştir; ötekiler gitmiştir, yeni çay ayrı kalem olur.
      await db.query(`UPDATE pos_ticket_lines SET sent_at = NULL WHERE id = $1`, [extra.id]);
      const fresh = (await W().get(`/pos/tickets/${base.id}`).expect(200)).body;
      await expectSame(fresh, [entry(ago(31), { type: 'REMOVE_LINE', lineId: extra.id }), entry(ago(120), add(id.cay))], total);
    }
  });

  it('kapanmış adisyonun geçmişteki, tekrar gelen ve ayrıntı yanıtları sipariş ve hesap anını aynı taşır; tutar sonradan değişmez', async () => {
    await between(60, 30, { itemIds: [id.cay] });
    const base = sale(50);
    const queue = [entry(ago(45), add(id.cay)), entry(ago(20), add(id.tost)), entry(ago(10), pay(11_000))];
    const { server } = await expectSame(base, queue, 11_000);
    expect(server.status).toBe('PAID');
    const at = { promotionsAt: queue[1].createdAt, ordered: [queue[0].createdAt, queue[1].createdAt], total: 11_000, status: 'PAID' };
    const read = (t: any) => ({ promotionsAt: t.promotionsAt, ordered: t.lines.map((l: any) => l.orderedAt), total: t.total, status: t.status });
    expect(read(server)).toEqual(at);
    expect(read((await W().get(`/pos/tickets/${base.id}`).expect(200)).body)).toEqual(at);
    const detail = (await W().get(`/pos/receipts/${base.id}`).expect(200)).body;
    expect(read(detail.ticket)).toEqual(at);
    expect(read((await W().get(`/pos/ops/${queue[2].opId}`).expect(200)).body.ticket)).toEqual(at);
    const again = (await W().post('/pos/replay').send({ ops: queue.map((e) => ({ kind: 'COMMAND', ticketId: base.id, body: { ...e.cmd, clientOpId: e.opId, version: 1, offline: true, clientAt: e.createdAt } })) }).expect(200)).body.results;
    expect(again.map((r: any) => [r.status, read(r.ticket)])).toEqual(queue.map(() => ['duplicate', at]));
  });

  it('ödenmiş satış 12 saatten geç eşitlenirse: ekranda kapalı kalır; sunucu indirimi tanımaz, nakdi sessizce işlemez, adisyon açık kalır', async () => {
    const H = 60;
    await between(14 * H, 12 * H + 30, { itemIds: [id.cay] });
    const base = sale(13 * H + 5);
    const queue = [entry(ago(13 * H), add(id.cay)), entry(ago(12 * H + 50), pay(1_000))];
    const k = await known();
    const shown = applyOptimistic(base, queue.map((e) => ({ ...e, queued: true, outbox: true, closes: e.cmd.type === 'PAY' })), k.items, k.groups, k.pricing);
    expect(shown).toMatchObject({ total: 1_000, remaining: 0, status: 'PAID', promotionsAt: queue[0].createdAt });
    const t = await openOffline(base.id, new Date(base.openedAt));
    const after = await sync(base.id, t.version, [queue[0]]);
    expect(after).toMatchObject({ total: 2_000, status: 'OPEN' });
    const body = { ...queue[1].cmd, clientOpId: queue[1].opId, version: after.version, offline: true, clientAt: queue[1].createdAt };
    const r = (await W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: base.id, body }] }).expect(200)).body.results[0];
    expect(r).toMatchObject({ status: 'error', error: { code: 'POS_OFFLINE_PAY_STALE' } });
    expect((await W().get(`/pos/tickets/${base.id}`).expect(200)).body).toMatchObject({ total: 2_000, paidTotal: 0, status: 'OPEN' });
  });

  it('kısmi ödemeden sonra kampanya donar: sonradan pencerede eklenen ürün indirim almaz; indirimli adisyonda ekran tutar uydurmaz, durur', async () => {
    await between(60, 10, { itemIds: [id.cay, id.tost] });
    const later = (left: number) => [entry(ago(40), { ...pay(200), expectedRemaining: left }), entry(ago(35), add(id.cay, 2)), entry(ago(5), add(id.simit, 1, { note: 'Ayrı' })), entry(ago(4), { type: 'SET_CUSTOMER', customer: '05321234567' })];
    // İndirimsiz simidin ödemesinden sonra: 3,33 + 40,00 + 3,33, ödenen 2,00.
    const { own, second: other, server } = await expectSame(sale(55), [entry(ago(50), add(id.simit)), ...later(333)], 4_666);
    expect([own.remaining, other.remaining, server.remaining]).toEqual([4_466, 4_466, 4_466]);
    // İndirimli tostun ödemesinden sonra: 50,00 + 40,00 + 3,33. Dağıtımı sunucu bilir.
    const base = sale(55);
    const queue = [entry(ago(50), add(id.tost)), ...later(5_000)];
    const s = screens(base, queue, await known());
    expect([s.own.localPriceIssue, s.second.localPriceIssue]).toEqual(['INCOMPLETE', 'INCOMPLETE']);
    expect(s.hub).not.toHaveProperty('net');
    const t = await openOffline(base.id, new Date(base.openedAt));
    expect(await sync(base.id, t.version, queue)).toMatchObject({ total: 9_333, promoTotal: 5_000, remaining: 9_133 });
  });

  it('cihaz saatini geri alan çalışan: sunucunun kabul ettiği ve etmediği anlar', async () => {
    const H = 60;
    // Kampanya 12,5 saat önce başladı, yarım saat önce bitti.
    await between(12.5 * H, 30, { itemIds: [id.cay] });
    const online = async (minutes: number) => {
      const t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      await openedAt(t.id, ago(minutes));
      return (await sync(t.id, t.version, [entry(ago(45), add(id.cay))])).total;
    };
    const offline = async (open: number, item: number) => {
      const t = await openOffline(randomUUID(), ago(open));
      return (await sync(t.id, t.version, [entry(ago(item), add(id.cay))])).total;
    };
    // Açılışı sunucuda olan adisyon: açılıştan 5 dakikadan öncesi kabul edilmez.
    expect(await online(0)).toBe(2_000);
    expect(await online(38)).toBe(2_000);
    expect(await online(41)).toBe(1_000);
    // Açılışı da geri tarihli gönderilen yeni adisyon: 12 saate kadar bitmiş indirim alınır (bilinen, sahibin kabul ettiği açık).
    expect(await offline(45, 45)).toBe(1_000);
    expect(await offline(11.9 * H, 11.9 * H)).toBe(1_000);
    // 12 saatten eskisi ve açılışa uymayan beyan reddedilir: sunucu saati, indirim yok.
    expect(await offline(12.1 * H, 12.1 * H)).toBe(2_000);
    expect(await offline(20, 45)).toBe(2_000);
    // İz: kasanın bildirdiği an olay kaydında, gerçek kayıt anı kalemde durur.
    const row = (await db.query(`SELECT e.offline, e.client_at < now() AT TIME ZONE 'UTC' - interval '11 hours' AS old, l.created_at > now() AT TIME ZONE 'UTC' - interval '5 minutes' AS fresh
      FROM pos_ticket_events e JOIN pos_ticket_lines l ON l.ticket_id = e.ticket_id WHERE e.type = 'ADD_ITEM' AND e.client_at IS NOT NULL ORDER BY e.client_at DESC`)).rows;
    expect(row.filter((x) => x.offline && x.old && x.fresh).length).toBeGreaterThan(0);
    // Yöneticinin kapattığı kampanya hiçbir beyanla geri gelmez.
    for (const p of (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions) if (!p.archivedAt) await api(A).patch(`${P}/${p.id}`).send({ active: false }).expect(200);
    expect(await offline(45, 45)).toBe(2_000);
  });

  it('ikinci kasanın beyanı: ana kasanın aldığı andan 5 dakikaya kadar ileri kabul edilir, geri tarih 12 saate kadar geçer; ana kasa saati bilinmiyorsa sınır aktarım anıdır', async () => {
    await between(60, 30, { itemIds: [id.cay] });
    const price = async (claimed: number, hubAt: number | null) => {
      const base = await openOffline(randomUUID(), ago(100));
      return (await relayOne(base.id, base.version, entry(ago(claimed), add(id.cay)), new Map(), hubAt === null ? null : ago(hubAt).getTime())).ticket.total;
    };
    // Ana kasa pencerede almış, ikinci kasanın saati 4 dakika ileride: kendi beyanı (pencere dışı) geçerlidir.
    expect(await price(29, 33)).toBe(2_000);
    // 10 dakika ileriyse ana kasanın aldığı an geçerlidir.
    expect(await price(25, 35)).toBe(1_000);
    expect(await price(45, 45)).toBe(1_000);
    expect(await price(45, null)).toBe(1_000);
    // Ana kasa şimdi almış, ikinci kasa 45 dakika öncesini söylüyor: gerçek kesintiden ayrılamaz, kabul edilir.
    expect(await price(45, 0)).toBe(1_000);
  });

  it('rastgele kuyruklar, iki kasa: kısmi ödeme, gönderim, not, kişi; her adımda yeniden yüklenen ekran sunucunun son tutarını gösterir', async () => {
    let s = 41_202;
    const next = () => ((s = (Math.imul(s, 1_103_515_245) + 12_345) & 0x7fffffff) >> 8) / 0x7fffff;
    const pick = <T>(a: readonly T[]): T => a[Math.min(a.length - 1, Math.floor(next() * a.length))];
    const hit = { promo: 0, partPaid: 0, relayed: 0, reloads: 0, stopped: 0 };
    for (let round = 0; round < 5; round++) {
      for (const p of (await api(A).get(P).query({ businessId: A.businessId }).expect(200)).body.promotions) if (!p.archivedAt) await api(A).patch(`${P}/${p.id}`).send({ archived: true }).expect(200);
      for (let i = 0; i < 3; i++) {
        const [from, to] = pick([[70, 40], [50, 20], [30, 5], [200, 100]] as const);
        await between(from, to, { name: `K${i}`, priority: i, stackable: next() < 0.6, scope: pick(['LINE', 'TICKET']), effectType: pick(['PERCENT', 'AMOUNT']), effectValue: pick([250, 1_500, 3_333]), ...pick([{ itemIds: [id.simit, id.cay] }, { categoryIds: [id.icecek] }, {}]), ...(next() < 0.3 ? { requireCustomer: true } : {}) });
      }
      const k = await known();
      for (let n = 0; n < 8; n++) {
        const base = sale(66);
        const queue: Entry[] = [];
        const alive: Entry[] = [];
        let at = 65;
        let paid = false;
        const live = () => screens(base, queue, k).own;
        for (let i = 0, len = 4 + Math.floor(next() * 5); i < len; i++) {
          at -= 1 + Math.floor(next() * 7);
          const when = ago(Math.max(0, at + (next() < 0.2 ? 2 : 0)));
          const target = alive.length ? pick(alive) : null;
          const kind = target ? pick(['ADD', 'ADD', 'ADD', 'QTY', 'REMOVE', 'CUSTOMER', 'NOTE', 'SEND', 'PAY']) : 'ADD';
          if (kind === 'ADD') {
            const item = pick([id.tost, id.cay, id.simit, id.sarap, id.latte]);
            const choice = item === id.latte ? { options: [{ optionId: buyuk }] } : {};
            const e = entry(when, add(item, 1 + Math.floor(next() * 3), { ...choice, ...(next() < 0.7 ? { note: `Ayrı ${i}` } : {}) }));
            queue.push(e);
            // Yalın eklemenin katıldığı kalemin kimliği değişebilir: yalnız notlular sonradan değiştirilir.
            if (e.cmd.note || item === id.latte) alive.push(e);
          } else if (kind === 'QTY' && !paid) queue.push(entry(when, { type: 'SET_QUANTITY', lineId: tmp(target!), quantity: 1 + Math.floor(next() * 5) }));
          else if (kind === 'REMOVE' && !paid && alive.length > 1) {
            queue.push(entry(when, { type: 'REMOVE_LINE', lineId: tmp(target!) }));
            alive.splice(alive.indexOf(target!), 1);
          } else if (kind === 'CUSTOMER') queue.push(entry(when, { type: 'SET_CUSTOMER', customer: '05321234567' }));
          else if (kind === 'NOTE') queue.push(entry(when, { type: 'SET_INFO', guestCount: 1 + Math.floor(next() * 4) }));
          // Ödeme kalemleri kayda geçirir: ondan sonra yeni ürün yoksa sunucu boş gönderimi reddeder.
          else if (kind === 'SEND' && !paid) {
            queue.push(entry(when, { type: 'SEND' }));
            alive.splice(0);
          } else if (kind === 'PAY' && !paid && live().total > 200) {
            const left = live().remaining ?? live().total;
            queue.push(entry(when, { ...pay(100), expectedRemaining: left }));
            paid = true;
          }
        }
        // Kira kasadan kasaya geçince sunucu eski kalemin azaltılmasını reddeder (ayrı bulgu): öyle kuyruk tek kasadan gelir.
        const edits = queue.some((e) => ['SET_QUANTITY', 'REMOVE_LINE'].includes(e.cmd.type));
        const relay = new Set(queue.flatMap((e) => (!edits && e.cmd.type !== 'PAY' && next() < 0.6 ? [e.opId] : [])));
        const want = screens(base, queue, k);
        const name = JSON.stringify({ round, n, queue: queue.map((e) => [e.createdAt.slice(11, 19), e.cmd.type, e.cmd.quantity, e.cmd.note]) });
        let ticket = await openOffline(base.id, new Date(base.openedAt));
        const lines = new Map<string, string>();
        const seen: [number, unknown, number][] = [];
        for (const [i, e] of queue.entries()) {
          // Kalan kuyrukla ekran: kasa bu adımda yeniden açılsa göreceği.
          const rest = queue.slice(i).map((x) => ({ ...x, cmd: { ...x.cmd, ...(x.cmd.lineId ? { lineId: lines.get(x.cmd.lineId as string) ?? x.cmd.lineId } : {}) } }));
          const v = screens(wire(ticket), wire(rest), k);
          if (v.own.localPriceIssue) {
            // Yalnız indirimli ve bir kısmı ödenmiş adisyonda durur; tahminle tutar göstermez.
            expect({ name, i, paid, promo: !!live().promoTotal || !!ticket.promoTotal }).toEqual({ name, i, paid: true, promo: true });
            hit.stopped++;
          } else seen.push([i, money(v.own), v.own.remaining], [i, money(v.second), v.second.remaining!]);
          if (relay.has(e.opId)) {
            const r = await relayOne(base.id, ticket.version, e, lines, Date.parse(e.createdAt) + Math.round((next() * 6 - 3) * MIN));
            if (r.addedLineIds?.length) lines.set(tmp(e), r.addedLineIds[0]);
            ticket = r.ticket;
            hit.relayed++;
          } else {
            const mapped = e.cmd.lineId ? { ...e, cmd: { ...e.cmd, lineId: lines.get(e.cmd.lineId as string) ?? e.cmd.lineId } } : e;
            const body = { ...mapped.cmd, clientOpId: e.opId, version: ticket.version, offline: true, clientAt: e.createdAt };
            const r = (await W().post('/pos/replay').send({ ops: [{ kind: 'COMMAND', ticketId: base.id, body }] }).expect(200)).body.results[0];
            if (r.status !== 'ok') throw new Error(`${name} ${e.cmd.type}: ${JSON.stringify(r.error)}`);
            if (r.addedLineIds?.length) lines.set(tmp(e), r.addedLineIds[0]);
            ticket = r.ticket;
          }
        }
        if (!want.own.localPriceIssue) {
          expect({ name, m: money(want.own) }).toEqual({ name, m: money(ticket) });
          expect({ name, m: money(want.second) }).toEqual({ name, m: money(ticket) });
        }
        for (const [i, m, left] of seen) {
          expect({ name, i, m }).toEqual({ name, i, m: money(ticket) });
          if (left !== undefined) expect({ name, i, left }).toEqual({ name, i, left: ticket.remaining });
          hit.reloads++;
        }
        if (ticket.promoTotal) hit.promo++;
        if (paid) hit.partPaid++;
      }
    }
    expect(hit.promo).toBeGreaterThan(10);
    expect(hit.partPaid).toBeGreaterThan(5);
    expect(hit.relayed).toBeGreaterThan(20);
    expect(hit.reloads).toBeGreaterThan(200);
  });

  it('aynı seçimli ürün iki kez eklenip adet değişince ekran ile sunucu aynı adedi satar', async () => {
    const latte = () => add(id.latte, 1, { options: [{ optionId: buyuk }] });
    const [a, b] = [entry(ago(5), latte()), entry(ago(4), latte())];
    const base = sale(6);
    // Kasiyer ekranda "2 × Latte" satırını 3 yapar.
    const line = screens(base, [a, b], await known()).own.lines[0];
    await expectSame(base, [a, b, entry(ago(3), { type: 'SET_QUANTITY', lineId: line.id, quantity: 3 })]);
  });

  it('indirimli saatten sonra eklenen aynı seçimli ürün ilkinin saatini almaz: 30,00 + 60,00', async () => {
    await between(60, 30, { itemIds: [id.latte] });
    const latte = () => add(id.latte, 1, { options: [{ optionId: buyuk }] });
    await expectSame(sale(46), [entry(ago(45), latte()), entry(ago(20), latte())], 9_000);
  });

  it('saat ne olursa olsun: seçimli üründe kuruş yuvarlaması kalem kalemdir', async () => {
    await promo({ itemIds: [id.latte], effectValue: 1111 });
    const orta = () => add(id.latte, 1, { options: [{ optionId: buyuk }] });
    await expectSame(sale(6), [entry(ago(5), orta()), entry(ago(4), orta()), entry(ago(3), orta())]);
  });

  /** Kasa bu adisyonda kesintide nakit alır mı. */
  const payable = (own: any, k: Known) => !own.localPriceIssue && !requiresOnlinePrice(k.pricing, 'TAKEAWAY', own.lines, k.items, own.promotionsAt);

  it('kampanya bittikten sonra başlayan satışta kasa nakit alır ve sunucu aynı tutarla kapatır; bitişten önce eklenen ürün ya da son işlem varsa almaz', async () => {
    await between(60, 30, { itemIds: [id.cay] });
    await between(60, 25, { name: 'Sepet', scope: 'TICKET', effectValue: 1000 });
    const k = await known();
    const look = (queue: Entry[]) => payable(screens(sale(50), queue, k).own, k);
    const after = [entry(ago(20), add(id.cay)), entry(ago(15), add(id.tost))];
    expect(look(after)).toBe(true);
    await expectSame(sale(50), [...after, entry(ago(5), pay(12_000))], 12_000).then(({ server }) => expect(server.status).toBe('PAID'));
    // Aynı yalın ürün ilk kaleme katılır ve onun anını taşır.
    expect(look([entry(ago(40), add(id.cay)), entry(ago(10), add(id.cay))])).toBe(false);
    // Kalem kampanyası bitmiş, sepet kampanyası sürerken eklenmiş.
    expect(look([entry(ago(27), add(id.cay))])).toBe(false);
    expect(look([entry(ago(45), add(id.tost)), entry(ago(10), { type: 'SET_CUSTOMER', customer: '05321234567' })])).toBe(false);
  });

  it('ürün kuyrukta beklerken kampanya biter ve kurallar tazelenirse indirim ekrandan düşmez ya da ödeme kapanır', async () => {
    await promo({ name: 'Şarap', itemIds: [id.sarap] });
    await between(60, 30, { itemIds: [id.cay] });
    const base = sale(46);
    const queue = [entry(ago(45), add(id.cay))];
    const k = await known();
    const ops = (await W().get('/pos/terminal/ops').expect(200)).body;
    const pricing = { policy: ops.policy, autoPromotions: ops.autoPromotions };
    const own = screens(base, queue, { ...k, pricing }).own;
    await openOffline(base.id, new Date(base.openedAt));
    expect((await sync(base.id, 1, queue)).total).toBe(1_000);
    const { requiresOnlinePrice } = require(join(WEB, 'pages/pos/automaticPricing'));
    if (!own.localPriceIssue && !requiresOnlinePrice(pricing, 'TAKEAWAY', own.lines, k.items)) expect(own.total).toBe(1_000);
  });

  it('kira kesintide dolmuşsa: başka işlemden sonra azaltılan taslak kalem sunucuda da azalır, alınan nakit adisyonu kapatır', async () => {
    const t0 = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const base = (await cmd(W(), t0, add(id.cay, 2))).ticket;
    await db.query(`UPDATE pos_tickets SET lock_expires_at = (now() AT TIME ZONE 'UTC') - interval '1 hour' WHERE id = $1`, [t0.id]);
    expect(base.lines[0].sent).toBe(false);
    await expectSame(base, [entry(new Date(), add(id.tost)), entry(new Date(), { type: 'SET_QUANTITY', lineId: base.lines[0].id, quantity: 1 }), entry(new Date(), pay(12_000))], 12_000);
  });

  it('kısmi ödemeden sonra eklenen aynı yalın ürün ödenmiş kaleme katılmaz: adet değişince ekran ile sunucu aynı tutardadır', async () => {
    const [first, again] = [entry(ago(5), add(id.simit)), entry(ago(3), add(id.simit))];
    await expectSame(sale(6), [first, entry(ago(4), { ...pay(100), expectedRemaining: 333 }), again, entry(ago(2), { type: 'SET_QUANTITY', lineId: tmp(first), quantity: 3 })]);
  });

  it('iki kasa aynı adisyonda: öteki kasanın işlemi araya girince ilk kasanın azalttığı taslak kalem sunucuda da azalır', async () => {
    const base = sale(6);
    const [cay, tost] = [entry(ago(5), add(id.cay, 2)), entry(ago(4), add(id.tost))];
    const less = entry(ago(3), { type: 'SET_QUANTITY', lineId: tmp(cay), quantity: 1 });
    const own = screens(base, [cay, tost, less], await known()).own;
    expect(own.total).toBe(12_000);
    let t = await openOffline(base.id, new Date(base.openedAt));
    t = await sync(base.id, t.version, [cay]);
    const lineId = t.lines[0].id;
    t = (await relayOne(base.id, t.version, tost, new Map(), Date.parse(tost.createdAt))).ticket;
    t = await sync(base.id, t.version, [{ ...less, cmd: { ...less.cmd, lineId } }]);
    expect(t.total).toBe(own.total);
  });

  it('ikinci kasanın saati ileriyken seçimli iki ayrı ürün ana kasada tek kaleme düşmez: azaltılan adet sunucuda da azalır', async () => {
    const latte = () => add(id.latte, 1, { options: [{ optionId: buyuk }] });
    // İkinci kasa 3 dakika ileride. Ana kasa kendi saatiyle 10 dakika önce listeye bakar: iki kayıt da ona göre gelecektedir.
    const [a, b] = [entry(ago(8), latte()), entry(ago(7.5), latte())];
    const base = sale(20);
    const k = await known();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(ago(10).getTime());
    const shown = screens(base, [a, b], k).own;
    const less = entry(ago(10), { type: 'SET_QUANTITY', lineId: shown.lines[0].id, quantity: shown.lines[0].quantity === 2 ? 1 : 0 });
    const own = screens(base, [a, b, less], k).own;
    clock.mockRestore();
    expect(own.total).toBe(6_000);
    const t = await openOffline(base.id, new Date(base.openedAt));
    expect((await sync(base.id, t.version, [a, b, less])).total).toBe(own.total);
  });

  it('kasa saati 4 dakika ileri, kampanya gerçekte sürüyor: kasa bitti sayıp nakit almaz', async () => {
    await promo({ itemIds: [id.cay], startsAt: ago(60).toISOString(), endsAt: ago(-2).toISOString() });
    const k = await known();
    const base = sale(6);
    const queue = [entry(ago(-3), add(id.cay))];
    const clock = jest.spyOn(Date, 'now').mockReturnValue(ago(-4).getTime());
    const own = screens(base, queue, k).own;
    const open = payable(own, k);
    clock.mockRestore();
    const t = await openOffline(base.id, new Date(base.openedAt));
    const server = await sync(base.id, t.version, queue);
    expect(server.total).toBe(1_000);
    expect({ open, ekran: own.total }).toEqual({ open: false, ekran: 2_000 });
  });

  /** Kasanın saati `skew` dakika kayıkken ürün eklenir; ekran ve ödeme kararı o saatle, eşitleme gerçek saatle. */
  async function skewed(k: Known, skew: number, item = id.cay) {
    const at = Date.now() + skew * MIN;
    const base = local(randomUUID(), new Date(at - 1_000));
    const queue = [entry(new Date(at), add(item))];
    const clock = jest.spyOn(Date, 'now').mockReturnValue(at + 5_000);
    const own = screens(base, queue, k).own;
    const open = payable(own, k);
    clock.mockRestore();
    return { base, own, open, queue: [...queue, entry(new Date(at + 6_000), pay(own.total))] };
  }

  it('kasa saati kayık: ileri 5, geri 30 dakikaya kadar bitiş çevresinde alınan nakit sunucunun tutarıdır; bitmiş ya da hiç olmayan kampanya satışı durdurmaz', async () => {
    const { id: promoId } = await promo({ itemIds: [id.cay], startsAt: ago(200).toISOString(), endsAt: ago(100).toISOString() });
    const k = await known();
    const rule = k.pricing.autoPromotions.items.find((p: any) => p.id === promoId);
    const seen: string[] = [];
    for (const scope of ['LINE', 'TICKET']) for (const skew of [5, 4, 1, 0, -1, -4, -5, -6, -30]) for (const end of [-40, -2, 0.5, 5]) {
      const endsAt = ago(-end).toISOString();
      await db.query(`UPDATE pos_promotions SET ends_at = $2::timestamp, scope = $3 WHERE id = $1`, [promoId, endsAt, scope]);
      Object.assign(rule, { endsAt, scope });
      const { base, own, open, queue } = await skewed(k, skew);
      const name = `${scope}, saat ${skew}, bitiş ${end}`;
      // Kasaya göre biteli 5 dakikayı geçtiyse satış serbesttir; geçmediyse bağlantı istenir.
      expect({ name, open }).toEqual({ name, open: skew - end > 5 });
      if (!open) continue;
      const t = await openOffline(base.id, new Date(base.openedAt));
      const server = await sync(base.id, t.version, queue);
      expect({ name, total: server.total, status: server.status }).toEqual({ name, total: own.total, status: 'PAID' });
      seen.push(name);
    }
    expect(seen.length).toBeGreaterThan(15);
    // Kampanya sürüyor ama başka ürünü kapsıyor: sıradan nakit satış her saatte açıktır.
    await db.query(`UPDATE pos_promotions SET ends_at = $2::timestamp, scope = 'LINE' WHERE id = $1`, [promoId, ago(-60).toISOString()]);
    Object.assign(rule, { endsAt: ago(-60).toISOString(), scope: 'LINE' });
    for (const skew of [30, 0, -30]) {
      const { base, open, queue } = await skewed(k, skew, id.tost);
      expect({ skew, open }).toEqual({ skew, open: true });
      const t = await openOffline(base.id, new Date(base.openedAt));
      expect(await sync(base.id, t.version, queue)).toMatchObject({ total: 10_000, status: 'PAID' });
    }
  });

  it('gece yarısını aşan mutlu saat, İstanbul dışında bir şubede: 23:00–01:00 dünün programıdır; tutarlar aynı, kesintide ödeme kapalı', async () => {
    const before = (await db.query(`SELECT timezone FROM branches WHERE id = $1`, [A.branchId])).rows[0];
    // Yerel saati 01:00–01:59 olan dilim; `one` yerel 01:00'dir.
    const one = Math.floor(Date.now() / (60 * MIN)) * 60 * MIN;
    const h = new Date(one).getUTCHours();
    const offset = h <= 13 ? 1 - h : 25 - h;
    const z = offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
    const at = (minutes: number) => new Date(one + minutes * MIN);
    await db.query(`UPDATE branches SET timezone = $2 WHERE id = $1`, [A.branchId, z]);
    try {
      const yesterday = new Date(one + offset * 60 * MIN - 24 * 60 * MIN).getUTCDay() || 7;
      const rule = { weekdays: [yesterday], dailyStart: '23:00', dailyEnd: '01:00' };
      await promo({ itemIds: [id.cay], ...rule });
      // 22:59, 23:00, 00:59, 01:00: ortadaki ikisi indirimli.
      const queue = [-121, -120, -1, 0].map((m) => entry(at(m), add(id.cay, 1, { note: `${m}` })));
      const { own } = await expectSame(local(randomUUID(), at(-122)), queue, 6_000);
      expect(own.lines.map((l: any) => l.netTotal)).toEqual([2_000, 1_000, 1_000, 2_000]);
      expect(payable(own, await known())).toBe(false);
      await promo({ name: 'Sepet', scope: 'TICKET', effectValue: 1000, itemIds: [id.tost], ...rule });
      await expectSame(local(randomUUID(), at(-122)), [entry(at(-121), add(id.tost)), entry(at(-1), add(id.simit))], 9_333);
      await expectSame(local(randomUUID(), at(-122)), [entry(at(-1), add(id.tost)), entry(at(0), add(id.simit))], 10_333);
    } finally {
      await db.query(`UPDATE branches SET timezone = $2 WHERE id = $1`, [A.branchId, before.timezone]);
    }
  });

  it('menü, seçimli ürün, ikram, elle indirim ve servis bedeli bir arada: kesintide alınan nakit adisyonu kapatır', async () => {
    const slot = async (name: string, items: object[]) => (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name, items }).expect(201)).body.id;
    const menu = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Menü', price: 9_999, taxRateBp: 1000, menuCategoryId: id.yemek, kind: 'SET' }).expect(201)).body.id;
    const slots = [await slot('Ana', [{ menuItemId: id.tost, isDefault: true }]), await slot('İçecek', [{ menuItemId: id.sarap, isDefault: true, priceDelta: 555 }])];
    await api(A).put(`/pos/menu/items/${menu}/set-slots`).send({ slots: slots.map((slotId) => ({ slotId })) }).expect(200);
    const policy = (serviceChargeType: string, serviceChargeValue: number) => api(A).put('/pos/ops/policy')
      .send({ businessId: A.businessId, serviceChargeType, serviceChargeValue, serviceChargeAuto: true, serviceChargeOrderTypes: ['TAKEAWAY'], allowedDiscountRates: [], onlyDefinedDiscounts: false }).expect(200);
    await policy('PERCENT', 1250);
    try {
      // Süresiz kampanya hesaba girer; biten kampanya ödemeyi durdurmaz.
      await promo({ itemIds: [id.latte, id.simit, menu], effectValue: 1111 });
      await between(200, 100, { name: 'Bitti' });
      let t = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
      for (const c of [add(id.cay), add(id.sarap, 3), add(id.simit)]) t = (await cmd(W(), t, c)).ticket;
      const line = (menuItemId: string) => t.lines.find((l: any) => l.menuItemId === menuItemId).id;
      t = (await cmd(W(), t, { type: 'TREAT', lineId: line(id.cay), reason: 'İşletme ikramı' })).ticket;
      t = (await cmd(W(), t, { type: 'DISCOUNT', lineId: line(id.sarap), discountType: 'PERCENT', discountValue: 1111, reason: 'Sadık müşteri' })).ticket;
      t = (await cmd(W(), t, { type: 'DISCOUNT', discountType: 'AMOUNT', discountValue: 777, reason: 'Sadık müşteri' })).ticket;
      expect(t).toMatchObject({ serviceCharge: { type: 'PERCENT' }, discount: { amount: 777 } });
      const base = (await W().get(`/pos/tickets/${t.id}`).expect(200)).body;
      const big = { options: [{ optionId: buyuk }] };
      const now = new Date();
      const queue = [entry(now, add(menu, 3)), entry(now, add(id.latte, 1, big)), entry(now, add(id.latte, 1, big)), entry(now, { type: 'ADD_ITEM', menuItemId: id.latte, units: [big, big] }), entry(now, add(id.simit, 2)), entry(now, add(id.cay)), entry(now, add(id.sarap))];
      const k = await known();
      const { own } = screens(base, queue, k);
      expect(payable(own, k)).toBe(true);
      const server = await sync(base.id, base.version, [...queue, entry(now, pay(own.total))]);
      expect(server).toMatchObject({ status: 'PAID', total: own.total, promoTotal: own.promoTotal, discountTotal: own.discountTotal, serviceChargeTotal: own.serviceChargeTotal });
      expect(server.promoTotal).toBeGreaterThan(0);
      expect(server.lines).toHaveLength(9);
    } finally {
      await policy('NONE', 0);
    }
  });

  it('iki kısmi ödemeden sonra aynı ürün: her ödemeden sonraki ekleme ayrı kalemdir, son ödeme adisyonu kapatır', async () => {
    await between(200, 100, { itemIds: [id.simit] });
    const k = await known();
    const simit = () => entry(ago(5), add(id.simit));
    const [first, again, last] = [simit(), simit(), simit()];
    const part = (left: number) => entry(ago(5), { ...pay(100), expectedRemaining: left });
    // Bütün işlemler aynı milisaniyededir; sırayı saat değil kuyruk belirler.
    const at = first.createdAt;
    const queue = [first, part(333), again, entry(ago(5), { type: 'SET_QUANTITY', lineId: tmp(again), quantity: 3 }), part(1_232), last].map((e) => ({ ...e, createdAt: at }));
    const base = local(randomUUID(), new Date(at));
    const { own } = screens(base, queue, k);
    expect(own.lines.map((l: any) => l.quantity)).toEqual([1, 3, 1]);
    expect(own).toMatchObject({ total: 1_665, remaining: 1_465 });
    expect(payable(own, k)).toBe(true);
    const { server } = await expectSame(base, [...queue, { ...entry(ago(5), pay(1_465)), createdAt: at }], 1_665);
    expect(server).toMatchObject({ status: 'PAID', remaining: 0 });
  });

  it('kesintide eklenen kalemin seçimi, notu ve tartısı düzenlenince: ekrandaki tutar sunucunundur', async () => {
    const kg = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Peynir', price: 33_333, taxRateBp: 100, menuCategoryId: id.yemek, saleUnit: 'KG' }).expect(201)).body.id;
    await promo({ itemIds: [id.latte, kg], effectValue: 1111 });
    const orta = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups.flatMap((g: any) => g.options).find((o: any) => o.name === 'Orta').id;
    const [latte, cay, peynir] = [entry(ago(9), add(id.latte, 1, { options: [{ optionId: buyuk }] })), entry(ago(8), add(id.cay, 1, { note: 'Açık' })), entry(ago(7), add(kg, 0.333))];
    const base = sale(10);
    const queue = [
      latte, cay, peynir, entry(ago(6), add(id.cay)),
      entry(ago(5), { type: 'UPDATE_LINE', lineId: tmp(latte), options: [{ optionId: orta }], quantity: 3, note: 'Köpüksüz' }),
      entry(ago(4), { type: 'SET_QUANTITY', lineId: tmp(peynir), quantity: 0.125 }),
      // Notu silinen çay yalın sayılır: sonraki çay ilk uygun kaleme katılır.
      entry(ago(3), { type: 'SET_NOTE', lineId: tmp(cay), note: null }), entry(ago(2), add(id.cay)),
    ];
    const k = await known();
    const own = screens(base, queue, k).own;
    // Latte 150,00 − 16,67; peynir 41,67 − 4,63; çay 2 × 20,00 + 20,00.
    expect(own.total).toBe(13_333 + 3_704 + 6_000);
    expect(own.lines.map((l: any) => l.quantity)).toEqual([3, 2, 0.125, 1]);
    expect(payable(own, k)).toBe(true);
    const t = await openOffline(base.id, new Date(base.openedAt));
    const server = await sync(base.id, t.version, [...queue, entry(ago(1), pay(own.total))]);
    expect(money(server)).toEqual(money(own));
    expect(server.status).toBe('PAID');
    expect(server.lines.map((l: any) => l.quantity)).toEqual([3, 2, 0.125, 1]);
  });

  it('KIRMIZI · kasa saati 30 dakika ileri, kampanya gerçekte sürüyor: kasa nakit almamalı ya da sunucu aynı tutarı bulmalı', async () => {
    await promo({ itemIds: [id.cay], startsAt: ago(60).toISOString(), endsAt: ago(-3).toISOString() });
    const { base, own, open, queue } = await skewed(await known(), 30);
    const t = await openOffline(base.id, new Date(base.openedAt));
    const server = await sync(base.id, t.version, queue.slice(0, 1));
    if (open) expect({ ekran: own.total }).toEqual({ ekran: server.total });
  });

  it('KIRMIZI · tek eklemede aynı seçim ve aynı not iki adette: ekranda tek kalem, sunucuda iki; adet değişince tutar ayrılır', async () => {
    const unit = { options: [{ optionId: buyuk }], note: 'Az' };
    const both = entry(ago(5), { type: 'ADD_ITEM', menuItemId: id.latte, units: [unit, unit] });
    const base = sale(6);
    const k = await known();
    const line = screens(base, [both], k).own.lines[0];
    const less = entry(ago(4), { type: 'SET_QUANTITY', lineId: line.id, quantity: 1 });
    const own = screens(base, [both, less], k).own;
    expect(payable(own, k)).toBe(true);
    const t = await openOffline(base.id, new Date(base.openedAt));
    const after = await sync(base.id, t.version, [both]);
    const server = await sync(base.id, after.version, [{ ...less, cmd: { ...less.cmd, lineId: after.lines[0].id } }]);
    expect({ ekran: own.total }).toEqual({ ekran: server.total });
  });

  it('KIRMIZI · aynı notlu iki adet, süresiz yüzde kampanyada adet değişmeden de kuruş ayrılır', async () => {
    await promo({ itemIds: [id.latte], effectValue: 1111 });
    // 60,00 × %11,11 = 6,67; 120,00 × %11,11 = 13,33.
    const unit = { options: [{ optionId: buyuk }], note: 'Az' };
    await expectSame(sale(6), [entry(ago(5), { type: 'ADD_ITEM', menuItemId: id.latte, units: [unit, unit] })]);
  });

  it('KIRMIZI · taslak kalemli adisyonun kısmi ödemesi ana kasada kuyrukta: ikinci kasanın eklediği aynı ürün ödenmiş kaleme katılmaz', async () => {
    const t0 = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const base = (await cmd(W(), t0, add(id.simit))).ticket;
    const paid = entry(new Date(), { ...pay(100), expectedRemaining: 333 });
    const k = await known();
    const seen = fromHubTicket(wire(screens(base, [paid], k).hub));
    const show = (q: Entry[]) => applyOptimistic(seen, q.map((e) => ({ ...e, queued: true, outbox: true })), k.items, k.groups, k.pricing);
    const again = entry(new Date(), add(id.simit));
    const more = entry(new Date(), { type: 'SET_QUANTITY', lineId: show([again]).lines.at(-1).id, quantity: 3 });
    const other = show([again, more]);
    expect(payable(other, k)).toBe(true);
    const server = await sync(base.id, base.version, [paid, again, more]);
    expect({ ikinciKasa: other.total }).toEqual({ ikinciKasa: server.total });
  });

  it('KIRMIZI · ana kasada bekleyen yalın ürüne ikinci kasa aynısını ekleyip adedini değiştirir: ekrandaki adet sunucudakidir', async () => {
    const [first, again] = [entry(ago(5), add(id.simit)), entry(ago(3), add(id.simit))];
    const base = sale(6);
    const k = await known();
    const seen = fromHubTicket(wire(screens(base, [first], k).hub));
    const show = (q: Entry[]) => applyOptimistic(seen, q.map((e) => ({ ...e, queued: true, outbox: true })), k.items, k.groups, k.pricing);
    const more = entry(ago(2), { type: 'SET_QUANTITY', lineId: show([again]).lines.at(-1).id, quantity: 3 });
    const other = show([again, more]);
    expect(payable(other, k)).toBe(true);
    const t = await openOffline(base.id, new Date(base.openedAt));
    const server = await sync(base.id, t.version, [first, again, more]);
    expect({ ikinciKasa: other.total }).toEqual({ ikinciKasa: server.total });
  });

  it('KIRMIZI · kesintide eklenen menünün bileşen KDV oranları: toplam aynı, KDV sunucudan farklı', async () => {
    const slot = async (name: string, items: object[]) => (await api(A).post('/pos/set-slots').send({ businessId: A.businessId, name, items }).expect(201)).body.id;
    const menu = (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name: 'Menü', price: 12_000, taxRateBp: 1000, menuCategoryId: id.yemek, kind: 'SET' }).expect(201)).body.id;
    const slots = [await slot('Ana', [{ menuItemId: id.tost, isDefault: true }]), await slot('İçecek', [{ menuItemId: id.sarap, isDefault: true }])];
    await api(A).put(`/pos/menu/items/${menu}/set-slots`).send({ slots: slots.map((slotId) => ({ slotId })) }).expect(200);
    await expectSame(sale(6), [entry(ago(5), add(menu))], 12_000);
  });

  it('KIRMIZI · açık fiyatlı ürün notla ya da seçimle eklenir: ekran girilen fiyatı değil menü fiyatını alır', async () => {
    const make = async (name: string) => (await api(A).post('/pos/menu/items').send({ businessId: A.businessId, name, price: 10_000, taxRateBp: 1000, menuCategoryId: id.yemek, openPrice: true }).expect(201)).body.id;
    const [o, o2] = [await make('Günün yemeği'), await make('Seçimli açık')];
    const groups = (await api(A).get('/pos/option-groups').query({ businessId: A.businessId }).expect(200)).body.groups;
    await api(A).put(`/pos/menu/items/${o2}/option-groups`).send({ groupIds: [groups.find((g: any) => g.name === 'Boy').id] }).expect(200);
    const big = { options: [{ optionId: buyuk }] };
    const cmds: Record<string, Cmd> = {
      yalın: add(o, 1, { unitPrice: 7_000 }), notlu: add(o, 1, { unitPrice: 7_000, note: 'Az' }), seçimli: add(o2, 1, { unitPrice: 7_000, ...big }),
      dağıtılmış: { type: 'ADD_ITEM', menuItemId: o2, unitPrice: 7_000, units: [big, { ...big, note: 'Az' }] },
    };
    const [ekran, sunucu]: Record<string, number>[] = [{}, {}];
    for (const [name, c] of Object.entries(cmds)) {
      const base = sale(6);
      const queue = [entry(ago(5), c)];
      const k = await known();
      const own = screens(base, queue, k).own;
      expect(payable(own, k)).toBe(true);
      const t = await openOffline(base.id, new Date(base.openedAt));
      ekran[name] = own.total;
      sunucu[name] = (await sync(base.id, t.version, queue)).total;
    }
    expect(ekran).toEqual(sunucu);
  });

  it('KIRMIZI · kesinti sürerken açılan süresiz kampanya, ondan önce alınmış siparişe de uygulanır; alınan nakit takılır', async () => {
    const base = sale(6);
    const queue = [entry(ago(5), add(id.cay))];
    const k = await known();
    const own = screens(base, queue, k).own;
    expect(payable(own, k)).toBe(true);
    await promo({ name: 'Yeni', itemIds: [id.cay] });
    const t = await openOffline(base.id, new Date(base.openedAt));
    expect({ sunucu: (await sync(base.id, t.version, queue)).total }).toEqual({ sunucu: own.total });
  });

  it('KIRMIZI · ana kasada kesintide eklenen kalemin seçimi değişir: ana kasanın tutarı bellidir ama ikinci kasa ödeme alamaz', async () => {
    const latte = entry(ago(5), add(id.latte, 1, { options: [{ optionId: buyuk }] }));
    const base = sale(6);
    const k = await known();
    const s = screens(base, [latte, entry(ago(4), { type: 'UPDATE_LINE', lineId: tmp(latte), options: [{ optionId: buyuk }], quantity: 2, note: null })], k);
    expect(s.own.total).toBe(12_000);
    expect(s.own.localPriceIssue).toBeUndefined();
    expect(s.second.localPriceIssue).toBeUndefined();
  });

  it('BİLGİ · 3 ve 4: ana kasaya ulaşılıyorsa ödeme ayırması yanlış tutarı reddeder', async () => {
    const { payStale } = require(join(WEB, 'pages/pos/offline/hub/server'));
    const k = await known();
    const check = (base: any, first: Entry) => {
      const seen = fromHubTicket(wire(screens(base, [first], k).hub));
      const show = (q: Entry[]) => applyOptimistic(seen, q.map((e) => ({ ...e, queued: true, outbox: true })), k.items, k.groups, k.pricing);
      const again = entry(ago(3), add(id.simit));
      const more = entry(ago(2), { type: 'SET_QUANTITY', lineId: show([again]).lines.at(-1).id, quantity: 3 });
      const left = show([again, more]).remaining;
      const hub = hubView(base, [first, again, more].map((e) => ({ ...e, kind: 'COMMAND' })), () => undefined, k);
      return payStale({ ...pay(left), expectedRemaining: left }, hub);
    };
    const t0 = (await W().post('/pos/tickets').send({ clientOpId: randomUUID() }).expect(200)).body.ticket;
    const online = (await cmd(W(), t0, add(id.simit))).ticket;
    expect(check(online, entry(ago(4), { ...pay(100), expectedRemaining: 333 }))).toContain('Hesap değişmiş');
    expect(check(sale(6), entry(ago(5), add(id.simit)))).toContain('Hesap değişmiş');
  });
});
