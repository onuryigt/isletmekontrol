import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TicketCommand } from '../../../../lib/pos';
import { autoPromo, NO_SERVICE } from './fiyatOrnekleri';
import { applyOptimistic } from '../../ticketModel';
import { fromHubTicket, hubView } from './adapt';
import type { HubTicket } from './protocol';
import { payStale } from './server';
import { amounts, groups, items, type Op, pending, type Row, rulesOf, serverPrice, serverTicket, type Terms, tills, wire } from './sunucuModeli';

/**
 * KIRMIZI: kesinti netinde kanıtlanmış, henüz düzeltilmemiş hatalar. Beklenen tutar
 * elle yazılıdır ve sunucunun kendi hesabıyla doğrulanır; yanlış olan kasanınkidir.
 */
const NOW = '2026-12-21T15:30:00.000Z'; // Pazartesi, İstanbul 18:30
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

const add = (menuItemId: string, at = NOW): Op => ({ at, cmd: { type: 'ADD_ITEM', menuItemId, quantity: 1 } });
const row = (id: string, item: string, over: Partial<Row> = {}): Row => ({ id, item, unit: items.get(item)!.price, qty: 1, tax: items.get(item)!.taxRateBp, at: NOW, sent: true, ...over });
const run = (rows: Row[], terms: Terms, defs: ReturnType<typeof autoPromo>[], ops: Op[]) =>
  ({ want: { ...amounts(serverPrice(rows, terms, defs, ops)), rows: serverPrice(rows, terms, defs, ops).rows }, t: tills(serverTicket(rows, terms, defs), ops, rulesOf(defs, NO_SERVICE)) });

describe('KIRMIZI · aynı ürün kesintide iki kez eklenince ana kasanın yayını', () => {
  // Sunucu ve satış ekranı ikinci simidi ilk kaleme ekler; yayın iki ayrı kalem hesaplar.
  it('kalem kampanyasında kuruş: 2 × 3,33 = 6,66, %50 = 3,33; yayın 1,67 + 1,67 düşmemeli', () => {
    const { want, t } = run([], {}, [autoPromo({ effectValue: 5000 })], [add('simit'), add('simit')]);
    expect(want.total).toBe(333);
    expect(t.own.total).toBe(333);
    expect.soft(t.hub.ticket.net).toBe(333);
    expect.soft(t.second.total).toBe(333);
    // Ürünleri ekleyen ikinci kasa ekranındaki tutarı alabilmeli.
    expect(t.secondOwn.total).toBe(333);
    expect.soft(payStale({ amount: 333, expectedRemaining: 333 }, t.hub)).toBeNull();
  });

  it('saatli kampanyada: 17:59 ve 18:01 çayları tek kalemdir, ikisi de ilk kalemin saatini korur (20,00)', () => {
    // İlk çay bağlantı varken 17:59'da eklendi, mutfağa gitmedi; ikincisi kesintide 18:01'de.
    const { want, t } = run([row('C', 'cay', { at: '2026-12-21T14:59:00.000Z', sent: false })], {}, [autoPromo({ effectValue: 5000, dailyStart: '17:00', dailyEnd: '18:00' })], [add('cay', '2026-12-21T15:01:00.000Z')]);
    expect(want.total).toBe(2_000);
    expect(t.own.total).toBe(2_000);
    expect.soft(t.hub.ticket.net).toBe(2_000);
    expect.soft(t.second.total).toBe(2_000);
  });
});

describe('KIRMIZI · kesintide alınan kısmi ödemeden sonra eklenen ürün', () => {
  it('ilk ödemede kampanya donar: 100,00 iken 20,00 ödendi, çay eklendi; 120,00 eşiği artık indirim getirmez', () => {
    const pay: Op = { at: NOW, cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 2_000, mode: 'AMOUNT', expectedRemaining: 10_000 } as TicketCommand };
    const defs = [autoPromo({ scope: 'TICKET', minSubtotal: 12_000 })];
    // Sunucu aynı sırayı işlerken ödemeli adisyonda kampanyayı yeniden değerlendirmez.
    expect(amounts(serverPrice([row('T', 'tost')], { paid: 2_000 }, defs, [add('cay')])).total).toBe(12_000);
    const t = tills(serverTicket([row('T', 'tost')], {}, defs), [pay, add('cay')], rulesOf(defs));
    // Kesin tutar ya da ödemenin durması kabul; eksik tutar göstermek değil.
    for (const [name, view] of Object.entries({ own: t.own, second: t.second, secondOwn: t.secondOwn })) {
      expect.soft(['durdu', 12_000], name).toContain(view.localPriceIssue ? 'durdu' : view.total);
    }
    expect.soft(['durdu', 12_000]).toContain(t.hub.ticket.priceIncomplete ? 'durdu' : t.hub.ticket.net);
  });
});

