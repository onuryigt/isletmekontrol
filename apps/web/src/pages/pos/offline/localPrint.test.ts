import { writeTerminalToken } from '../../../lib/posTerminal';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import * as renderer from '../../../lib/printRender/receipt-render';
import { defaultBlocks } from '../../../lib/printRender/receipt-blocks';
import { kitchenJobs, type LocalLine, type LocalTicket, loadKit, localTaxes, markSent, printedMarks, printLocally, type PrintKit, receiptJobs, saveKit, toLocalLines, unsentLines } from './localPrint';
import { createPosDb } from './idb';
import { printOnTill, QUEUE_KEY, RESULT_KEY, TILL_KEY, tillAlive, type TillJob } from './tillPrint';

class Mem {
  data = new Map<string, string>();
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { this.data.set(k, v); }
  removeItem(k: string) { this.data.delete(k); }
}

const OVEN = '11111111-1111-4111-8111-111111111111';
const BAR = '22222222-2222-4222-8222-222222222222';
const TILL = '33333333-3333-4333-8333-333333333333';

const kit = (over: Partial<PrintKit> = {}): PrintKit => ({
  version: 1, at: '2026-12-19T20:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Merkez', terminalName: 'Kasa', timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: { printOnCloseTable: true, printOnCloseQuick: true },
  rules: [
    { id: 'r1', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true },
    { id: 'r2', event: 'CLOSE_QUICK', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true },
    { id: 'r3', event: 'CLOSE_TABLE', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true },
  ] as PrintKit['rules'],
  printers: [
    { id: OVEN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 's-oven' },
    { id: BAR, name: 'Bar', connection: 'NETWORK', host: '10.0.0.8', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 's-bar' },
    { id: TILL, name: 'Kasa', connection: 'USB', host: null, port: null, usbName: 'POS-80', columns: 42, copies: 1, stationId: null },
  ],
  stations: [{ id: 's-oven', name: 'Fırın' }, { id: 's-bar', name: 'Bar' }],
  billPrinterId: TILL, paymentDrawer: true,
  methods: [{ id: 'cash', name: 'Nakit', openDrawer: true, printReceipt: true }],
  destinations: { ayran: [{ stationId: 's-bar', printerIds: [BAR] }] },
  fallback: [{ stationId: 's-oven', printerIds: [OVEN] }],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
  ...over,
});

const line = (id: string, menuItemId: string, name: string, quantity: number, price: number): LocalLine => ({ id, menuItemId, name, quantity, unitPrice: price, total: price * quantity, taxRateBp: 1000, note: null, children: [] });
const ticket = (over: Partial<LocalTicket> = {}): LocalTicket => ({ id: 't1', number: 0, tempNumber: 3, orderType: 'DINE_IN', tableId: 'm1', tableName: 'M1', areaName: 'Salon', openedAt: '2026-12-19T20:00:00.000Z', total: 27000, ...over });
const text = (j: TillJob) => (j.document?.lines ?? []).map((l) => JSON.stringify(l)).join('\n');

