import { describe, expect, it } from 'vitest';

import type { Ticket, TicketCommand } from '../../../../lib/pos';
import { applyOptimistic } from '../../ticketModel';
import type { OutboxEntry } from '../outbox';
import { sentLineExtra } from '../../sentLineExtra';
import { hubView, seenAtHub } from './adapt';
import type { HubTicket } from './protocol';
import { groups, items, opId, pending, queue, seen, serverTicket, wire } from './sunucuModeli';

/**
 * İnternet varken açılmış adisyon iki kasada da bilinir. Kesintide ana kasanın
 * yaptığı değişiklik, ikinci kasanın elindeki eski sunucu kopyasında yoktur.
 */
const SECIM = groups.get('ek')!.options[0];
const AT = '2026-12-21T15:30:00.000Z';
const base = () => serverTicket([
  { id: 's1', item: 'tost', unit: 10_000, qty: 3, tax: 1000, at: AT, sent: true },
  { id: 's2', item: 'cay', unit: 2_000, qty: 2, tax: 1000, at: AT, sent: true },
]);
const ops = (cmds: unknown[]) => cmds.map(cmd => ({ cmd: cmd as TicketCommand, at: AT }));
const yayin = (cmds: unknown[], ticket = base()) => wire<HubTicket>(hubView(ticket, queue(ops(cmds)) as OutboxEntry[], () => undefined, { items, groups }).ticket);
/** Ana kasanın ekranı ve ikinci kasanın ekranı (`mine`: ikinci kasanın yaptığı işlemlerin sırası). */
function ekranlar(cmds: unknown[], mine: number[] = []) {
  const all = pending(ops(cmds));
  const own = all.filter((_, k) => mine.includes(k));
  const second = seenAtHub(base(), yayin(cmds), new Set(own.map(p => p.opId)));
  return { ana: applyOptimistic(base(), all, items, groups)!, ikinci: applyOptimistic(second, own, items, groups)! };
}
const kalemler = (t: { lines: { menuItemId: string | null; quantity: number; treat?: unknown }[] }) =>
  t.lines.map(l => [l.menuItemId, l.quantity, !!l.treat]).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const VOID = { type: 'VOID_LINE', lineId: 's2', reason: 'Yanlış giriş', offlineAmount: 4_000 };
const TREAT = { type: 'TREAT', lineId: 's1', quantity: 1, reason: 'İşletme ikramı', offlineAmount: 10_000 };
const ADD = { type: 'ADD_ITEM', menuItemId: 'simit', quantity: 2 };
const DISCOUNT = { type: 'DISCOUNT', discountType: 'PERCENT', discountValue: 1000, reason: 'Sadık müşteri', offlineAmount: 1 };

