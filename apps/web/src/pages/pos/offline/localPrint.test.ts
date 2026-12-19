import { describe, expect, it } from 'vitest';

import { defaultBlocks } from '../../../lib/printRender/receipt-blocks';
import { kitchenJobs, type LocalLine, type LocalTicket, loadKit, markSent, printedMarks, printLocally, type PrintKit, receiptJobs, saveKit, unsentLines } from './localPrint';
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

describe('kasa uygulamasıyla yazdırma kanalı', () => {
  const job = (id: string): TillJob => ({ id, kind: 'KITCHEN', printer: { id: OVEN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42 }, document: { columns: 42, lines: [] }, copies: 1, at: 0 });
  const clock = () => {
    let t = 1_000_000;
    return { now: () => t, sleep: async (ms: number) => { t += ms; } };
  };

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