describe('kesikte kasadan basılan fişler', () => {
  it('mutfak fişi ürünü kendi istasyonunun yazıcısına gönderir', () => {
    const jobs = kitchenJobs(kit(), 'op', ticket(), [line('a', 'pide', 'Pide', 2, 12000), line('b', 'ayran', 'Ayran', 1, 3000)], 'Mine');
    expect(jobs.map((j) => [j.printer.name, j.kind, j.qty])).toEqual([['Fırın', 'KITCHEN', 2], ['Bar', 'KITCHEN', 1]]);
    expect(text(jobs[0])).toContain('Pide');
    expect(text(jobs[0])).not.toContain('Ayran');
    expect(text(jobs[1])).toContain('Ayran');
    expect(jobs[0].id).toBe(`op:${OVEN}:KITCHEN`);
  });

  it('satış yerinin kendi hazırlık yeri varsa fiş oraya gider; bölümü merkezsiz masada cihazınki geçer', () => {
    const k = kit({ centerRoutes: { terminal: 'c1', tables: { m1: 'c2', m2: null }, routes: {
      c1: { destinations: { ayran: [{ stationId: 's-oven', printerIds: [OVEN] }] }, fallback: [{ stationId: 's-oven', printerIds: [OVEN] }] },
      c2: { destinations: {}, fallback: [{ stationId: 's-bar', printerIds: [BAR] }] },
    } } });
    const to = (tableId: string | null, item: string) => kitchenJobs(k, 'op', ticket({ tableId, orderType: tableId ? 'DINE_IN' : 'TAKEAWAY' }), [line('a', item, 'X', 1, 1000)], 'Mine').map((j) => j.printer.name);
    expect(to('m1', 'pide')).toEqual(['Bar']);
    expect(to('m2', 'ayran')).toEqual(['Bar']);
    expect(to('m2', 'pide')).toEqual(['Fırın']);
    expect(to('m9', 'ayran')).toEqual(['Fırın']);
    expect(to(null, 'ayran')).toEqual(['Fırın']);
  });

  it('hızlı satışta mutfağa gönderme kapalıysa mutfak fişi üretmez', () => {
    const quick = ticket({ tableId: null, tableName: null, orderType: 'QUICK' });
    expect(kitchenJobs(kit({ settings: { quickSaleKitchen: false } }), 'op', quick, [line('a', 'pide', 'Pide', 1, 12000)], 'Mine')).toEqual([]);
    expect(kitchenJobs(kit(), 'op', quick, [line('a', 'pide', 'Pide', 1, 12000)], 'Mine')).toHaveLength(1);
  });

  it('kapanış fişi adisyon yazıcısına gider ve nakitte çekmeceyi açar', () => {
    const jobs = receiptJobs(kit(), 'op', ticket(), [line('a', 'pide', 'Pide', 2, 12000), line('b', 'ayran', 'Ayran', 1, 3000)], [{ name: 'Nakit', amount: 27000, tendered: 30000, change: 3000, openDrawer: true }], 'Mine', true);
    expect(jobs.map((j) => [j.printer.name, j.kind, j.document?.openDrawer])).toEqual([['Kasa', 'RECEIPT', true]]);
    expect(text(jobs[0])).toContain('Pide');
    expect(text(jobs[0])).toContain('Nakit');
  });

  it('adisyona yazılmış uçuş kesintide basılan fişte de yer alır', () => {
    const jobs = receiptJobs(kit(), 'op', ticket({ boardingPass: { flight: 'AC834', from: 'YUL', to: 'FRA', seat: '1A' } }), [line('a', 'pide', 'Pide', 2, 12000)], [{ name: 'Nakit', amount: 27000, openDrawer: true }], 'Mine', true);
    expect(text(jobs[0])).toContain('Uçuş: AC834 YUL-FRA 1A');
  });

  it('adisyon kapanmıyorsa yalnız çekmece açılır', () => {
    const jobs = receiptJobs(kit(), 'op', ticket(), [line('a', 'pide', 'Pide', 2, 12000)], [{ name: 'Nakit', amount: 10000, openDrawer: true }], 'Mine', false);
    expect(jobs.map((j) => [j.kind, j.id])).toEqual([['DRAWER', 'op:DRAWER']]);
    expect(receiptJobs(kit({ paymentDrawer: false }), 'op', ticket(), [], [{ name: 'Nakit', amount: 10000, openDrawer: true }], 'Mine', false)).toEqual([]);
  });

  it('işaretler yalnız basılanları ve mutfakta toplam adedi taşır', () => {
    const jobs = [
      ...kitchenJobs(kit(), 'op', ticket(), [line('a', 'pide', 'Pide', 2, 12000), line('b', 'ayran', 'Ayran', 1, 3000)], 'Mine'),
      ...receiptJobs(kit(), 'op', ticket(), [line('a', 'pide', 'Pide', 2, 12000)], [{ name: 'Nakit', amount: 24000, openDrawer: true }], 'Mine', true),
    ];
    const ok = Object.fromEntries(jobs.map((j) => [j.id, { ok: true }]));
    expect(printedMarks(jobs, ok).sort()).toEqual([`${OVEN}:KITCHEN:2000`, `${BAR}:KITCHEN:1000`, `${TILL}:RECEIPT`, 'DRAWER'].sort());
    expect(printedMarks(jobs, { ...ok, [jobs[1].id]: { ok: false }, [jobs[2].id]: { ok: false } })).toEqual([`${OVEN}:KITCHEN:2000`]);
  });

  it('aynı kalem ikinci kez mutfağa basılmaz; artan adet basılır', () => {
    const store = new Mem();
    const lines = [line('a', 'pide', 'Pide', 2, 12000)];
    expect(unsentLines('t1', lines, store)).toHaveLength(1);
    markSent('t1', lines, store);
    expect(unsentLines('t1', lines, store)).toEqual([]);
    expect(unsentLines('t1', [line('a', 'pide', 'Pide', 3, 12000)], store).map((l) => l.quantity)).toEqual([1]);
  });

  it('paket saklanır ve bozuk kayıt yok sayılır', () => {
    const store = new Mem();
    expect(loadKit(store)).toBeNull();
    saveKit(kit(), store);
    expect(loadKit(store)?.billPrinterId).toBe(TILL);
    store.setItem('ik.pos.printkit', '{bozuk');
    expect(loadKit(store)).toBeNull();
  });
});

describe('kesikte basılan fişte menü bileşenlerinin KDV’si', () => {
  type View = Parameters<typeof toLocalLines>[0];
  /** Başlığı %10 olan menü: ızgara 200,00 (%10) ve içecek 100,00 (%20). */
  const menu = (drink: { taxRateBp?: number; total?: number }, over: object = {}): View => [{
    id: 'm', menuItemId: 'menu', name: 'Menü', kind: 'SET', quantity: 1, unitPrice: 0, total: 0, displayUnitPrice: 30_000, displayTotal: 30_000, netTotal: 30_000, taxRateBp: 1000, note: null,
    children: [
      { kind: 'COMPONENT', name: 'Izgara', quantity: 1, groupName: null, total: 20_000, taxRateBp: 1000 },
      { kind: 'COMPONENT', name: 'İçecek', quantity: 1, groupName: null, total: 10_000, ...drink },
    ],
    ...over,
  }];
  const receipt = (view: View, t: LocalTicket) => text(receiptJobs(kit(), 'op', t, toLocalLines(view), [{ name: 'Nakit', amount: t.total }], 'Mine', true)[0]);
  const plain = ticket({ total: 30_000 });

  it('her bileşen kendi oranında yazılır: %10 → 181,82 + 18,18; %20 → 83,33 + 16,67', () => {
    const view = menu({ taxRateBp: 2000 });
    expect(localTaxes(plain, toLocalLines(view))).toEqual([{ rateBp: 1000, base: 18_182, tax: 1_818 }, { rateBp: 2000, base: 8_333, tax: 1_667 }]);
    expect(receipt(view, plain)).toMatch(/KDV %[\s\S]*%10[\s\S]*181,82[\s\S]*%20[\s\S]*83,33[\s\S]*16,67/);
  });

  it('kampanya ve servis bedeli oranlara tutarlarıyla dağılır: 300,00 − 30,00 + 27,00', () => {
    // Izgara 180,00 + 18,00 = 198,00 (%10), içecek 90,00 + 9,00 = 99,00 (%20).
    const view = menu({ taxRateBp: 2000 }, { netTotal: 27_000, promo: { amount: 3_000 } });
    expect(localTaxes(ticket({ total: 29_700, promoTotal: 3_000, serviceChargeTotal: 2_700 }), toLocalLines(view))).toEqual([{ rateBp: 1000, base: 18_000, tax: 1_800 }, { rateBp: 2000, base: 8_250, tax: 1_650 }]);
  });

  it.each<[string, View]>([
    ['bileşenin oranı gelmedi (eski sunucu)', menu({})],
    ['bileşenin tutarı gelmedi', menu({ taxRateBp: 2000, total: undefined }, { total: 10_000 })],
    ['bileşenler menünün tutarını tutmuyor', menu({ taxRateBp: 2000, total: 9_000 })],
    ['bileşen listesi boş', menu({}, { children: [], total: 30_000 })],
    ['ikinci kasa seçimlerin oranını bilmiyor', menu({}, { kind: 'ITEM', children: [], total: 30_000, localTaxIncomplete: true })],
  ])('%s: fişte KDV tablosu basılmaz, tutar basılır', (_, view) => {
    // Yanında oranı bilinen kalem olsa da eksik tablo basılmaz.
    const view2 = [...view, { ...line('b', 'ayran', 'Ayran', 1, 3000) }];
    const t = ticket({ total: 33_000 });
    expect(localTaxes(t, toLocalLines(view2))).toEqual([]);
    const paper = receipt(view2, t);
    expect(paper).not.toContain('KDV %');
    expect(paper).toContain('330,00');
  });

  it('oranı gelmeyen ücretsiz bileşen tabloyu düşürmez', () => {
    const view = menu({ total: 0 }, { displayTotal: 20_000, displayUnitPrice: 20_000, netTotal: 20_000 });
    expect(localTaxes(ticket({ total: 20_000 }), toLocalLines(view))).toEqual([{ rateBp: 1000, base: 18_182, tax: 1_818 }]);
  });
});

