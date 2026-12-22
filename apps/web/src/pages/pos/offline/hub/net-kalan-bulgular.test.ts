import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TicketCommand } from '../../../../lib/pos';
import { autoPromo, NO_SERVICE } from './fiyatOrnekleri';
import { payStale } from './server';
import { amounts, items, type Op, type Row, rulesOf, serverPrice, serverTicket, type Terms, tills } from './sunucuModeli';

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
  ({ want: amounts(serverPrice(rows, terms, defs, ops)), t: tills(serverTicket(rows, terms, defs), ops, rulesOf(defs, NO_SERVICE)) });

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
