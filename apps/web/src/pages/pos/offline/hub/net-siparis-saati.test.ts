/**
 * Sipariş saati (docs/pos-cevrimdisi.md §25): kesintide eklenen ürün eklendiği anın kampanyasını,
 * adisyon son işlemin anını kullanır; ödeme ve eşitleme anı hesaba girmez. Her tutar elle yazılıdır
 * ve sunucunun hesap dosyalarıyla karşılaştırılır; sınır dışı saatlerde ekran ile sunucunun ayrıldığı
 * yerler açıkça sınanır: orada ödeme kapalıdır. Gerçek sunucuyla karşılığı
 * `apps/api/test/pos-kesinti-ekran-tutari.e2e-spec.ts` dosyasındadır.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Ticket, TicketCommand } from '../../../../lib/pos';
import { requiresOnlinePrice } from '../../automaticPricing';
import { applyOptimistic } from '../../ticketModel';
import { fromHubTicket, hubView } from './adapt';
import { type AutoPromo, autoPromo, NO_SERVICE } from './fiyatOrnekleri';
import { amounts, items, type Op, opId, queue, type Row, rulesOf, seen, serverPrice, serverTicket, type Terms, tills } from './sunucuModeli';
import { cmdEntry, fakeHub, req } from './testkit';

/** Pazartesi 21 Aralık, İstanbul saati. */
const saat = (hhmm: string, day = 21) => new Date(`2026-12-${day}T${hhmm.length === 5 ? `${hhmm}:00` : hhmm}+03:00`).toISOString();
const sync = (at: string) => vi.setSystemTime(new Date(at));
beforeEach(() => void vi.useFakeTimers({ now: new Date(saat('18:30')), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const op = (at: string, cmd: TicketCommand): Op => ({ cmd, at });
const add = (at: string, menuItemId: string, quantity = 1, note?: string) => op(at, { type: 'ADD_ITEM', menuItemId, quantity, ...(note ? { note } : {}) });
const pay = (at: string, amount: number) => op(at, { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount, tendered: amount, expectedRemaining: amount });
const row = (id: string, item: string, at: string, over: Partial<Row> = {}): Row => ({ id, item, unit: items.get(item)!.price, qty: 1, tax: items.get(item)!.taxRateBp, at, sent: true, ...over });
/** Bugünün 17:00–18:00 penceresi: %50. */
const happy = [autoPromo({ effectValue: 5000, dailyStart: '17:00', dailyEnd: '18:00' })];
/** Aynı pencerede adisyona %10. */
const basket = [autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '18:00' })];

/** Dört ekran ve sunucu aynı tutarda. */
function same(rows: Row[], defs: AutoPromo[], ops: Op[], total: number, terms: Terms = {}, by?: (k: number) => boolean, timezone?: string) {
  const want = serverPrice(rows, terms, defs, ops, timezone);
  expect({ sunucu: want.price.total }).toEqual({ sunucu: total });
  const t = tills(serverTicket(rows, terms, defs, timezone), ops, rulesOf(defs, NO_SERVICE, timezone), by);
  expect(t.hub.ticket.net).toBe(total);
  expect(t.hub.ticket.promotionsAt ?? null).toBe(want.promotionsAt);
  for (const [name, view] of Object.entries({ own: t.own, second: t.second, secondOwn: t.secondOwn })) {
    expect(view.localPriceIssue, name).toBeUndefined();
    expect(seen(view), name).toEqual(amounts(want));
  }
  return t;
}
const closed = (defs: AutoPromo[], t: ReturnType<typeof tills>, orderType = 'DINE_IN') => requiresOnlinePrice(rulesOf(defs), orderType, t.own.lines, items);

describe('ürünün saati', () => {
  it('pencereden önce, içinde ve sonra eklenen ürünler tek adisyonda; sınır anları', () => {
    same([], happy, [add(saat('16:59:59'), 'tost'), add(saat('17:00:00'), 'cay'), add(saat('17:59:59'), 'sarap'), add(saat('18:00:00'), 'tost', 1, 'Ayrı')], 10_000 + 1_000 + serverPrice([], {}, [autoPromo({ effectValue: 5000 })], [add(saat('18:30'), 'sarap')]).price.total + 10_000);
  });

  it('eşitleme ne zaman yapılırsa yapılsın (12 saate kadar) tutar değişmez', () => {
    const ops = [add(saat('17:30'), 'tost'), add(saat('18:10'), 'cay')];
    for (const at of [saat('18:10'), saat('23:59'), saat('05:29', 22)]) {
      sync(at);
      same([], happy, ops, 7_000);
      same([], basket, ops, 12_000);
    }
  });

  it('adet pencereden sonra artırılır ya da azaltılırsa bütün adetler ilk siparişin saatindedir', () => {
    const ops = [add(saat('17:30'), 'cay'), op(saat('18:20'), { type: 'SET_QUANTITY', lineId: `tmp-${opId(0)}`, quantity: 4 })];
    same([], happy, ops, 4_000);
    same([], happy, [...ops, op(saat('18:25'), { type: 'SET_QUANTITY', lineId: `tmp-${opId(0)}`, quantity: 1 })], 1_000);
    // Sunucudaki gönderilmemiş kaleme sonradan eklenen aynı ürün de o kalemin saatindedir.
    same([row('C', 'cay', saat('17:30'), { sent: false })], happy, [add(saat('18:20'), 'cay')], 2_000);
    // Mutfağa gitmişse yeni kalemdir ve kendi saatindedir.
    same([row('C', 'cay', saat('17:30'))], happy, [add(saat('18:20'), 'cay')], 3_000);
  });
});

describe('adisyon kampanyasının saati', () => {
  it('son komut geçse indirim kalkar; önceki komutun geç gelmesi geri getirmez', () => {
    same([], basket, [add(saat('17:30'), 'tost')], 9_000);
    same([], basket, [add(saat('17:30'), 'tost'), op(saat('18:05'), { type: 'SET_CUSTOMER', customer: 'Ali' })], 10_000);
    same([], basket, [add(saat('18:05'), 'tost'), add(saat('17:30'), 'cay')], 12_000);
  });

  it('fiyatı değiştirmeyen tek işlem de hesap anını ilerletir: not ya da gönderim pencereden sonraysa indirim kalkar', () => {
    const tost = [row('T', 'tost', saat('17:30'), { sent: false })];
    for (const c of [{ type: 'UPDATE_LINE', lineId: 'T', note: 'Az pişmiş' }, { type: 'SEND' }] as TicketCommand[]) {
      same(tost, basket, [op(saat('17:50'), c)], 9_000);
      same(tost, basket, [op(saat('18:05'), c)], 10_000);
    }
  });

  it('ödeme pencereden sonra sırada bekler: ne ödeme ne eşitleme anı indirimi değiştirir', () => {
    sync(saat('22:00'));
    const t = same([], basket, [add(saat('17:30'), 'tost'), pay(saat('18:20'), 4_000), pay(saat('18:40'), 5_000)], 9_000);
    expect(t.own).toMatchObject({ remaining: 0, promotionsAt: saat('17:30') });
    expect(t.hub.ticket).toMatchObject({ paid: 9_000, remaining: 0 });
    // Pencere ödemeden sonra açılsa da indirim gelmez.
    same([], basket, [add(saat('16:50'), 'tost'), pay(saat('17:30'), 10_000)], 10_000);
  });

  it('müşteri ve sipariş türü koşulu son hâle, saat son işleme göredir', () => {
    const member = [autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '18:00', requireCustomer: true })];
    const ops = (at: string) => [add(saat('17:10'), 'tost'), op(at, { type: 'SET_CUSTOMER', customer: 'Ali' })];
    for (const [at, total] of [[saat('17:50'), 9_000], [saat('18:10'), 10_000]] as const) {
      expect(serverPrice([], {}, member, ops(at)).price.total).toBe(total);
      expect(tills(serverTicket([], {}, member), ops(at), rulesOf(member)).own).toMatchObject({ total });
    }
    const takeaway = [autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '18:00', orderTypes: ['TAKEAWAY'] })];
    same([], takeaway, [add(saat('17:10'), 'tost')], 10_000);
    same([], takeaway, [add(saat('17:10'), 'tost')], 9_000, { orderType: 'TAKEAWAY' });
  });
});