describe('kasa uygulamasıyla yazdırma kanalı', () => {
  const job = (id: string): TillJob => ({ id, kind: 'KITCHEN', printer: { id: OVEN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42 }, document: { columns: 42, lines: [] }, copies: 1, at: 0 });
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, sleep: async (ms: number) => { t += ms; } };
  };

  it.each([0, 1])('Windows fiş aktarım sınırı +%i karakterde eski işi ve çekmeceyi korur', async extra => {
    const store = new Mem();
    const now = () => 1_800_000_000_000;
    const existing = job('old');
    const drawer = { ...job('drawer'), kind: 'DRAWER' as const };
    const size = () => JSON.stringify({ now: now(), jobs: [existing, drawer] }).length;
    existing.printer.name += 'x'.repeat(4_000_000 + extra - size());
    const old = JSON.stringify([existing]);
    store.setItem(QUEUE_KEY, old);
    store.setItem(TILL_KEY, JSON.stringify({ at: now() }));
    const sleep = vi.fn(async () => {
      const jobs = JSON.parse(store.getItem(QUEUE_KEY)!);
      store.setItem(QUEUE_KEY, '[]');
      if (JSON.stringify({ now: now(), jobs }).length <= 4_000_000) {
        store.setItem(RESULT_KEY, JSON.stringify({ drawer: { ok: true, at: now() } }));
      } else throw new Error('Kasa sınırı aşıldı');
    });
    const r = await printOnTill([drawer], { store, now, sleep });
    if (extra) {
      expect(r.drawer.code).toBe('DRIVER_ERROR');
      expect(sleep).not.toHaveBeenCalled();
      expect(store.getItem(QUEUE_KEY) === old).toBe(true);
      expect(store.getItem(RESULT_KEY)).toBeNull();
    } else {
      expect(r.drawer.ok).toBe(true);
      expect(sleep).toHaveBeenCalledOnce();
    }
  });

  it.each(['RECEIPT', 'DRAWER'] as const)('geç gelen başarılı %s yanıtıyla aynı işi ikinci kez sıraya koymaz', async kind => {
    const store = new Mem();
    const c = clock();
    const id = 'op:' + kind;
    const result = { ok: true, at: c.now() };
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    store.setItem(RESULT_KEY, JSON.stringify({ [id]: result }));
    const other = job('other');
    store.setItem(QUEUE_KEY, JSON.stringify([other]));
    const r = await printOnTill([{ ...job(id), kind }], { store, ...c });
    expect(r[id]).toEqual(result);
    expect(JSON.parse(store.getItem(QUEUE_KEY)!)).toEqual([other]);
  });

  it.each(['RECEIPT', 'DRAWER'] as const)('kasa %s işini aldıktan sonra yanıt beklerken aynı işi tekrar göndermez', async kind => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const item = { ...job('claimed'), kind };
    const sleep = async () => {
      store.setItem(QUEUE_KEY, '[]');
      const second = await printOnTill([item], { store, ...c, timeoutMs: 50 });
      expect(second.claimed.code).toBe('DELIVERY_UNKNOWN');
      expect(store.getItem(QUEUE_KEY)).toBe('[]');
      store.setItem(RESULT_KEY, JSON.stringify({ claimed: { ok: true, at: c.now() } }));
    };
    const first = await printOnTill([item], { store, now: c.now, sleep });
    expect(first.claimed.ok).toBe(true);
  });

  it('kasa aldıktan sonra süre dolarsa geç gelen yanıta kadar komutu saklar', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const item = { ...job('drawer'), kind: 'DRAWER' as const };
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      store.setItem(QUEUE_KEY, '[]');
    };
    const first = await printOnTill([item], { store, now: c.now, sleep, claimedTimeoutMs: 50 });
    expect(first.drawer.code).toBe('DELIVERY_UNKNOWN');
    const retry = await printOnTill([item], { store, ...c, timeoutMs: 50 });
    expect(retry.drawer.code).toBe('DELIVERY_UNKNOWN');
    store.setItem(RESULT_KEY, JSON.stringify({ drawer: { ok: true, at: c.now() } }));
    expect((await printOnTill([item], { store, ...c })).drawer.ok).toBe(true);
    expect(store.getItem(QUEUE_KEY)).toBe('[]');
  });

  it('yer kalmadığı için kuyruk yazılamazsa hiç gönderilmemiş işi beklemede bırakmaz', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const write = store.setItem.bind(store);
    store.setItem = (key, value) => {
      if (key === QUEUE_KEY) throw new Error('Dolu');
      write(key, value);
    };
    const first = await printOnTill([job('new')], { store, ...c });
    expect(first.new.code).toBe('DRIVER_ERROR');
    store.setItem = write;
    for (let i = 0; i < 2; i++) {
      const retry = await printOnTill([job('new')], { store, ...c, timeoutMs: 50 });
      expect(retry.new.code).toBe('TIMEOUT');
    }
  });

  it('sekmeler arasında yalnız kuyruk ve sonuç yazımlarını kilitler, yazıcı beklerken kilidi bırakır', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    let locked = false;
    const writes: boolean[] = [];
    const write = store.setItem.bind(store);
    store.setItem = (key, value) => { writes.push(locked); write(key, value); };
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, run: () => unknown) => {
      locked = true;
      try { return await run(); } finally { locked = false; }
    } } });
    try {
      const sleep = async (ms: number) => { expect(locked).toBe(false); await c.sleep(ms); };
      const result = await printOnTill([job('a')], { store, now: c.now, sleep, timeoutMs: 20 });
      expect(result.a.code).toBe('TIMEOUT');
      expect(writes.length).toBeGreaterThan(0);
      expect(writes.every(Boolean)).toBe(true);
    } finally { vi.unstubAllGlobals(); }
  });

  it('sekme kilidi reddedilirse kilitsiz yazmaz ve teslimi belirsiz tutar', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    vi.stubGlobal('navigator', { locks: { request: async () => { throw new Error('Kilit yok'); } } });
    try {
      const result = await printOnTill([job('a')], { store, ...c });
      expect(result.a.code).toBe('DELIVERY_UNKNOWN');
      expect(store.getItem(QUEUE_KEY)).toBeNull();
      expect(store.getItem(RESULT_KEY)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(['kilit', 'depo'])('%s yanıt vermeyince fişi belirsiz bırakır ve geç gelen izinle yazmaz', async wait => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const request = {} as IDBOpenDBRequest;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let unlocked = false;
    vi.useFakeTimers();
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('indexedDB', { open: () => request });
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, run: () => unknown) => {
      if (wait === 'kilit') await gate;
      try { return await run(); } finally { unlocked = true; }
    } } });
    try {
      let code: string | undefined;
      const result = printOnTill([job('x')], { store, ...c }).then(r => { code = r.x.code; });
      await vi.advanceTimersByTimeAsync(3000);
      expect(code).toBe('DELIVERY_UNKNOWN');
      if (wait === 'depo') expect(unlocked).toBe(true);
      release();
      request.onerror?.(new Event('error'));
      await vi.advanceTimersByTimeAsync(100);
      await result;
      expect(store.getItem(QUEUE_KEY)).toBeNull();
      expect(store.getItem(RESULT_KEY)).toBeNull();
    } finally { vi.useRealTimers(); vi.unstubAllGlobals(); }
  });

  it.each([true, false])('diğer sekmenin son yazımını görmeden sırayı değiştirmez (yazım ulaştı: %s)', async arrives => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('navigator', { locks: { request: async (_key: string, run: () => unknown) => run() } });
    const db = createPosDb();
    try {
      await db.put('meta', { id: 'other-tab', at: Date.now() }, 'ik.pos.lp.rev');
      const read = store.getItem.bind(store);
      const old = job('old');
      let checked = 0;
      store.getItem = key => {
        if (key === 'ik.pos.lp.rev' && ++checked === 2 && arrives) {
          store.setItem(QUEUE_KEY, JSON.stringify([old]));
          store.setItem(key, 'other-tab');
        }
        return read(key);
      };
      const result = await printOnTill([job('new')], { store, ...c, timeoutMs: 50 });
      expect(result.new.code).toBe(arrives ? 'TIMEOUT' : 'DELIVERY_UNKNOWN');
      expect(read(QUEUE_KEY)).toBe(arrives ? JSON.stringify([old]) : null);
      if (arrives) expect(await db.get('meta', 'ik.pos.lp.rev')).toMatchObject({ id: read('ik.pos.lp.rev') });
      else expect(read(RESULT_KEY)).toBeNull();
    } finally {
      db.close();
      vi.unstubAllGlobals();
    }
  });

  it.each(['{', 'null', '[]', '{"drawer":{"ok":true}}'])('okunamayan sonucu boş sayarak çekmeceyi yeniden açmaz: %s', async raw => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    store.setItem(RESULT_KEY, raw);
    const item = { ...job('drawer'), kind: 'DRAWER' as const };
    const reply = await printOnTill([item], { store, ...c, timeoutMs: 50 });
    expect(reply.drawer.code).toBe('DELIVERY_UNKNOWN');
    expect(store.getItem(QUEUE_KEY)).toBeNull();
    expect(store.getItem(RESULT_KEY)).toBe(raw);
  });

  it('sonuç okunamazken başka bir fişin başarılı yanıtını silmez', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const read = store.getItem.bind(store);
    const result = JSON.stringify({ old: { ok: true, at: c.now() } });
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      store.setItem(QUEUE_KEY, '[]');
      store.setItem(RESULT_KEY, result);
      store.getItem = key => {
        if (key === RESULT_KEY) throw new Error('Okunamadı');
        return read(key);
      };
    };
    const reply = await printOnTill([job('new')], { store, now: c.now, sleep, claimedTimeoutMs: 50 });
    expect(reply.new.code).toBe('DELIVERY_UNKNOWN');
    expect(read(RESULT_KEY)).toBe(result);
  });

  it('karışık grupta yalnız sonucu olmayan işi bir kez yollar', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    store.setItem(RESULT_KEY, JSON.stringify({ old: { ok: true, at: c.now() } }));
    const sent: string[] = [];
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      sent.push(...(JSON.parse(store.getItem(QUEUE_KEY)!) as TillJob[]).map(item => item.id));
      store.setItem(QUEUE_KEY, '[]');
      store.setItem(RESULT_KEY, JSON.stringify({ fresh: { ok: true, at: c.now() } }));
    };
    const result = await printOnTill([job('old'), job('fresh'), job('fresh')], { store, now: c.now, sleep });
    expect(result).toMatchObject({ old: { ok: true }, fresh: { ok: true } });
    expect(sent).toEqual(['fresh']);
  });

  it('yeni iş yazılamazsa zaten sırada bekleyen çekmeceyi basılmadı saymaz', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const drawer: TillJob = { ...job('old'), kind: 'DRAWER' };
    store.setItem(QUEUE_KEY, JSON.stringify([drawer]));
    store.setItem = () => { throw new Error('Dolu'); };
    const results = await printOnTill([drawer, job('fresh')], { store, ...c });
    expect(results.old.code).toBe('DELIVERY_UNKNOWN');
    expect(results.fresh.code).toBe('DRIVER_ERROR');
  });

  it('kasa bağlantısı kesilse de önceki başarılı yanıtı korur', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(RESULT_KEY, JSON.stringify({ old: { ok: true, at: c.now() } }));
    const results = await printOnTill([job('old'), job('fresh')], { store, ...c });
    expect(results.old.ok).toBe(true);
    expect(results.fresh.code).toBe('NO_TILL');
    expect(store.getItem(QUEUE_KEY)).toBeNull();
  });

  it('ikinci çağrının süresi dolduğunda önceki çağrının bekleyen işini geri çekmez', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const drawer: TillJob = { ...job('drawer'), kind: 'DRAWER' };
    store.setItem(QUEUE_KEY, JSON.stringify([drawer]));
    const r = await printOnTill([drawer, job('new')], { store, ...c, timeoutMs: 500, claimedTimeoutMs: 1000 });
    expect(r.drawer.code).toBe('DELIVERY_UNKNOWN');
    expect(r.new.code).toBe('TIMEOUT');
    expect(JSON.parse(store.getItem(QUEUE_KEY)!)).toEqual([drawer]);
  });

  it('okunamayan kuyruğun üzerine yazmaz ve çekmece işini tekrarlanabilir saymaz', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    store.setItem(QUEUE_KEY, '[{"id":"drawer"');
    const r = await printOnTill([{ ...job('drawer'), kind: 'DRAWER' }], { store, ...c });
    expect(r.drawer.code).toBe('DELIVERY_UNKNOWN');
    expect(store.getItem(QUEUE_KEY)).toBe('[{"id":"drawer"');
  });

  it('kasa uygulaması yoksa iş kuyruğa yazılmaz', async () => {
    const store = new Mem();
    const c = clock();
    expect(tillAlive(store, c.now())).toBe(false);
    const r = await printOnTill([job('j1')], { store, ...c });
    expect(r.j1).toMatchObject({ ok: false, code: 'NO_TILL' });
    expect(store.getItem(QUEUE_KEY)).toBeNull();
  });

  it('kasa basınca sonuç döner', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      const q = JSON.parse(store.getItem(QUEUE_KEY) ?? '[]') as TillJob[];
      if (q.length) {
        store.setItem(QUEUE_KEY, '[]');
        store.setItem(RESULT_KEY, JSON.stringify(Object.fromEntries(q.map((j) => [j.id, { ok: true, at: c.now() }]))));
      }
    };
    const r = await printOnTill([job('j1'), job('j2')], { store, now: c.now, sleep });
    expect(r).toMatchObject({ j1: { ok: true }, j2: { ok: true } });
    expect(JSON.parse(store.getItem(RESULT_KEY)!)).toEqual({});
  });

  it('kasa işi almazsa iş geri çekilir (sonradan basılmasın)', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const r = await printOnTill([job('j1')], { store, ...c, timeoutMs: 1000 });
    expect(r.j1).toMatchObject({ ok: false, code: 'TIMEOUT' });
    expect(JSON.parse(store.getItem(QUEUE_KEY)!)).toEqual([]);
  });

  it('kasa işi alıp yanıt vermezse sonuç bilinmiyor sayılır', async () => {
    const store = new Mem();
    const c = clock();
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const sleep = async (ms: number) => { await c.sleep(ms); store.setItem(QUEUE_KEY, '[]'); };
    const r = await printOnTill([job('j1')], { store, now: c.now, sleep, timeoutMs: 1000, claimedTimeoutMs: 3000 });
    expect(r.j1).toMatchObject({ ok: false, code: 'DELIVERY_UNKNOWN' });
  });

  it('fırın çıktısı başarılı olsa da kasada bulunmayan bar yazıcısını adlandırır', async () => {
    const store = new Mem();
    const c = clock();
    saveKit(kit({ printers: kit().printers.filter(p => p.id !== BAR) }), store);
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      store.setItem(RESULT_KEY, JSON.stringify({ [`partial:${OVEN}:KITCHEN`]: { ok: true, at: c.now() } }));
    };
    const view = { ...ticket(), lines: [
      { ...line('a', 'pide', 'Pide', 2, 12000), queued: true },
      { ...line('b', 'ayran', 'Ayran', 1, 3000), queued: true },
    ] };
    const report = await printLocally('partial', view, 'Mine', null, { store, now: c.now, sleep });
    expect(report.missingStations).toEqual(['Bar']);
    expect(report.marks).toEqual([`${OVEN}:KITCHEN:2000`]);
  });

  it.each([['EUR', 'EUR'], [undefined, 'TRY']] as const)('fişe ödeme birimi gider, eski kayıtta paket kullanılır (%s)', async (paymentCurrency, currency) => {
    const store = new Mem();
    const c = clock();
    saveKit(kit(), store);
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      const payment = { methodId: 'cash', amount: 27000, closes: true, paymentCurrency };
      await printLocally('birim', { ...ticket(), lines: [line('a', 'pide', 'Pide', 1, 27000)] }, 'Mine', payment, {
        store, now: c.now, sleep: c.sleep,
      });
      expect(render.mock.calls.at(-1)?.[2]).toMatchObject({ currency, total: 27000, paidTotal: 27000 });
      expect(loadKit(store)?.currency).toBe('TRY');
    } finally { render.mockRestore(); }
  });

  it.each([[3000, 50000, 20000], [3000, 30000, 0], [0, 50000, 23000]])('yerel fişte bahşiş para üstüne katılmaz (%i)', async (tip, tendered, change) => {
    const store = new Mem();
    const c = clock();
    saveKit(kit(), store);
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      const payment = { methodId: 'cash', amount: 27000, tendered, tip, closes: true };
      await printLocally('bahsis', { ...ticket(), lines: [line('a', 'pide', 'Pide', 1, 27000)] }, 'Mine', payment, {
        store, now: c.now, sleep: c.sleep,
      });
      expect(render.mock.calls.at(-1)?.[2]).toMatchObject({
        total: 27000, paidTotal: 27000, payments: [{ amount: 27000, tendered, change, ...(tip && { tip }) }],
      });
    } finally { render.mockRestore(); }
  });

  it('bekleyen ilk taksit farklı birimdeyse fişi sunucuya bırakır', async () => {
    const store = new Mem();
    const c = clock();
    saveKit(kit(), store);
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const view = { ...ticket({ paidTotal: 10000 }), lines: [line('a', 'pide', 'Pide', 1, 27000)] };
    const result = await printLocally('son', view, 'Mine', {
      methodId: 'card', amount: 17000, closes: true, paymentCurrency: 'EUR',
    }, { store, now: c.now, sleep: c.sleep, earlier: [{
      seq: 1, opId: 'ilk', terminalId: 'k', ticketId: view.id, kind: 'COMMAND', paymentCurrency: 'USD',
      membershipId: 'm', staffName: 'Mine', createdAt: view.openedAt, offline: true, state: 'queued', attempts: 0,
      cmd: { type: 'PAY', paymentMethodId: 'cash', mode: 'AMOUNT', amount: 10000 },
    }] });
    expect(result.receiptDeferred).toBe(true);
    expect(result.jobs).toBe(0);
  });

  it('kesikte eklenen kalemleri basar, işaretleri döndürür ve ikinci kez basmaz', async () => {
    const store = new Mem();
    const c = clock();
    saveKit(kit(), store);
    const sleep = async (ms: number) => {
      await c.sleep(ms);
      store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
      const q = JSON.parse(store.getItem(QUEUE_KEY) ?? '[]') as TillJob[];
      if (q.length) {
        store.setItem(QUEUE_KEY, '[]');
        store.setItem(RESULT_KEY, JSON.stringify(Object.fromEntries(q.map((j) => [j.id, { ok: true, at: c.now() }]))));
      }
    };
    store.setItem(TILL_KEY, JSON.stringify({ at: c.now() }));
    const view = { ...ticket(), lines: [
      { ...line('old', 'pide', 'Eski pide', 1, 12000), queued: false },
      { ...line('tmp1', 'pide', 'Pide', 2, 12000), queued: true },
    ] };
    const first = await printLocally('op1', view, 'Mine', null, { store, now: c.now, sleep });
    expect(first.marks).toEqual([`${OVEN}:KITCHEN:2000`]);
    expect(first.kitchen.map((l) => l.name)).toEqual(['Pide']);
    const second = await printLocally('op2', view, 'Mine', null, { store, now: c.now, sleep });
    expect(second.jobs).toBe(0);
    const pay = await printLocally('op3', view, 'Mine', { methodId: 'cash', amount: 36000, tendered: 40000, closes: true }, { store, now: c.now, sleep });
    expect(pay.marks.sort()).toEqual([`${TILL}:RECEIPT`, 'DRAWER'].sort());
  });
});

