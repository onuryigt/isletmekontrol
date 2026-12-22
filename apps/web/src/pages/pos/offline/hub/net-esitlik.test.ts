import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as server from '../../../../../../api/src/pos/promotions';
import * as till from '../../../../lib/posPricing/promotions';
import { localTaxes, toLocalLines } from '../localPrint';
import { requiresOnlinePrice } from '../../automaticPricing';
import { type AutoPromo, autoPromo } from './fiyatOrnekleri';
import { amounts, items, type Op, type Row, rulesOf, seen, serverDef, serverPrice, serverTaxes, serverTicket, type Terms, tills } from './sunucuModeli';

/**
 * Aynı rastgele adisyonlar sunucunun kendi motoruna (`apps/api/src/pos`) ve kasaya
 * verilir; net, indirim, kampanya, servis ve KDV kuruşu kuruşuna aynı olmalı.
 * Tohum sabittir: hata mesajındaki numara aynı örneği yeniden üretir.
 */
const NOW = '2026-12-21T15:30:00.000Z'; // Pazartesi, İstanbul 18:30
beforeEach(() => void vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] }));
afterEach(() => void vi.useRealTimers());

function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T>(a: readonly T[]): T => a[Math.floor(next() * a.length)];
  return { pick, chance: (p: number) => next() < p, int: (from: number, to: number) => from + Math.floor(next() * (to - from + 1)) };
}
type Random = ReturnType<typeof random>;

const TIMES = [NOW, '2026-12-21T14:59:00.000Z', '2026-12-21T13:00:00.000Z', '2026-12-20T22:30:00.000Z'];
/** Kesintideki işlemler: hepsi `NOW`da eşitlenince 12 saat sınırının içinde. */
const OP_TIMES = [...TIMES.slice(0, 3), '2026-12-21T04:00:00.000Z'];
/** Gece eşitlemesi: Pazartesi 02:30; işlemler Pazar akşamı ve gece yarısından sonra. */
const NIGHT = { now: '2026-12-20T23:30:00.000Z', times: ['2026-12-20T23:30:00.000Z', '2026-12-20T14:59:59.000Z', '2026-12-20T20:59:59.000Z', '2026-12-20T21:00:00.000Z'] };
const NAMES = ['tost', 'cay', 'simit', 'sarap'];

function promos(r: Random, timed: boolean): AutoPromo[] {
  return Array.from({ length: r.int(0, 3) }, (_, i) => {
    const effectType = r.pick(['PERCENT', 'PERCENT', 'AMOUNT', 'FIXED_PRICE', 'BUY_X_PAY_Y', 'CONDITIONS']);
    return autoPromo({
      id: `k${i}`, name: `Kampanya ${i}`, priority: r.int(0, 2), stackable: r.chance(0.5), effectType, effectValue: r.pick([250, 1000, 1500, 3333]),
      ...(effectType === 'BUY_X_PAY_Y' ? { buyQty: 3, payQty: 2 } : {}),
      ...(effectType === 'CONDITIONS' ? { conditions: [{ title: 'Yanında', primary: { qty: 1, itemIds: ['tost'], categoryIds: [] }, secondary: { qty: 1, itemIds: [], categoryIds: ['icecek'] }, effectType: 'PERCENT', effectValue: r.pick([5000, 10_000]) }] } : {}),
      scope: r.pick(['LINE', 'TICKET']), itemIds: r.chance(0.4) ? [r.pick(NAMES)] : [], categoryIds: r.chance(0.3) ? [r.pick(['yemek', 'icecek'])] : [],
      ...(r.chance(0.2) ? { triggerItemIds: [r.pick(NAMES)], triggerQty: r.int(1, 3) } : {}),
      minSubtotal: r.chance(0.4) ? r.pick([5_000, 12_000, 20_000]) : null, orderTypes: r.chance(0.2) ? [r.pick(['DINE_IN', 'TAKEAWAY'])] : [],
      ...(r.chance(0.2) ? { usageLimit: 5, used: r.pick([4, 5]) } : {}),
      ...(timed ? r.pick([{ dailyStart: '17:00', dailyEnd: '18:00' }, { weekdays: [1] }, { schedule: [{ weekday: 1, start: '15:00', end: '18:00' }] }, { endsAt: '2026-12-21T15:00:00.000Z' }]) : {}),
    });
  });
}