describe('iki kasa', () => {
  it('saatleri farklı iki kasanın işlemleri: her ürün eklendiği cihazın saatinde, adisyon geç olanında', () => {
    // Ana kasanın saati 3 dakika ileridedir; ikinci kasa sonra ekler ama saati daha geridedir.
    const ops = [add(saat('18:01:00'), 'tost'), add(saat('17:59:30'), 'cay')];
    same([], happy, ops, 11_000, {}, (k) => k === 1);
    same([], basket, ops, 12_000, {}, (k) => k === 1);
    same([], basket, [add(saat('17:59:59'), 'tost'), add(saat('17:58'), 'cay')], 10_800, {}, (k) => k === 1);
  });

  it('ana kasa ikinci kasanın saatini saniyesiyle kuyruğa yazar; kendi alış anını ayrı tutar', async () => {
    const h = fakeHub({ clock: { t: Date.parse(saat('18:02:07')) } });
    h.tickets.set('a', { ticket: { id: 'a', tableId: null, label: 'A', version: 1, lines: [], total: 0, lockedBy: null }, open: true, lines: [] });
    const at = '2026-12-21T14:59:59.417Z';
    const { body } = await h.server.command(req(cmdEntry('a', { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 1 }, { createdAt: at, origin: { terminalId: 'kasa-2', deviceTime: at } })));
    expect(body).toMatchObject({ result: 'accepted' });
    expect(h.queue[0]).toMatchObject({ createdAt: at, origin: { deviceTime: at, hubAt: Date.parse(saat('18:02:07')) } });
  });

  it('yayından okunan adisyonda yeniden bağlanma yeni bir an yazmaz', () => {
    const ops = [add(saat('17:30'), 'tost')];
    const t = tills(serverTicket([], {}, basket), ops, rulesOf(basket));
    sync(saat('19:00'));
    const again = applyOptimistic(fromHubTicket(JSON.parse(JSON.stringify(t.hub.ticket))), [], items, new Map(), rulesOf(basket))!;
    expect(again).toMatchObject({ total: 9_000, promotionsAt: saat('17:30') });
    expect(again.lines[0].orderedAt).toBe(saat('17:30'));
  });
});