describe('kesintide paylı kapanış', () => {
  const rows = [line('a', 'pide', 'Pide', 1, 27000)];
  const last = [{ name: 'Son kart', amount: 17000 }];
  it('birimleri uyuşmayan tahsilatları tek satış fişinde toplamaz', () => {
    const sale = ticket({ paidTotal: 10000, payments: [{ name: 'Nakit', amount: 10000, paymentCurrency: 'EUR' }] });
    const jobs = receiptJobs(kit(), 'fark', sale, rows, [{ ...last[0], paymentCurrency: 'USD', openDrawer: true }], 'Mine', true);
    expect(jobs.map(job => job.kind)).toEqual(['DRAWER']);
  });

  it('önceki satırlar ödenen tutarı aşsa bile farklı birimi özetin arkasında gizlemez', () => {
    const sale = ticket({ paidTotal: 10000, payments: [
      { name: 'Nakit', amount: 10000, paymentCurrency: 'USD' },
      { name: 'Kart', amount: 10000, paymentCurrency: 'EUR' },
    ] });
    const jobs = receiptJobs(kit(), 'ozet', sale, rows, [{ ...last[0], paymentCurrency: 'USD' }], 'Mine', true);
    expect(jobs).toEqual([]);
  });

  it('adisyonun kayıtlı birimi ödeme ile çelişiyorsa fişi erteler', () => {
    const sale = ticket({ currency: 'EUR', paidTotal: 10000 });
    const jobs = receiptJobs(kit(), 'kayit', sale, rows, [{ ...last[0], paymentCurrency: 'USD' }], 'Mine', true);
    expect(jobs).toEqual([]);
  });

  it('ilk nakdi ve son kartı ayrı gösterir, eski nakit çekmeceyi yeniden açmaz', () => {
    const sale = ticket({ paidTotal: 10000, payments: [
      { name: 'İlk nakit', amount: 10000, openDrawer: true, status: 'SUCCESS' },
      { name: 'İptal kart', amount: 10000, status: 'VOIDED' },
    ] });
    const jobs = receiptJobs(kit(), 'op', sale, rows, last, 'Mine', true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].document?.openDrawer).toBeFalsy();
    expect(text(jobs[0])).toContain('İlk nakit');
    expect(text(jobs[0])).toContain('Son kart');
    expect(text(jobs[0])).not.toContain('İptal kart');
  });

  it('iki payın bahşişi ayrı kalır, iptal edilen bahşiş kapanışa girmez', () => {
    const sale = ticket({ paidTotal: 10000, payments: [
      { name: 'Nakit', amount: 10000, tip: 500, status: 'SUCCESS' },
      { name: 'İptal', amount: 10000, tip: 900, status: 'VOIDED' },
    ] });
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      const jobs = receiptJobs(kit(), 'pay', sale, rows, [{ ...last[0], tip: 700 }], 'Mine', true);
      expect(jobs).toHaveLength(1);
      expect(render.mock.calls[0][2]).toMatchObject({
        total: 27000, paidTotal: 27000,
        payments: [{ amount: 10000, tip: 500 }, { amount: 17000, tip: 700 }],
      });
    } finally { render.mockRestore(); }
  });

  it('kesintide kapanış fişi ilk ödemenin döviz tutarını ve işlem kurunu korur', () => {
    const sale = ticket({ paidTotal: 10000, payments: [
      { name: 'Nakit', amount: 10000, tendered: 10000, foreign: { code: 'EUR', amount: 250, rate: 40 }, status: 'SUCCESS' },
      { name: 'İptal', amount: 10000, foreign: { code: 'USD', amount: 400, rate: 25 }, status: 'VOIDED' },
    ] });
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      const jobs = receiptJobs(kit(), 'fx', sale, rows, last, 'Mine', true);
      expect(jobs).toHaveLength(1);
      expect(render).toHaveBeenCalledOnce();
      expect(render.mock.calls[0][2]).toMatchObject({ payments: [
        { name: 'Nakit', amount: 10000, foreign: { code: 'EUR', amount: 250, rate: 40 } },
        { name: 'Son kart', amount: 17000 },
      ] });
      expect(jobs[0].document?.openDrawer).toBeFalsy();
    } finally { render.mockRestore(); }
  });

  it('diğer kasanın özetindeki bahşişi son karta ya da bilinen nakde eklemez', () => {
    const sale = ticket({ paidTotal: 10000, tipTotal: 800, payments: [
      { name: 'Nakit', amount: 4000, tip: 300, status: 'SUCCESS' },
    ] });
    const render = vi.spyOn(renderer, 'renderReceipt');
    try {
      expect(receiptJobs(kit(), 'ozet', sale, rows, last, 'Mine', true)).toHaveLength(1);
      expect(render.mock.calls[0][2]).toMatchObject({ payments: [
        { name: 'Önceki ödemeler', amount: 6000, tip: 500 },
        { name: 'Nakit', amount: 4000, tip: 300 },
        { name: 'Son kart', amount: 17000 },
      ] });
    } finally { render.mockRestore(); }
  });

  it('eski tahsilatın yöntemi bilinmiyorsa son karta yüklemez', () => {
    const [bill] = receiptJobs(kit(), 'op', ticket({ paidTotal: 10000 }), rows, last, 'Mine', true);
    expect(text(bill)).toContain('Önceki ödemeler');
    expect(text(bill)).toContain('Son kart');
  });

  it.each([{ pendingTotal: 10000 }, { paidTotal: 10000, localReceiptDeferred: true }, { paidTotal: 9000 }])(
    'önceki pay kesin değilse kapandı fişi basmaz %#', previous => {
      expect(receiptJobs(kit(), 'op', ticket(previous), rows, last, 'Mine', true)).toEqual([]);
    });

  it('700 gram basılı ve 300 gram baskıdayken yalnız eklenen miktarı çıkarır', () => {
    const store = new Mem();
    const item = (qty: number) => line('a', 'pide', 'Pide', qty, 12000);
    markSent('t1', [item(0.7)], store);
    const earlier: Parameters<typeof unsentLines>[3] = [{
      seq: 1, opId: 'print', terminalId: 'k', ticketId: 't1', kind: 'COMMAND',
      membershipId: 'm', staffName: 'Mine', createdAt: ticket().openedAt, offline: true, state: 'queued', attempts: 0,
      hubPrint: { state: 'printing', lines: [{ id: 'a', quantity: 0.3 }], marks: [], label: 'Pide', at: 1 },
    }];
    expect(unsentLines('t1', [item(1)], store, earlier)).toEqual([]);
    expect(unsentLines('t1', [item(1.125)], store, earlier).map(l => l.quantity)).toEqual([0.125]);
  });
});

