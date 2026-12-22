/**
 * Kesintide rastgele işlem dizileri: ürün, adet, silme, kişi, müşteri, mutfağa
 * gönderme, kısmi ödeme ve ödemeden sonra yeniden aynı ürünler. Beklenen tutar
 * sunucunun kendi motorundandır (`sunucuModeli`): kampanya ilk ödemede donar.
 * Her kasa ya kuruşu kuruşuna aynı kalanı gösterir ya da tutarı doğrulanmamış
 * sayar; yanlış bir tutarı kesin göstermez.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { hubRemaining } from './paymentBalance';
import { type AutoPromo, autoPromo } from './fiyatOrnekleri';
import { items, type Op, type Row, rulesOf, serverPrice, serverTicket, type Terms, tills } from './sunucuModeli';

const NOW = '2026-12-21T15:30:00.000Z';
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

function rastgele(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { sec: <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)], sans: (p: number) => next() < p, tam: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)) };
}
const ADLAR = ['tost', 'cay', 'simit', 'sarap'];

function ornek(seed: number) {
  const r = rastgele(seed);
  const rows: Row[] = ADLAR.filter(() => r.sans(0.4)).map((ad, i) => {
    const item = items.get(ad)!;
    return { id: `L${i}`, item: ad, unit: item.price, qty: r.tam(1, 4), tax: item.taxRateBp, at: NOW, sent: r.sans(0.6) };
  });
  const terms: Terms = {
    orderType: r.sec(['DINE_IN', 'TAKEAWAY']), guests: r.tam(1, 5),
    service: r.sec([null, null, { type: 'PERCENT', value: 1250 }, { type: 'PER_GUEST', value: 199 }] as const),
    ...(r.sans(0.3) ? { discount: { type: 'PERCENT', value: 1500, maxAmount: null } } : {}),
  };
  const defs: AutoPromo[] = Array.from({ length: r.tam(0, 2) }, (_, i) => autoPromo({
    id: `k${i}`, priority: i, stackable: r.sans(0.5), effectType: r.sec(['PERCENT', 'AMOUNT']), effectValue: r.sec([1000, 3333]), scope: r.sec(['LINE', 'TICKET']),
    itemIds: r.sans(0.4) ? [r.sec(ADLAR)] : [], minSubtotal: r.sans(0.6) ? r.sec([12_000, 25_000, 60_000]) : null,
    orderTypes: r.sans(0.2) ? ['TAKEAWAY'] : [], requireCustomer: r.sans(0.2),
  }));
  const duzenleme = (): Op => {
    const l = rows.length ? r.sec(rows) : null;
    const tur = r.sec(['EKLE', 'EKLE', 'EKLE', 'GONDER', 'ADET', 'SIL', 'KISI', 'MUSTERI']);
    if (tur === 'GONDER') return { at: NOW, cmd: { type: 'SEND' } as Op['cmd'] };
    if (tur === 'ADET' && l) return { at: NOW, cmd: { type: 'SET_QUANTITY', lineId: l.id, quantity: r.tam(1, 5) } };
    if (tur === 'SIL' && l) return { at: NOW, cmd: { type: 'REMOVE_LINE', lineId: l.id } };
    if (tur === 'KISI') return { at: NOW, cmd: { type: 'SET_INFO', guestCount: r.tam(1, 6) } };
    if (tur === 'MUSTERI') return { at: NOW, cmd: { type: 'SET_CUSTOMER', customer: r.sec(['Ece', null]) } as Op['cmd'] };
    return { at: NOW, cmd: { type: 'ADD_ITEM', menuItemId: r.sec(ADLAR), quantity: r.tam(1, 3) } };
  };
  const once = Array.from({ length: r.tam(0, 4) }, duzenleme);
  const sonra = Array.from({ length: r.tam(0, 4) }, duzenleme);
  return { r, rows, terms, defs, once, sonra };
}

/**
 * İkinci kasanın kısmi ödemeden önce eklediği ürün sunucudaki aynı kalemle birleşip
 * o kalem ödemeden sonra azaltılırsa ikinci kasanın ekranı burada karşılaştırılmaz.
 * Tutar yine ana kasada denetlenir; ana kasa ve tek kasa her örnekte karşılaştırılır.
 */