describe('internet varken açılmış adisyonda ana kasanın kesintideki değişikliği', () => {
  it.each([
    ['ana kasa kalem iptal etti', [VOID], []],
    ['ana kasa ürün ekledi', [ADD], []],
    ['ikinci kasa ikram etti, ana kasa iptal etti', [TREAT, VOID], [0]],
    ['ana kasa ekledi, ikinci kasa ekledi', [ADD, { ...ADD, menuItemId: 'cay' }], [1]],
    ['ikinci kasa indirim yaptı, ana kasa ekledi', [DISCOUNT, ADD], [0]],
    ['ana kasa indirim yaptı, ikinci kasa ikram etti', [DISCOUNT, TREAT], [1]],
  ])('%s: iki ekran aynı kalemleri ve tutarı gösterir', (_, cmds, mine) => {
    const { ana, ikinci } = ekranlar(cmds, mine);
    expect(seen(ana).total).not.toBe(base().total);
    expect(seen(ikinci)).toEqual(seen(ana));
    expect(kalemler(ikinci)).toEqual(kalemler(ana));
  });

  it('değişmeyen kalemin ayrıntısı, müşteri, garson ve sürüm sunucudaki gibi kalır', () => {
    const b = { ...base(), waiterName: 'Ali', customerLabel: 'Can', areaName: 'Bahçe' };
    b.lines[0].addedByName = 'Ali';
    const t = seenAtHub(b, yayin([VOID]), new Set());
    expect(t).toMatchObject({ number: 7, version: 3, waiterName: 'Ali', customerLabel: 'Can', areaName: 'Bahçe' });
    expect((t as { fromHub?: true }).fromHub).toBeUndefined();
    expect((t as { localOnly?: true }).localOnly).toBeUndefined();
    expect(t.lines.find(l => l.id === 's1')).toEqual(b.lines[0]);
  });

  it('ana kasanın aldığı kısmi ödeme kalandan düşer', () => {
    const t = seenAtHub(base(), yayin([{ type: 'PAY', paymentMethodId: 'n', amount: 4_000 }]), new Set());
    expect(t).toMatchObject({ total: 34_000, paidTotal: 4_000, remaining: 30_000 });
  });

  describe('seçimli ürün', () => {
    /** Sunucudaki gibi: 3 × dürüm, her biri seçimli. */
    const secimli = () => {
      const t = serverTicket([{ id: 'd1', item: 'durum', unit: 7_777, qty: 3, tax: 1000, at: AT, sent: true, children: [{ kind: 'OPTION', name: SECIM.name, unit: SECIM.priceDelta, qty: 1, tax: 1000 }] }]);
      t.lines[0].children[0].optionId = SECIM.id;
      t.lines[0].addedByName = 'Ali';
      return t;
    };
    const ek = (l: Ticket['lines'][number]) => sentLineExtra(l, { type: 'SET_QUANTITY', lineId: l.id, quantity: l.quantity + 1 }, items, groups);
    const secimle = { type: 'ADD_ITEM', menuItemId: 'durum', quantity: 1, options: [{ optionId: SECIM.id }] };

    it.each([
      ['ikram etti', { type: 'TREAT', lineId: 'd1', quantity: 1, reason: 'İşletme ikramı', offlineAmount: 7_777 + SECIM.priceDelta }, 2],
      ['bir adedini iptal etti', { type: 'VOID_LINE', lineId: 'd1', quantity: 1, reason: 'Yanlış giriş', offlineAmount: 7_777 + SECIM.priceDelta }, 2],
    ])('ana kasa %s: kalan adet seçimini korur, "+" seçimli ürün ekler', (_, cmd, adet) => {
      const t = seenAtHub(secimli(), yayin([cmd], secimli()), new Set());
      const l = t.lines.find(x => x.id === 'd1')!;
      expect(l).toMatchObject({ name: 'durum', quantity: adet, addedByName: 'Ali', displayTotal: adet * (7_777 + SECIM.priceDelta) });
      expect(l.children).toMatchObject([{ optionId: SECIM.id, quantity: adet, total: adet * SECIM.priceDelta }]);
      expect(ek(l)).toEqual(secimle);
    });

    it('ana kasada seçim değiştiyse eski seçim gösterilmez, "+" sade ürün eklemez', () => {
      const h = yayin([ADD], secimli());
      const d = h.lines.find(l => l.id === 'd1')!;
      d.options = ['Başka'];
      d.optionRefs = [{ id: 'baska' }];
      const l = seenAtHub(secimli(), h, new Set()).lines.find(x => x.id === 'd1')!;
      expect(l.name).toBe('durum (Başka)');
      expect(() => ek(l)).toThrow('Ek miktarı yeni ürün olarak girin.');
    });

    it('ana kasanın eklediği seçimli satırda "+" sade ürün eklemez', () => {
      const t = seenAtHub(secimli(), yayin([{ ...secimle, note: 'acele' }], secimli()), new Set());
      const l = t.lines.find(x => x.id !== 'd1')!;
      expect(l.name).toContain(SECIM.name);
      expect(() => ek(l)).toThrow('Ek miktarı yeni ürün olarak girin.');
    });
  });

  it('sonucu beklenen kart ödemesi ödenmiş sayılmaz', () => {
    const b = { ...base(), pendingTotal: 5_000, remaining: 29_000 };
    expect(seenAtHub(b, yayin([ADD], b), new Set())).toMatchObject({ paidTotal: 0, pendingTotal: 5_000, remaining: 29_666 });
  });

  describe('ana kasanın interneti önce dönünce', () => {
    // Kuyruğu boşalan ana kasa, sunucunun yeni sürümünü işlem listesi olmadan yayımlar.
    const sonra = (appliedOps?: string[]) => ({
      ...serverTicket([
        { id: 's1', item: 'tost', unit: 10_000, qty: 3, tax: 1000, at: AT, sent: true },
        { id: 's2', item: 'cay', unit: 2_000, qty: 2, tax: 1000, at: AT, sent: true },
        { id: 's3', item: 'simit', unit: 1_500, qty: 2, tax: 1000, at: AT, sent: true },
      ]), version: 4, ...(appliedOps ? { appliedOps } : {}),
    });

    it('sunucuya işlenen ürün ikinci kasada kalır', () => {
      const t = seenAtHub(base(), yayin([], sonra()), new Set());
      expect(seen(t as never)).toEqual(seen(sonra() as never));
    });

    it('ikinci kasanın bekleyen eklemesi bir kez sayılır: işlendiyse yayından, işlenmediyse kendi kuyruğundan', () => {
      const own = pending(ops([{ ...ADD }]));
      const mine = new Set(own.map(p => p.opId));
      const say = (t: Ticket) => applyOptimistic(t, own, items, groups)!.lines.filter(l => l.menuItemId === 'simit').reduce((n, l) => n + l.quantity, 0);
      const b = { ...base(), appliedOps: [] };
      expect(say(seenAtHub(b, yayin([], sonra([own[0].opId])), mine))).toBe(2);
      expect(say(seenAtHub(b, yayin([], sonra(['baska'])), mine))).toBe(4);
      // İşlenenleri bildirmeyen eski sunucuda iki kez sayılacağına eldeki kopya kalır.
      const eski = base();
      expect(seenAtHub(eski, yayin([], sonra()), mine)).toBe(eski);
    });
  });

  it('yalnız kendi işlemleri, değişiklik yokken, eski ana kasa ve geride kalmış yayın: elindeki kopya aynen kalır', () => {
    const b = base();
    expect(seenAtHub(b, undefined, new Set())).toBe(b);
    expect(seenAtHub(b, yayin([]), new Set())).toBe(b);
    expect(seenAtHub(b, yayin([TREAT]), new Set([opId(0)]))).toBe(b);
    const { lineOps: _, ...eski } = yayin([VOID]);
    expect(seenAtHub(b, eski, new Set())).toBe(b);
    const yeni = { ...b, version: 4 };
    expect(seenAtHub(yeni, yayin([VOID]), new Set())).toBe(yeni);
    const kapali = { ...b, status: 'PAID' as const };
    expect(seenAtHub(kapali, yayin([VOID]), new Set())).toBe(kapali);
  });
});