describe('KIRMIZI · ikinci kasa sipariş türünü bilmez', () => {
  it('paket adisyonuna kendi eklediği üründe gel-al kampanyası uygulanmaz: 120,00', () => {
    const { want, t } = run([row('T', 'tost')], { orderType: 'DELIVERY' }, [autoPromo({ scope: 'TICKET', orderTypes: ['TAKEAWAY'] })], [add('cay')]);
    expect(want.total).toBe(12_000);
    expect(t.hub.ticket.net).toBe(12_000);
    expect(['durdu', 12_000]).toContain(t.secondOwn.localPriceIssue ? 'durdu' : t.secondOwn.total);
  });
});

describe('KIRMIZI · seçenekli ve menülü kalemde KDV toplamı', () => {
  // Kasa üst kalemi tek satır sayar; sunucu her alt satırın KDV'sini kendi oranında ayrı yuvarlar.
  it('menü bileşeni kendi oranındadır: 200,00 (%10) + 100,00 (%20) + çay 20,00 (%10) → KDV 18,18 + 16,67 + 1,82', () => {
    const rows = [row('M', 'tost', { unit: 0, children: [{ kind: 'COMPONENT', name: 'Izgara', unit: 20_000, qty: 1, tax: 1000 }, { kind: 'COMPONENT', name: 'İçecek', unit: 10_000, qty: 1, tax: 2000 }] })];
    const { want, t } = run(rows, {}, [], [add('cay')]);
    expect(want).toMatchObject({ total: 32_000, taxTotal: 3_667 });
    expect.soft(t.own.taxTotal).toBe(3_667);
    expect.soft(t.hub.ticket.taxTotal).toBe(3_667);
    expect.soft(t.second.taxTotal).toBe(3_667);
    expect.soft(t.secondOwn.taxTotal).toBe(3_667);
  });
});

const send: Op = { at: NOW, cmd: { type: 'SEND', holdCourses: false } as TicketCommand };
const pay = (amount: number, expectedRemaining: number): Op => ({ at: NOW, cmd: { type: 'PAY', paymentMethodId: 'nakit', amount, mode: 'AMOUNT', expectedRemaining } as TicketCommand });
const customer = (value: string | null): Op => ({ at: NOW, cmd: { type: 'SET_CUSTOMER', customer: value } as TicketCommand });

describe('KIRMIZI · satış ekranının kalem birleştirmesi sunucudan farklı', () => {
  it('kesintide mutfağa giden kalemle yeni ürün birleşmez: 3,33 + 3,33, %50 → 1,66 + 1,66', () => {
    const { want, t } = run([], {}, [autoPromo({ effectValue: 5000 })], [add('simit'), send, add('simit')]);
    expect(want.total).toBe(332);
    expect(t.hub.ticket.net).toBe(332);
    expect(t.own.total).toBe(332);
  });

  it('saatli kampanyada mutfağa giden 17:50 çayının indirimi 18:10 çayına geçmez: 10,00 + 20,00', () => {
    const { want, t } = run([], {}, [autoPromo({ effectValue: 5000, dailyStart: '17:00', dailyEnd: '18:00' })], [add('cay', '2026-12-21T14:50:00.000Z'), send, add('cay', '2026-12-21T15:10:00.000Z')]);
    expect(want.total).toBe(3_000);
    expect(t.hub.ticket.net).toBe(3_000);
    expect(t.own.total).toBe(3_000);
  });

  it('tek eklemede dağıtılan aynı seçimler tek kalemdir: 2 × 77,77 = 155,54, %50 = 77,77', () => {
    // Kesintide ayrı ayrı eklenen seçimli ürün sunucuda ayrı kalemdir (§25); sunucunun sonucu aşağıdadır.
    const units = [{ options: [{ optionId: 'aci' }] }, { options: [{ optionId: 'aci' }] }];
    const { want, t } = run([], {}, [autoPromo({ effectValue: 5000 })], [{ at: NOW, cmd: { type: 'ADD_ITEM', menuItemId: 'durum', units } as TicketCommand }]);
    expect(want.rows.map((r) => r.qty)).toEqual([2]);
    expect(want.total).toBe(7_777);
    expect.soft(t.own.total).toBe(7_777);
    expect.soft(t.hub.ticket.net).toBe(7_777);
    const acili: Op = { at: NOW, cmd: { type: 'ADD_ITEM', menuItemId: 'durum', quantity: 1, options: [{ optionId: 'aci' }] } };
    expect(serverPrice([], {}, [autoPromo({ effectValue: 5000 })], [acili, acili]).price.total).toBe(7_776);
    // Ekran da ayrı komutları ayrı tutar: her birinin yarısı ayrı yuvarlanır.
    const second: Op = { ...acili, at: '2026-12-21T15:29:00.000Z' };
    const twice = run([], {}, [autoPromo({ effectValue: 5000 })], [second, acili]).t;
    expect([twice.own.total, twice.hub.ticket.net, twice.second.total, twice.secondOwn.total]).toEqual([7_776, 7_776, 7_776, 7_776]);
    expect(twice.own.lines.map((l) => l.quantity)).toEqual([1, 1]);
  });
});