describe('saati bilinmeyen ya da sınırın dışındaki kayıtlar', () => {
  it('saati olmayan eski kuyruk kaydı: saatli kampanya varken tutar doğrulanmaz, yoksa hesap sürer', () => {
    const view = (createdAt: string | undefined, defs: AutoPromo[]) => applyOptimistic(serverTicket([], {}, defs), [{ opId: opId(0), cmd: add('', 'tost').cmd, createdAt, queued: true, outbox: true }], items, new Map(), rulesOf(defs))!;
    for (const bad of [undefined, '', 'dün']) expect(view(bad, happy).localPriceIssue).toBe('INCOMPLETE');
    for (const none of [undefined, '']) {
      const v = view(none, [autoPromo({ effectValue: 5000 })]);
      expect(v.localPriceIssue).toBeUndefined();
      expect(v.total).toBe(5_000);
    }
    // Ürün eklemeyen saatsiz komut da son hesap anını belirsiz bırakır.
    const base = serverTicket([row('T', 'tost', saat('17:30'))], {}, basket);
    const named = applyOptimistic(base, [{ opId: opId(0), cmd: { type: 'SET_CUSTOMER', customer: 'Ali' }, queued: true, outbox: true }], items, new Map(), rulesOf(basket))!;
    expect(base.total).toBe(9_000);
    expect(named.localPriceIssue).toBe('INCOMPLETE');
    // Okunamayan saat hiçbir kampanyada tahmin edilmez.
    expect(view('dün', [autoPromo({ effectValue: 5000 })]).localPriceIssue).toBe('INCOMPLETE');
    expect(view(saat('17:30'), happy)).toMatchObject({ total: 5_000 });
  });

  it('eski sunucunun kaleminde sipariş saati yoksa eklenme anı kullanılır', () => {
    const base = serverTicket([row('T', 'tost', saat('17:30'))], {}, happy);
    const old = { ...base, lines: base.lines.map(({ orderedAt: _, ...l }) => l) } as Ticket;
    expect(applyOptimistic(old, [{ ...add(saat('18:10'), 'cay'), opId: opId(0), createdAt: saat('18:10'), queued: true }], items, new Map(), rulesOf(happy))!.total).toBe(7_000);
  });

  it('biten kampanya listeden düştü, liste boş: indirimli kalem varken hiçbir kasa tutar göstermez', () => {
    const base = serverTicket([row('T', 'tost', saat('17:30'))], {}, [autoPromo({ effectValue: 5000, endsAt: saat('18:00') })]);
    expect(base.total).toBe(5_000);
    const t = tills(base, [add(saat('18:20'), 'cay')], rulesOf([]));
    expect([t.own, t.second, t.secondOwn].map((v) => v.localPriceIssue)).toEqual(['INCOMPLETE', 'INCOMPLETE', 'INCOMPLETE']);
    expect(t.hub.ticket).not.toHaveProperty('net');
  });

  // Sunucu bu saatleri kendi saatiyle değiştirir; kasa aynı sınırı uygular. Ödeme yine kapalıdır.
  it.each([
    ['12 saatten eski', saat('05:31', 22), saat('17:30'), 10_000],
    ['kasa saati 10 dakika ileride', saat('17:55'), saat('18:05'), 5_000],
    ['adisyonun açılışından 10 dakika geride', saat('18:05'), saat('17:55'), 10_000],
  ])('%s: sunucu ve ekran eşitleme saatini kullanır, ödeme açılmaz', (_, server, device, cloud) => {
    sync(server);
    const terms = { openedAt: Date.parse(device) < Date.parse(server) && Date.parse(server) - Date.parse(device) < 3_600_000 ? server : device };
    const ops = [add(device, 'tost')];
    expect(serverPrice([], terms, happy, ops).price.total).toBe(cloud);
    const t = tills(serverTicket([], terms, happy), ops, rulesOf(happy));
    expect([t.own.total, t.hub.ticket.net, t.second.total, t.secondOwn.total]).toEqual([cloud, cloud, cloud, cloud]);
    expect(closed(happy, t)).toBe(true);
  });

  it('küçük saat farkı (5 dakikaya kadar): geride olan kabul edilir, ileride olan sunucunun anına çekilir', () => {
    sync(saat('18:02'));
    same([], happy, [add(saat('17:58'), 'tost')], 5_000, { openedAt: saat('18:01') });
    sync(saat('17:58'));
    expect(serverPrice([], {}, happy, [add(saat('18:02'), 'tost')]).price.total).toBe(5_000);
  });
});