const discounts = [
  { type: 'PERCENT', value: 1250, maxAmount: null }, { type: 'PERCENT', value: 5000, maxAmount: 777 }, { type: 'AMOUNT', value: 123, maxAmount: null },
] as const;

type Options = { timed?: boolean; children?: boolean; rowTimes?: string[]; opTimes?: string[] };

function sample(seed: number, o: Options) {
  const r = random(seed);
  const at = () => (o.timed ? r.pick(o.rowTimes ?? TIMES) : NOW);
  const opAt = () => (o.timed ? r.pick(o.opTimes ?? OP_TIMES) : NOW);
  const rows: Row[] = Array.from({ length: r.int(0, 3) }, (_, i) => {
    const item = items.get(r.pick(NAMES))!;
    return {
      id: `L${i}`, item: item.id, unit: item.price, qty: r.int(1, 4), tax: item.taxRateBp, at: at(), sent: true,
      ...(r.chance(0.2) ? { discount: r.pick(discounts) } : {}), treat: r.chance(0.1),
      // Seçenek üst kalemin oranında, menü bileşeni kendi oranında.
      ...(o.children && r.chance(0.6)
        ? { children: Array.from({ length: r.int(1, 2) }, (_, k) => ({ kind: r.pick(['OPTION', 'COMPONENT'] as const), name: `Ek ${k}`, unit: r.pick([0, 555, 1_111]), qty: r.int(1, 2), tax: r.pick([item.taxRateBp, 2000, 100]) })) }
        : {}),
    };
  });
  if (r.chance(0.2)) rows.push({ id: 'KG', item: 'peynir', unit: 29_990, qty: r.pick([0.333, 0.035, 1.25]), tax: 100, at: at(), sent: true });
  const terms: Terms = {
    orderType: r.pick(['DINE_IN', 'TAKEAWAY']), guests: r.int(1, 5),
    service: r.pick([null, { type: 'PERCENT', value: 1250 }, { type: 'FIXED', value: 333 }, { type: 'PER_GUEST', value: 199 }] as const),
    ...(r.chance(0.5) ? { discount: r.pick([{ type: 'PERCENT', value: 1500, maxAmount: null }, { type: 'PERCENT', value: 3333, maxAmount: 700 }, { type: 'AMOUNT', value: 1_234, maxAmount: null }] as const) } : {}),
  };
  const fresh = [...NAMES];
  const ops: Op[] = Array.from({ length: r.int(1, 4) }, () => {
    const line = rows.length ? r.pick(rows) : null;
    const kind = line ? r.pick(['ADD', 'ADD', 'QTY', 'REMOVE', 'GUESTS']) : 'ADD';
    // Aynı ürün bir kez eklenir; iki kez eklenmesi ayrı testtedir (net-kalan-bulgular).
    if (kind === 'ADD' && fresh.length) return { at: opAt(), cmd: { type: 'ADD_ITEM', menuItemId: fresh.splice(r.int(0, fresh.length - 1), 1)[0], quantity: r.int(1, 3) } };
    if (kind === 'REMOVE') return { at: opAt(), cmd: { type: 'REMOVE_LINE', lineId: line!.id } };
    if (kind === 'QTY') return { at: opAt(), cmd: { type: 'SET_QUANTITY', lineId: line!.id, quantity: r.int(1, 5) } };
    return { at: opAt(), cmd: { type: 'SET_INFO', guestCount: r.int(1, 6) } };
  });
  return { rows, terms, ops, defs: promos(r, !!o.timed) };
}

/** Örneklerin gerçekten kampanya, indirim ve servis içerdiğini de sayar. */
function compare(count: number, from: number, o: Options, check: (x: { want: ReturnType<typeof serverPrice>; t: ReturnType<typeof tills>; name: string }) => void) {
  const hit = { promo: 0, discount: 0, service: 0 };
  for (let seed = from; seed < from + count; seed++) {
    const { rows, terms, ops, defs } = sample(seed, o);
    const want = serverPrice(rows, terms, defs, ops);
    if (want.price.promoTotal) hit.promo++;
    if (want.price.discountTotal) hit.discount++;
    if (want.price.serviceCharge) hit.service++;
    check({ want, t: tills(serverTicket(rows, terms, defs), ops, rulesOf(defs)), name: `örnek ${seed}: ${JSON.stringify({ rows, terms, ops, defs: defs.map((d) => [d.effectType, d.effectValue, d.scope]) })}` });
  }
  for (const n of Object.values(hit)) expect(n).toBeGreaterThan(count / 10);
}

