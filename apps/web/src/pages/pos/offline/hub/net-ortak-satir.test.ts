/**
 * Aynı kalemi iki kasa birden artırır, sonra kasalardan biri azaltır ya da siler.
 * Beklenen satır ve tutar sunucunun modelindendir (`sunucuModeli`). İkinci kasa
 * yalnız kendi işlemlerini kuyruğunda tutar, ana kasanınkini yayından öğrenir.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { applyOptimistic } from '../../ticketModel';
import { fromHubTicket, hubView } from './adapt';
import { hubRemaining } from './paymentBalance';
import type { HubTicket } from './protocol';
import { applyRows, groups, items, type Op, opId, pending, queue, type Row, rulesOf, serverPrice, serverTicket, wire } from './sunucuModeli';

const NOW = '2026-12-21T15:30:00.000Z';
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

type Kim = 'ana' | 'ikinci';
interface Is { kim: Kim; cmd: Op['cmd'] }
const ekle = (kim: Kim, quantity = 1): Is => ({ kim, cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity } });
const adet = (kim: Kim, lineId: string, quantity: number): Is => ({ kim, cmd: { type: 'SET_QUANTITY', lineId, quantity } });
const sil = (kim: Kim, lineId: string): Is => ({ kim, cmd: { type: 'REMOVE_LINE', lineId } });
const satir = (qty: number): Row => ({ id: 'L0', item: 'cay', unit: items.get('cay')!.price, qty, tax: 1000, at: NOW, sent: false });

/** `yolda`: ikinci kasanın son kaç işlemi henüz ana kasaya ulaşmadı. */
function kasalar(rows: Row[], isler: Is[], yolda = 0) {
  const rules = rulesOf([]);
  const ops: Op[] = isler.map(({ cmd }) => ({ at: NOW, cmd }));
  const ulasan = ops.slice(0, ops.length - yolda);
  const base = serverTicket(rows);
  const hub = hubView(base, queue(ulasan), () => undefined, { items, groups, pricing: rules });
  const kendi = new Set(isler.flatMap(({ kim }, k) => (kim === 'ikinci' ? [opId(k)] : [])));
  const kuyruk = pending(ops).filter((p) => kendi.has(p.opId));
  const ikinci = applyOptimistic(fromHubTicket(wire<HubTicket>(hub.ticket), kendi), kuyruk, items, groups, rules)!;
  return { hub, ikinci, sunucu: serverPrice(rows, {}, [], ops).price.total, ulasan: serverPrice(rows, {}, [], ulasan).price.total };
}

it.each<[string, Row[], Is[], number]>([
  ['ikisi de artırır, ana kasa 1 adede indirir', [satir(3)], [ekle('ana'), ekle('ikinci', 2), adet('ana', 'L0', 1)], 2_000],
  ['ikisi de artırır, ana kasa siler', [satir(3)], [ekle('ikinci', 2), ekle('ana'), sil('ana', 'L0')], 0],
  ['ikisi de artırır, ikinci kasa siler', [satir(3)], [ekle('ana'), ekle('ikinci', 2), sil('ikinci', 'L0')], 0],
  ['azaltılan kaleme ikinci kasa yeniden ekler', [satir(3)], [ekle('ikinci', 2), adet('ana', 'L0', 1), ekle('ikinci')], 4_000],
  ['silinen kalemi ikinci kasa yeniden ekler', [satir(3)], [ekle('ikinci', 2), sil('ana', 'L0'), ekle('ikinci')], 2_000],
  ['kesintide açılan kalem iki kasada da artar, ikinci kasa siler', [], [ekle('ana'), ekle('ikinci'), ekle('ikinci'), sil('ikinci', `tmp-${opId(0)}`)], 0],
])('%s: iki kasa ve sunucu aynı tutarı gösterir', (_ad, rows, isler, tutar) => {
  const k = kasalar(rows, isler);
  expect(k.sunucu).toBe(tutar);
  expect(k.hub.ticket.net).toBe(tutar);
  expect(k.ikinci.total).toBe(tutar);
});