describe('biten kampanyadan sonra tahsilat', () => {
  // Kampanya 18:00:00'da bitti (o an dahil); şimdi 18:30.
  const line = (over: Partial<AutoPromo> = {}) => [autoPromo({ effectValue: 5000, endsAt: saat('18:00'), ...over })];
  const ticket = (over: Partial<AutoPromo> = {}) => line({ scope: 'TICKET', ...over });
  const blocked = (defs: AutoPromo[], ops: Op[], rows: Row[] = []) => {
    const t = tills(serverTicket(rows, { openedAt: saat('17:00') }, defs), ops, rulesOf(defs));
    const ask = (lines: Parameters<typeof requiresOnlinePrice>[2], at?: string | null) => requiresOnlinePrice(rulesOf(defs), 'DINE_IN', lines, items, at);
    const all = [ask(t.own.lines, t.own.promotionsAt), ask(t.hub.ticket.lines, t.hub.ticket.promotionsAt), ask(t.second.lines, t.second.promotionsAt)];
    expect(new Set(all).size).toBe(1);
    return all[0];
  };

  it.each([['18:00:00', true], ['18:00:01', false], ['17:59:59', true]])('ürün %s: ödeme kapalı mı %s', (at, closed) => {
    expect(blocked(line(), [add(saat(at), 'tost')])).toBe(closed);
    expect(blocked(ticket(), [add(saat(at), 'tost')])).toBe(closed);
  });

  it('bitişten önce eklenmiş tek ürün ödemeyi kapatır; sunucudaki kalem de sayılır', () => {
    expect(blocked(line(), [add(saat('18:10'), 'tost'), add(saat('17:50'), 'cay')])).toBe(true);
    expect(blocked(line(), [add(saat('18:10'), 'cay')], [row('T', 'tost', saat('17:50'))])).toBe(true);
    expect(blocked(line(), [add(saat('18:10'), 'cay')], [row('T', 'tost', saat('18:05'))])).toBe(false);
  });

  it('henüz bitmemiş ya da başka saatli kampanya varken istisna geçmez', () => {
    expect(blocked(line({ endsAt: saat('18:31') }), [add(saat('18:10'), 'tost')])).toBe(true);
    expect(blocked([...line(), ...happy], [add(saat('18:10'), 'tost')])).toBe(true);
  });

  it('kaydın kendi saati sınır dışıysa çekilen an bitişten sonraya düşse de ödeme açılmaz', () => {
    // Ürün 17:30'da kaydedildi, adisyon 18:20'de açılmış görünüyor: hesap anı şimdiye çekilir.
    const defs = line();
    const base = { ...serverTicket([], {}, defs), openedAt: saat('18:20') } as Ticket;
    for (const at of [saat('17:30'), saat('18:40')]) {
      const t = tills(base, [add(at, 'tost')], rulesOf(defs));
      for (const v of [t.own, t.second]) {
        expect(v.lines[0].orderedAt).toBe(saat('18:30'));
        expect(requiresOnlinePrice(rulesOf(defs), 'DINE_IN', v.lines, items, v.promotionsAt)).toBe(true);
      }
      expect(requiresOnlinePrice(rulesOf(defs), 'DINE_IN', t.hub.ticket.lines, items, t.hub.ticket.promotionsAt)).toBe(true);
    }
  });

  it('adisyon kampanyasında hesap anı bilinmiyor ya da bitişten önceyse ödeme kapalıdır; saati olmayan kalemde de', () => {
    const l = [{ menuItemId: 'tost', quantity: 1, total: 10_000, orderedAt: saat('18:10'), createdAt: saat('18:10') }];
    const ask = (defs: AutoPromo[], lines: typeof l | { orderedAt?: string }[], at?: string | null) => requiresOnlinePrice(rulesOf(defs), 'DINE_IN', lines as typeof l, items, at);
    expect(ask(ticket(), l, saat('18:10'))).toBe(false);
    for (const at of [undefined, null, 'dün', saat('17:50'), saat('18:00'), saat('18:31')]) expect(ask(ticket(), l, at)).toBe(true);
    expect(ask(line(), l)).toBe(false);
    expect(ask(line(), [{ ...l[0], orderedAt: undefined }])).toBe(true);
    expect(ask(line(), [{ ...l[0], incomplete: true } as never])).toBe(true);
  });
});