describe('kasa ile sunucunun hesabı aynıdır (rastgele adisyonlar)', () => {
  it('tek kasa, ana kasanın yayını, ikinci kasa ve işlemi yapan ikinci kasa: net, indirim, kampanya, servis, KDV', () => {
    compare(1_500, 1, {}, ({ want, t, name }) => {
      const all = amounts(want);
      expect(t.hub.ticket.net, name).toBe(all.total);
      for (const view of [t.own, t.second, t.secondOwn]) {
        expect(view.localPriceIssue, name).toBeUndefined();
        expect(seen(view), name).toEqual(all);
      }
      // Kalem başına kampanya da aynı kalemde.
      expect(t.own.lines.map((l) => l.promo?.amount ?? 0), name).toEqual(want.rows.map((r) => want.promo.lines.get(r.id)?.amount ?? 0));
    });
  });

  /** Kalemin ve son işlemin anı üç ekranda da sunucudakiyle aynı sonucu verir. */
  const exact = ({ want, t, name }: { want: ReturnType<typeof serverPrice>; t: ReturnType<typeof tills>; name: string }) => {
    const all = amounts(want);
    expect(t.hub.ticket.net, name).toBe(all.total);
    for (const view of [t.own, t.second, t.secondOwn]) {
      expect(view.localPriceIssue, name).toBeUndefined();
      expect(seen(view), name).toEqual(all);
    }
  };

  it('saatli kampanyalarla: kalemin eklendiği an ve son işlemin anı her kasada korunur', () => {
    compare(1_000, 10_001, { timed: true }, exact);
  });

  it('saatli kampanyalarla gece yarısını geçen kesinti: takvim günü ve saat işlemin anındadır', () => {
    vi.setSystemTime(new Date(NIGHT.now));
    // Kampanyaların tarihi ve günü Pazartesidir; Pazar 23:59:59 ile Pazartesi 00:00 ayrılır.
    compare(1_000, 10_001, { timed: true, rowTimes: NIGHT.times, opTimes: NIGHT.times }, exact);
  });

  it('örnek 10065: 01:30 eklemesi 12 saat içinde eşitlenirse kendi anında, 17 saat sonra eşitlenirse sunucunun saatinde hesaplanır', () => {
    const { rows, terms, ops, defs } = sample(10_065, { timed: true, opTimes: TIMES });
    expect([rows, ops]).toEqual([[], [{ at: '2026-12-20T22:30:00.000Z', cmd: { type: 'ADD_ITEM', menuItemId: 'cay', quantity: 2 } }]]);
    const screen = () => tills(serverTicket(rows, terms, defs), ops, rulesOf(defs));
    vi.setSystemTime(new Date('2026-12-21T06:00:00.000Z'));
    const want = serverPrice(rows, terms, defs, ops);
    expect(want.price.total).toBe(667);
    exact({ want, t: screen(), name: '7,5 saat' });
    vi.setSystemTime(new Date(NOW));
    expect(serverPrice(rows, terms, defs, ops).price.total).toBe(4_000);
    // Ekran satış anındaki ya da sunucunun tutarını gösterir; ikisi ayrılabildiği için ödeme açılmaz.
    expect([667, 4_000]).toContain(screen().own.total);
    expect(requiresOnlinePrice(rulesOf(defs), 'DINE_IN', screen().own.lines, items)).toBe(true);
  });

  it('seçenekli kalem ve kendi KDV oranı olan menü bileşeniyle: net, indirim, kampanya ve servis', () => {
    // KDV toplamı bu örneklerde ayrı testtedir (net-kalan-bulgular).
    compare(1_000, 20_001, { children: true }, ({ want, t, name }) => {
      const { taxTotal: _, ...money } = amounts(want);
      expect(t.hub.ticket.net, name).toBe(money.total);
      for (const view of [t.own, t.second, t.secondOwn]) {
        expect(view.localPriceIssue, name).toBeUndefined();
        expect(seen(view), name).toMatchObject(money);
      }
    });
  });

  it('kesintide basılan fişin KDV tablosu sunucunun fişiyle aynıdır (bileşen oranları dahil)', () => {
    compare(1_000, 30_001, { children: true }, ({ want, t, name }) => {
      expect(localTaxes(t.own, toLocalLines(t.own.lines)), name).toEqual(serverTaxes(want));
    });
  });

  it('kesintide eklenen ücretli seçeneğin oranı pakette yoktur: tutar kesindir, fişe tahmini KDV tablosu basılmaz', () => {
    const ops: Op[] = [{ at: NOW, cmd: { type: 'ADD_ITEM', menuItemId: 'durum', quantity: 2, options: [{ optionId: 'kasar' }] } }];
    const { own } = tills(serverTicket([]), ops, rulesOf([]));
    expect(own).toMatchObject({ total: 16_664 }); // 2 × (77,77 + 5,55)
    expect(own.localPriceIssue).toBeUndefined();
    expect(localTaxes(own, toLocalLines(own.lines))).toEqual([]);
  });

  it('kampanya motorunun kopyası: seçim, kupon, şube ve müşteri koşullarında da aynı sonuç ve aynı açıklama', () => {
    for (let seed = 40_001; seed < 40_501; seed++) {
      const r = random(seed);
      const defs = promos(r, true).map((p) => ({ ...serverDef(p), applyMode: r.pick(['AUTO', 'MANUAL', 'COUPON']), branchIds: r.pick([[], ['sube'], ['baska']]), requireCustomer: r.chance(0.3) }));
      const lines = Array.from({ length: r.int(1, 4) }, (_, i) => {
        const item = items.get(r.pick(NAMES))!;
        const quantity = r.int(1, 4);
        return { id: `L${i}`, menuItemId: item.id, categoryId: item.categoryId, quantity, unitGross: item.price, gross: item.price * quantity, at: new Date(r.pick(TIMES)), excluded: r.chance(0.2) };
      });
      const ctx = { now: new Date(NOW), timezone: r.pick(['Europe/Istanbul', 'Europe/Berlin']), orderType: 'DINE_IN', branchId: 'sube', hasCustomer: r.chance(0.5), selectedIds: ['k0'], usage: new Map([['k1', 5]]), explainAll: true };
      expect(till.applyPromotions(defs, lines, ctx), `örnek ${seed}`).toEqual(server.applyPromotions(defs, lines, ctx));
    }
  });
});

