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
});