describe('çevrimdışı kapanış logosu', () => {
  const logo = { stride: 1, height: 1, bits: 'gA==' };
  const bill = (k: PrintKit) => receiptJobs(k, 'op', ticket(), [line('a', 'pide', 'Pide', 1, 27000)],
    [{ name: 'Nakit', amount: 27000, openDrawer: true }], 'Mine', true)[0].document!;
  it.each([32, 42, 48] as const)('%i sütunlu yazıcı kendi logosunu tek kez basar', columns => {
    const k = kit({ billLogoByColumns: { [columns]: logo } });
    k.settings.logoOnReceipt = true;
    k.printers.find(p => p.id === TILL)!.columns = columns;
    const store = new Mem();
    saveKit(k, store);
    const doc = bill(loadKit(store)!);
    expect(doc.lines.filter(l => l.kind === 'image')).toEqual([{ kind: 'image', raster: logo, align: 'center' }]);
    expect(doc.openDrawer).toBe(true);
  });
  it.each(['ayar', 'şablon', 'eksik', 'sütun', 'boş', 'boyut', 'bozuk'])('%s durumunda fişi ve çekmeceyi kaybetmez', reason => {
    const k = kit();
    k.settings.logoOnReceipt = reason !== 'ayar';
    if (reason === 'şablon') k.blocks.bill = k.blocks.bill.filter(b => b.type !== 'LOGO');
    if (reason !== 'eksik') k.billLogoByColumns = { [reason === 'sütun' ? 32 : 42]: {
      ...logo, height: reason === 'boyut' ? 161 : 1,
      bits: reason === 'boş' ? 'AA==' : reason === 'bozuk' ? '!!!!' : logo.bits,
    } };
    const doc = bill(k);
    expect(doc.lines.some(l => l.kind === 'image')).toBe(false);
    expect(doc.lines.some(l => l.text?.includes('Pide'))).toBe(true);
    expect(doc.openDrawer).toBe(true);
  });
});