const odemedenSonraAzalan = (rows: Row[], once: Op[], sonra: Op[]) => rows.some((l) => !l.sent &&
  once.some(({ cmd }) => cmd.type === 'ADD_ITEM' && cmd.menuItemId === l.item) &&
  sonra.some(({ cmd }) => (cmd.type === 'REMOVE_LINE' || cmd.type === 'SET_QUANTITY') && cmd.lineId === l.id));

it('kısmi ödemeden önce ve sonra: her kasa sunucunun kalanını gösterir ya da durur', () => {
  const say = { kesin: 0, sonradan: 0, dondu: 0, ikinciKesin: 0 };
  for (let seed = 1; seed <= 3_000; seed++) {
    const { r, rows, terms, defs, once, sonra } = ornek(seed);
    const ilk = serverPrice(rows, terms, defs, once);
    if (ilk.price.total < 2) continue;
    const tutar = r.tam(1, ilk.price.total - 1);
    const pay: Op = { at: NOW, cmd: { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount: tutar, expectedRemaining: ilk.price.total } as Op['cmd'] };
    const ops = [...once, pay, ...sonra];
    const ad = `örnek ${seed}: ${JSON.stringify({ rows, terms, ops, defs: defs.map((d) => [d.effectType, d.effectValue, d.scope, d.itemIds, d.minSubtotal, d.requireCustomer]) })}`;
    const degisir = sonra.some(({ cmd }) => cmd.type !== 'SEND' && (cmd.type !== 'SET_CUSTOMER' || ilk.price.promoTotal > 0));
    // Kampanya ilk ödemede donar: ödemeden önce indirim yoksa sonra da gelmez.
    const son = ilk.price.promoTotal ? null : serverPrice(rows, { ...terms, paid: tutar }, defs, ops);
    const kalan = !degisir ? ilk.price.total - tutar : son ? son.price.total - tutar : null;
    if (kalan !== null && kalan < 0) continue; // sunucu ödenenin altına düşen işlemi reddeder
    const t = tills(serverTicket(rows, terms, defs), ops, rulesOf(defs));
    const gorunen = {
      tek: t.own.localPriceIssue ? null : t.own.remaining,
      ana: t.hub.ticket.priceIncomplete ? null : hubRemaining(t.hub.ticket),
      ikinci: t.second.localPriceIssue ? null : t.second.remaining,
      ikinciKendi: t.secondOwn.localPriceIssue || odemedenSonraAzalan(rows, once, sonra) ? null : t.secondOwn.remaining,
    };
    for (const [kasa, v] of Object.entries(gorunen)) if (v !== null) expect(v, `${kasa} · ${ad}`).toBe(kalan);
    if (kalan === null) { say.dondu++; continue; }
    // Sunucunun tutarı biliniyorsa tek kasa ve ana kasa boş yere durmaz.
    expect(gorunen.tek, ad).toBe(kalan);
    expect(gorunen.ana, ad).toBe(kalan);
    expect(gorunen.ikinci, ad).toBe(kalan);
    say.kesin++;
    if (degisir) say.sonradan++;
    if (gorunen.ikinciKendi !== null) say.ikinciKesin++;
  }
  expect(say.kesin).toBeGreaterThan(1_000);
  expect(say.sonradan).toBeGreaterThan(500);
  expect(say.dondu).toBeGreaterThan(100);
  expect(say.ikinciKesin).toBeGreaterThan(1_000);
});

it('ödeme yokken aynı diziler: gönderilmiş ürünle yenisi karışmaz, net aynı kalır', () => {
  let n = 0;
  for (let seed = 10_001; seed <= 12_500; seed++) {
    const { rows, terms, defs, once, sonra } = ornek(seed);
    const ops = [...once, ...sonra];
    if (!ops.length) continue;
    const want = serverPrice(rows, terms, defs, ops).price.total;
    const t = tills(serverTicket(rows, terms, defs), ops, rulesOf(defs));
    const ad = `örnek ${seed}: ${JSON.stringify({ rows, terms, ops, defs })}`;
    expect(t.own.localPriceIssue, ad).toBeUndefined();
    expect(t.own.total, ad).toBe(want);
    expect(t.hub.ticket.net, ad).toBe(want);
    expect(t.second.total, ad).toBe(want);
    if (!t.secondOwn.localPriceIssue) expect(t.secondOwn.total, ad).toBe(want);
    n++;
  }
  expect(n).toBeGreaterThan(2_000);
});