/**
 * İkinci kasa ana kasanın sonraki işlemini kendi eski işleminin altında bırakabilir:
 * kalemi kendisi açtıysa, adedi kendisi yazdıysa ya da araya ödeme girdiyse.
 * Bu ekran burada karşılaştırılmaz; ana kasanın tutarı her örnekte denetlenir.
 */
const ikinciGeride = (rows: Row[], isler: Is[]) => {
  const ana = (k: number) => isler.slice(k + 1).some(({ kim }) => kim === 'ana');
  const pay = isler.findIndex(({ cmd }) => cmd.type === 'PAY');
  return isler.some(({ kim, cmd }, k) => kim === 'ikinci' && (
    (cmd.type === 'SET_QUANTITY' && ana(k)) ||
    (cmd.type === 'ADD_ITEM' && !applyRows(rows, isler.slice(0, k).map((x) => ({ at: NOW, cmd: x.cmd }))).length && ana(k)) ||
    (cmd.type === 'ADD_ITEM' && k < pay && isler.slice(pay).some((x) => x.cmd.type === 'REMOVE_LINE' || x.cmd.type === 'SET_QUANTITY'))));
};

function rastgele(seed: number) {
  let s = seed;
  return (n: number) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return (s >>> 8) % n;
  };
}

it('rastgele ortak satır dizileri, kısmi ödeme ve yolda kalan işlem: kalan her kasada sunucununkidir', () => {
  let ayni = 0, azalan = 0, odenen = 0, yoldaki = 0;
  for (let seed = 1; seed <= 4_000; seed++) {
    const r = rastgele(seed);
    const rows = r(3) ? [satir(1 + r(4))] : [];
    const isler: Is[] = [];
    const simdi = () => applyRows(rows, isler.map(({ cmd }) => ({ at: NOW, cmd })));
    let odeme = 0;
    for (let i = 0, n = 2 + r(6); i < n; i++) {
      const kim: Kim = r(2) ? 'ana' : 'ikinci';
      const hedef = simdi()[0];
      const tur = r(6);
      const yeni = tur < 3 || !hedef ? ekle(kim, 1 + r(3)) : tur === 3 ? sil(kim, hedef.id) : adet(kim, hedef.id, 1 + r(4));
      const toplam = serverPrice(rows, {}, [], [...isler, yeni].map(({ cmd }) => ({ at: NOW, cmd }))).price.total;
      if (toplam < odeme) continue; // ödenenin altına düşen işlem kabul edilmez
      isler.push(yeni);
      if (!odeme && toplam > 2_000 && r(4) === 0) {
        odeme = 1_000 * (1 + r(toplam / 1_000 - 1));
        isler.push({ kim: r(2) ? 'ana' : 'ikinci', cmd: { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount: odeme, expectedRemaining: toplam } as Op['cmd'] });
      }
    }
    const son = isler.at(-1)!;
    const yolda = son.kim === 'ikinci' && r(2) ? 1 : 0;
    const k = kasalar(rows, isler, yolda);
    const ad = `örnek ${seed} (yolda ${yolda}): ${JSON.stringify({ rows, isler })}`;
    const ulasanOdeme = isler.slice(0, isler.length - yolda).some(({ cmd }) => cmd.type === 'PAY') ? odeme : 0;
    expect(hubRemaining(k.hub.ticket), ad).toBe(k.ulasan - ulasanOdeme);
    const azaltmaYolda = yolda && (son.cmd.type === 'SET_QUANTITY' || son.cmd.type === 'REMOVE_LINE');
    if (!azaltmaYolda && !ikinciGeride(rows, isler)) {
      expect(k.ikinci.localPriceIssue, ad).toBeUndefined();
      expect(k.ikinci.remaining ?? k.ikinci.total, ad).toBe(k.sunucu - odeme);
      ayni++;
    }
    if (isler.some(({ cmd }) => cmd.type === 'REMOVE_LINE' || cmd.type === 'SET_QUANTITY')) azalan++;
    if (odeme) odenen++;
    if (yolda) yoldaki++;
  }
  expect(azalan).toBeGreaterThan(1_500);
  expect(ayni).toBeGreaterThan(1_500);
  expect(odenen).toBeGreaterThan(700);
  expect(yoldaki).toBeGreaterThan(700);
});