describe('açılış ve 12 saat sınırı', () => {
  const ops = [add(saat('17:30'), 'tost')];
  const view = (base: Ticket, list: Op[] = ops) => tills(base, list, rulesOf(happy));
  const totals = (t: ReturnType<typeof tills>) => [t.own.total, t.hub.ticket.net, t.second.total, t.secondOwn.total];
  const base = (over: Partial<Ticket>) => ({ ...serverTicket([], {}, happy), openedAt: saat('18:29'), ...over }) as Ticket;

  it('kesintide açılmış adisyonda alt sınır cihazdaki açılıştır; çevrimiçi açılmışta sunucunun açılışıdır', () => {
    // Açılış eşitlendi (sunucu saati 18:29), ürünler hâlâ kuyrukta.
    expect(totals(view(base({ offline: true, clientOpenedAt: saat('17:25') })))).toEqual([5_000, 5_000, 5_000, 5_000]);
    // Çevrimiçi açılmışta cihazın beyanı alt sınırı geri çekemez.
    expect(totals(view(base({ offline: false, clientOpenedAt: saat('17:25') })))).toEqual([10_000, 10_000, 10_000, 10_000]);
    expect(totals(view(base({ offline: true, clientOpenedAt: null })))).toEqual([10_000, 10_000, 10_000, 10_000]);
  });

  it.each([['açılıştan tam 5 dakika önce', '18:04:59', 5_000], ['bir saniye daha önce', '18:05:00', 10_000]])('%s', (_, opened, total) => {
    const list = [add(saat('17:59:59'), 'tost')];
    expect(serverPrice([], { openedAt: saat(opened) }, happy, list).price.total).toBe(total);
    expect(totals(view(base({ openedAt: saat(opened) }), list))).toEqual([total, total, total, total]);
  });

  it.each([['tam 12 saat', '05:30:00', 5_000], ['12 saati bir saniye geçince', '05:30:01', 10_000]])('%s', (_, now, total) => {
    sync(saat(now, 22));
    expect(serverPrice([], {}, happy, ops).price.total).toBe(total);
    expect(totals(view(base({ openedAt: saat('17:30') })))).toEqual([total, total, total, total]);
  });

  it('ödenmiş fiş 12 saatten sonra eşitlenmeyi beklerken hiçbir kasada yeniden açılmaz; tutarı ve anları sabittir', () => {
    const list = [add(saat('17:30'), 'tost'), add(saat('17:50'), 'cay'), pay(saat('18:20'), 6_000)];
    for (const now of [saat('18:20'), saat('06:21', 22), saat('18:30', 23)]) {
      sync(now);
      const t = view(base({ openedAt: saat('17:29') }), list);
      expect(totals(t)).toEqual([6_000, 6_000, 6_000, 6_000]);
      expect(t.own).toMatchObject({ remaining: 0, promotionsAt: saat('17:50') });
      expect(t.secondOwn).toMatchObject({ remaining: 0 });
      expect(t.hub.ticket).toMatchObject({ paid: 6_000, remaining: 0, promotionsAt: saat('17:50') });
      expect(t.own.lines.map((l) => l.orderedAt)).toEqual([saat('17:30'), saat('17:50')]);
      expect(t.hub.ticket.lines.map((l) => l.orderedAt)).toEqual([saat('17:30'), saat('17:50')]);
      // Fişi kapatan kayıtta durum da kapalıdır.
      const closed = applyOptimistic(base({ openedAt: saat('17:29') }), list.map((o, k) => ({ cmd: o.cmd, createdAt: o.at, opId: opId(k), queued: true, outbox: true, closes: o.cmd.type === 'PAY' })), items, new Map(), rulesOf(happy))!;
      expect(closed).toMatchObject({ status: 'PAID', queuedClose: true, total: 6_000, closedAt: saat('18:20') });
    }
  });

  it('ana kasanın menüsünde olmayan ürün varken yayındaki anlar da aynı sınırlardadır, ödeme sonrası sabittir', () => {
    const some = new Map([...items].filter(([k]) => k !== 'cay'));
    const seenAt = (list: Op[]) => hubView(base({ openedAt: saat('17:29') }), queue(list), () => undefined, { items: some, groups: new Map(), pricing: rulesOf(happy) }).ticket;
    const list = [add(saat('17:30'), 'tost'), add(saat('17:40'), 'cay')];
    expect(seenAt(list).lines.map((l) => l.orderedAt)).toEqual([saat('17:30'), saat('17:40')]);
    expect(seenAt(list)).not.toHaveProperty('net');
    sync(saat('06:00', 22));
    expect(seenAt(list).lines.map((l) => l.orderedAt)).toEqual([saat('06:00', 22), saat('06:00', 22)]);
    expect(seenAt([...list, pay(saat('18:00'), 7_000)]).lines.map((l) => l.orderedAt)).toEqual([saat('17:30'), saat('17:40')]);
  });

  it('sınırın dışında kalan anın yerine geçen saat kuyruğa yazılmaz: kayıt özgün saatiyle gider', () => {
    sync(saat('05:31', 22));
    const list = [{ cmd: ops[0].cmd, createdAt: ops[0].at, opId: opId(0), queued: true, outbox: true }];
    applyOptimistic(base({}), list, items, new Map(), rulesOf(happy));
    expect(list[0].createdAt).toBe(saat('17:30'));
  });

  it('açılış anını yayınlamayan eski ana kasa: ikinci kasa kendi ürününde ya aynı tutarı gösterir ya durur', () => {
    const { promotionOpenedAt: _, ...old } = JSON.parse(JSON.stringify(view(base({ offline: true, clientOpenedAt: saat('17:25') }), []).hub.ticket)) as Record<string, unknown>;
    const v = applyOptimistic(fromHubTicket(old as never), [{ cmd: ops[0].cmd, createdAt: ops[0].at, opId: opId(0), queued: true, outbox: true }], items, new Map(), rulesOf(happy))!;
    expect(v.localPriceIssue ?? v.total).toEqual(v.localPriceIssue ? 'INCOMPLETE' : 5_000);
  });
});

describe('şubenin saat dilimi ve günü', () => {
  it('aynı an İstanbulda 17:30, Berlinde 15:30', () => {
    same([], happy, [add(saat('17:30'), 'tost')], 5_000);
    same([], happy, [add(saat('17:30'), 'tost')], 10_000, {}, undefined, 'Europe/Berlin');
  });

  it('gece yarısı: Pazartesi kampanyası Salı 00:00da biter; gece saatli olan başladığı günündür', () => {
    sync(saat('01:00', 22));
    const ops = [add(saat('23:59:59'), 'tost'), add(saat('00:00:00', 22), 'cay')];
    same([], [autoPromo({ effectValue: 5000, weekdays: [1] })], ops, 7_000);
    same([], [autoPromo({ effectValue: 5000, weekdays: [1], dailyStart: '22:00', dailyEnd: '02:00' })], ops, 6_000);
    same([], [autoPromo({ effectValue: 5000, weekdays: [2], dailyStart: '22:00', dailyEnd: '02:00' })], ops, 12_000);
    same([], [autoPromo({ effectValue: 5000, startsAt: saat('00:00', 22) })], ops, 11_000);
  });
});