describe('kasadaki hesap dosyaları sunucunun kopyasıdır', () => {
  const web = join(__dirname, '../../../../..');
  const check = (root: string) => spawnSync(process.execPath, [join(root, 'scripts/sync-pricing.mjs'), '--check'], { encoding: 'utf8' });

  it('sync-pricing --check fark bulmaz', () => {
    const r = check(web);
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });

  it('kampanya kopyası: ilk satır kaynağı söyler, kalanı sunucudaki dosyayla birebir aynıdır', () => {
    const [first, ...rest] = readFileSync(join(web, 'src/lib/posPricing/promotions.ts'), 'utf8').split('\n');
    expect(first).toBe('// Kaynak apps/api/src/pos/promotions.ts. Güncellemek için node apps/web/scripts/sync-pricing.mjs');
    expect(rest.join('\n')).toBe(readFileSync(join(web, '../api/src/pos/promotions.ts'), 'utf8'));
  });

  it.each(['money.ts', 'pricing.ts', 'promotions.ts'])('denetim %s farkını yakalar', (name) => {
    const root = mkdtempSync(join(tmpdir(), 'fiyat-kopyasi-'));
    try {
      for (const d of ['web/scripts', 'web/src/lib', 'api/src/pos']) mkdirSync(join(root, d), { recursive: true });
      copyFileSync(join(web, 'scripts/sync-pricing.mjs'), join(root, 'web/scripts/sync-pricing.mjs'));
      cpSync(join(web, 'src/lib/posPricing'), join(root, 'web/src/lib/posPricing'), { recursive: true });
      for (const f of ['money.ts', 'pricing.ts', 'promotions.ts']) copyFileSync(join(web, '../api/src/pos', f), join(root, 'api/src/pos', f));
      expect(check(join(root, 'web')).status).toBe(0);
      const file = join(root, 'api/src/pos', name);
      writeFileSync(file, `${readFileSync(file, 'utf8')}// yeni kural\n`);
      const r = check(join(root, 'web'));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain(name);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