describe('KIRMIZI · kesintide müşteri eklenince ya da kaldırılınca müşteriye özel kampanya', () => {
  const defs = [autoPromo({ scope: 'TICKET', requireCustomer: true })];
  it.each<[string, Terms, Op[], number]>([
    ['müşteri eklendi: 100,00 − 10,00', {}, [customer('05321112233')], 9_000],
    ['müşteri ve çay eklendi: 120,00 − 12,00', {}, [customer('05321112233'), add('cay')], 10_800],
    ['müşteri kaldırıldı, çay eklendi: 120,00', { customer: 'Ayşe' }, [customer(null), add('cay')], 12_000],
  ])('%s', (_, terms, ops, total) => {
    const { want, t } = run([row('T', 'tost')], terms, defs, ops);
    expect(want.total).toBe(total);
    // Kesin tutar ya da ödemenin durması kabul.
    expect.soft(['durdu', total]).toContain(t.own.localPriceIssue ? 'durdu' : t.own.total);
    expect.soft(['durdu', total]).toContain(t.hub.ticket.priceIncomplete ? 'durdu' : t.hub.ticket.net);
  });
});

describe('KIRMIZI · kesintide ödeme alındıktan sonra kampanyanın saati biter', () => {
  // 18:30'da tost 100,00 − 10,00 = 90,00; kampanya 19:00'da biter, ekran 19:01'de yeniden hesaplar.
  const rules = rulesOf([autoPromo({ scope: 'TICKET', dailyStart: '17:00', dailyEnd: '19:00' })]);
  const later = () => vi.setSystemTime(new Date('2026-12-21T16:01:00.000Z'));

  it('tamamı ödenen adisyon yeniden açılıp 10,00 daha istemez', () => {
    const ops = pending([add('tost'), pay(9_000, 9_000)]).map((p) => ({ ...p, closes: true }));
    const view = () => applyOptimistic(serverTicket([]), ops, items, groups, rules)!;
    expect(view()).toMatchObject({ status: 'PAID', total: 9_000, remaining: 0 });
    later();
    expect(view()).toMatchObject({ status: 'PAID', total: 9_000, remaining: 0 });
  });

  it('40,00 ödenmiş adisyonun kalanı 50,00 olarak durur', () => {
    const view = () => tills(serverTicket([]), [add('tost'), pay(4_000, 9_000)], rules);
    expect(view().own.remaining).toBe(5_000);
    later();
    const t = view();
    expect.soft(['durdu', 5_000]).toContain(t.own.localPriceIssue ? 'durdu' : t.own.remaining);
    expect.soft(['durdu', 5_000]).toContain(t.hub.ticket.priceIncomplete ? 'durdu' : t.hub.ticket.remaining);
  });
});

describe('KIRMIZI · ikinci kasa adisyonda elle seçilmiş kampanya olduğunu bilmez', () => {
  it('eklediği ürün ana kasaya ulaşmadan otomatik kampanyayla kesin tutar göstermez, durur', () => {
    const defs = [autoPromo({ scope: 'TICKET' })];
    // Elle seçilen kampanya 20,00 düşmüş; kasalar elle kampanyanın kuralını bilmez.
    const base = { ...serverTicket([row('T', 'tost')]), total: 8_000, remaining: 8_000, promoTotal: 2_000, selectedPromotionIds: ['elle'],
      promotions: [{ promotionId: 'elle', name: 'Elle', applied: true, mode: 'MANUAL', amount: 2_000, text: '' }] } as ReturnType<typeof serverTicket>;
    const ops = pending([add('cay')]);
    const sent = wire<HubTicket>(hubView(base, [], () => undefined, { items, groups, pricing: rulesOf(defs) }).ticket);
    expect(sent.net).toBe(8_000);
    expect(applyOptimistic(base, ops, items, groups, rulesOf(defs))!.localPriceIssue).toBe('INCOMPLETE');
    expect(applyOptimistic(fromHubTicket(sent), ops, items, groups, rulesOf(defs))!.localPriceIssue).toBe('INCOMPLETE');
  });
});