it('eşleme değişirse eski kasanın yazıcı ve logo paketini bırakmaz', () => {
  try {
    writeTerminalToken('ipt_first');
    saveKit(kit());
    writeTerminalToken('ipt_first');
    expect(loadKit()?.billPrinterId).toBe(TILL);
    writeTerminalToken('ipt_second');
    expect(loadKit()).toBeNull();
    saveKit(kit());
    writeTerminalToken(null);
    expect(loadKit()).toBeNull();
  } finally { writeTerminalToken(null); localStorage.removeItem('ik.pos.printkit'); }
});

it('logo sığmayınca eski fiş yerine güncel şablonu logosuz saklar', () => {
  const store = new Mem();
  saveKit(kit({ footer: 'Eski' }), store);
  const put = store.setItem.bind(store);
  store.setItem = (k, v) => {
    if (v.includes('billLogoByColumns')) throw new DOMException('Dolu', 'QuotaExceededError');
    put(k, v);
  };
  saveKit(kit({ footer: 'Yeni', billLogoByColumns: { 32: { stride: 1, height: 1, bits: 'gA==' } } }), store);
  expect(loadKit(store)?.footer).toBe('Yeni');
  expect(loadKit(store)?.billLogoByColumns).toBeUndefined();
});

describe('çevrimdışı fiş seçenekleri', () => {
  function configured() {
    const k = kit({ itemNames: { pide: { en: 'Flatbread', de: 'Fladenbrot' } }, weighedItemIds: [], settings: { singleTicket: true, printOnCloseTable: true } });
    const items = k.blocks.kitchen.find(b => b.type === 'ITEMS')!;
    items.options = { ...items.options, mergeSame: true, secondLanguage: 'en' };
    const bill = k.blocks.bill.find(b => b.type === 'ITEMS')!;
    bill.options = { ...bill.options, mergeSame: true };
    return k;
  }
  const pair = () => ['a', 'b'].map(id => line(id, 'pide', 'Pide', 1, 12000));
  const kitchen = (k: PrintKit, lines: LocalLine[]) => text(kitchenJobs(k, 'op', ticket(), lines, 'Mine')[0]);
  const bill = (k: PrintKit, lines: LocalLine[]) => text(receiptJobs(k, 'op', ticket({ total: 24000 }), lines,
    [{ name: 'Nakit', amount: 24000, openDrawer: false }], 'Mine', true)[0]);

  it('aynı ürünü yalnız çıktıda toplar, istasyonun dilini basar, kapalıyken diğer adı göstermez', () => {
    const k = configured();
    const lines = pair();
    k.blocks.kitchenByStation['s-oven'] = k.blocks.kitchen.map(b => b.type === 'ITEMS'
      ? { ...b, options: { ...b.options, secondLanguage: 'de' } } : b);
    const out = kitchen(k, lines);
    expect(out).toContain('Fladenbrot');
    expect(out).not.toContain('Flatbread');
    expect(out).toContain('2 x Pide');
    expect(bill(k, lines).match(/Pide/g)).toHaveLength(1);
    expect(lines).toEqual(pair());
    k.blocks.kitchenByStation['s-oven'] = defaultBlocks('KITCHEN');
    expect(kitchen(k, lines)).not.toMatch(/Flatbread|Fladenbrot/);
  });

  it('seçeneğin fiş tercihi: ücretsiz seçenek hesapta, her seçenek mutfakta gizlenir; ücretli hesapta hep yazılır', () => {
    const children = [['az', 'Az pişmiş', 0], ['pecete', 'Peçete', 0], ['kasar', 'Kaşar', 500]].map(([optionId, name, price]) =>
      ({ kind: 'OPTION', name: name as string, quantity: 1, groupName: 'Ek', optionId: optionId as string, unitPrice: price as number, priceDelta: price as number }));
    const lines = toLocalLines([{ id: 'a', menuItemId: 'pide', name: 'Pide', quantity: 1, unitPrice: 12000, total: 12500, taxRateBp: 1000, note: null, children }]);
    const k = kit({ hiddenOptions: { bill: ['az', 'kasar'], kitchen: ['pecete'] } });
    expect(bill(k, lines)).not.toContain('Az pişmiş');
    expect(bill(k, lines)).toContain('Peçete');
    expect(bill(k, lines)).toContain('Kaşar');
    expect(kitchen(k, lines)).not.toContain('Peçete');
    expect(kitchen(k, lines)).toContain('Az pişmiş');
    expect(kitchen(kit(), lines)).toContain('Peçete');
  });

  it('aynı adla satılan farklı ürünlerden birinin mutfak çevirisini kaybetmez', () => {
    const k = configured();
    k.itemNames = { et: { en: 'Beef' }, tavuk: { en: 'Chicken' } };
    const lines = ['et', 'tavuk'].map(id => line(id, id, 'Dürüm', 1, 12000));
    const out = kitchen(k, lines);
    expect(out).toContain('Beef');
    expect(out).toContain('Chicken');
    expect(out.match(/1 x Dürüm/g)).toHaveLength(2);
    expect(bill(k, lines).match(/Dürüm/g)).toHaveLength(2);
  });

  it.each([['tam kilo', ['pide']], ['eski paket', undefined]] as const)('%s durumunda tartımları tek adede dönüştürmez', (_, ids) => {
    const k = configured();
    k.weighedItemIds = ids && [...ids];
    expect(kitchen(k, pair()).match(/1 x Pide/g)).toHaveLength(2);
    expect(bill(k, pair()).match(/Pide/g)).toHaveLength(2);
  });

  it('marş sistemi açıkken bilinmeyen servis sırasını marşsız saymaz', () => {
    const k = configured();
    k.settings.coursesEnabled = true;
    const kitchenRows = (lines: LocalLine[]) => kitchen(k, lines).match(/Pide/g)?.length;
    expect(kitchenRows(toLocalLines(pair()))).toBe(2);
    expect(kitchenRows(toLocalLines(pair().map(l => ({ ...l, course: null }))))).toBe(1);
    expect(kitchenRows(toLocalLines(pair().map(l => ({ ...l, course: 1 }))))).toBe(1);
    expect(kitchenRows(toLocalLines(pair().map((l, i) => ({ ...l, course: i + 1 }))))).toBe(2);
    expect(bill(k, toLocalLines(pair())).match(/Pide/g)).toHaveLength(1);
  });

  it('farklı servis sırasını mutfakta, farklı KDV oranını hesapta ayrı tutar', () => {
    const k = configured();
    const lines = toLocalLines(pair().map((l, i) => ({ ...l, course: i + 1, taxRateBp: i ? 2000 : 1000 })));
    expect(kitchen(k, lines).match(/1 x Pide/g)).toHaveLength(2);
    expect(bill(k, lines).match(/Pide/g)).toHaveLength(2);
  });
});
