/**
 * Kesikte kasadan basımın üç sonucu: gönderildi, gönderilmedi, bilinmiyor.
 * Mutfak fişi, kapanış fişi ve çekmece için ayrı ayrı: gönderilen ve bilinmeyen
 * yinelenmez, gönderilmeyen buluta bırakılır; geç yanıt yalnız kendi işaretini
 * kaldırır ve karar ilk aktarımda kesinleşir. Depo hatası, saat değişikliği ve
 * sonuç kodu yazmayan eski kasa uygulaması da burada sınanır.
 */
import { describe, expect, it } from 'vitest';

import { defaultBlocks } from '../../../lib/printRender/receipt-blocks';
import { type LocalLine, type LocalTicket, printLocally, type PrintKit, saveKit, unsentLines } from './localPrint';
import { type OutboxEntry, resolvePaymentPrint } from './outbox';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob, type TillResult } from './tillPrint';

const FIRIN = '11111111-1111-4111-8111-111111111111';
const BAR = '22222222-2222-4222-8222-222222222222';
const KASA = '33333333-3333-4333-8333-333333333333';
const FIRIN_2 = `${FIRIN}:KITCHEN:2000`;
const BAR_1 = `${BAR}:KITCHEN:1000`;
const FIS = `${KASA}:RECEIPT`;
const HEPSI = [FIRIN_2, BAR_1, FIS, 'DRAWER'].sort();

const paket: PrintKit = {
  version: 1, at: '2026-12-19T20:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Merkez', terminalName: 'Kasa', timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: { printOnCloseTable: true, printOnCloseQuick: true },
  rules: [
    { id: 'r1', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true },
    { id: 'r3', event: 'CLOSE_TABLE', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true },
  ] as PrintKit['rules'],
  printers: [
    { id: FIRIN, name: 'Fırın', connection: 'NETWORK', host: '10.0.0.9', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 'f' },
    { id: BAR, name: 'Bar', connection: 'NETWORK', host: '10.0.0.8', port: 9100, usbName: null, columns: 42, copies: 1, stationId: 'b' },
    { id: KASA, name: 'Kasa', connection: 'USB', host: null, port: null, usbName: 'POS-80', columns: 42, copies: 1, stationId: null },
  ],
  stations: [{ id: 'f', name: 'Fırın' }, { id: 'b', name: 'Bar' }],
  billPrinterId: KASA, paymentDrawer: true,
  methods: [{ id: 'nakit', name: 'Nakit', openDrawer: true, printReceipt: true }],
  destinations: { ayran: [{ stationId: 'b', printerIds: [BAR] }] },
  fallback: [{ stationId: 'f', printerIds: [FIRIN] }],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
};
const kalem = (id: string, menuItemId: string, name: string, quantity: number, fiyat: number): LocalLine & { sent: boolean } => ({ id, menuItemId, name, quantity, unitPrice: fiyat, total: fiyat * quantity, taxRateBp: 1000, note: null, children: [], sent: false });
const masa = (over: Partial<LocalTicket> = {}) => ({
  id: 't1', number: 0, tempNumber: 3, orderType: 'DINE_IN', tableId: 'm1', tableName: 'M1', areaName: 'Salon', openedAt: '2026-12-19T20:00:00.000Z', total: 27000, ...over,
  lines: [kalem('a', 'pide', 'Pide', 2, 12000), kalem('b', 'ayran', 'Ayran', 1, 3000)],
}) as Parameters<typeof printLocally>[1];
const NAKIT = { methodId: 'nakit', amount: 27000, tendered: 27000, closes: true };

type Yanit = Omit<TillResult, 'at'> | null;
const TAMAM: Yanit = { ok: true };
const ad = (j: TillJob) => (j.printer.id === FIRIN ? 'fırın' : j.printer.id === BAR ? 'bar' : 'fiş');

/** Kasa uygulaması: işi alır, `yanit` ne derse yazar (null: alır ama yanıtlamaz). Zaman gerçek değildir. */
function kasa(yanit: (j: TillJob) => Yanit) {
  const veri = new Map<string, string>();
  const st = { yanit, saat: 1_800_000_000_000, okunmaz: null as string | null, yazilmaz: null as string | null, almaz: false, saatOkundu: () => {}, isler: [] as TillJob[] };
  const store = {
    getItem: (k: string) => { if (k === st.okunmaz) throw new DOMException('okunamadı', 'NotReadableError'); return veri.get(k) ?? null; },
    setItem: (k: string, v: string) => { if (k === st.yazilmaz) throw new DOMException('dolu', 'QuotaExceededError'); veri.set(k, v); },
    removeItem: (k: string) => { veri.delete(k); },
  };
  const nabiz = () => veri.set(TILL_KEY, JSON.stringify({ at: st.saat }));
  const yaz = (id: string, r: Yanit) => {
    if (r) veri.set(RESULT_KEY, JSON.stringify({ ...JSON.parse(veri.get(RESULT_KEY) ?? '{}'), [id]: { ...r, at: st.saat } }));
  };
  const o = {
    store, now: () => { st.saatOkundu(); return st.saat; }, timeoutMs: 1000, claimedTimeoutMs: 3000,
    sleep: async (ms: number) => {
      st.saat += ms;
      nabiz();
      if (st.almaz) return;
      const q = JSON.parse(veri.get(QUEUE_KEY) ?? '[]') as TillJob[];
      veri.set(QUEUE_KEY, '[]');
      st.isler.push(...q);
      for (const j of q) yaz(j.id, st.yanit(j));
    },
  };
  saveKit(paket, store);
  nabiz();
  const ode = (view = masa(), p = NAKIT, op = 'op1') => printLocally(op, view, 'Ayşe', p, o);
  /** Kuyruktaki ödeme; `aktar` ilk gönderimdeki kararı verir. */
  const kayit = (r: Awaited<ReturnType<typeof ode>>) => ({ opId: 'op1', cmd: { type: 'PAY', localPrinted: r.marks }, pendingPaymentPrint: r.pendingPayment }) as unknown as OutboxEntry;
  const aktar = (e: OutboxEntry) => { const s = resolvePaymentPrint(e, store); return ([...((s.cmd ?? e.cmd) as { localPrinted: string[] }).localPrinted]).sort(); };
  return { st, store, veri, o, ode, kayit, aktar, yaz, is: (x: string) => st.isler.find((j) => ad(j) === x)!.id };
}
const kendi = { fırın: [FIRIN_2], bar: [BAR_1], fiş: [FIS, 'DRAWER'] } as Record<string, string[]>;
const eksik = (x: string) => HEPSI.filter((m) => !kendi[x].includes(m));

describe('üç sonuç: gönderildi, gönderilmedi, bilinmiyor', () => {
  it('hepsi gönderildi: dört işaret yazılır, bekleyen yoktur', async () => {
    const k = kasa(() => TAMAM);
    const r = await k.ode();
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(r).toMatchObject({ error: null });
    expect(r.pendingPayment).toBeUndefined();
    expect(k.aktar(k.kayit(r))).toEqual(HEPSI);
  });

  const KESIN = ['TIMEOUT', 'OFFLINE', 'PRINTER_OFFLINE', 'NO_TILL', 'NO_PRINTER', 'PAPER_OUT', 'COVER_OPEN', 'DRIVER_ERROR'];
  it.each(['fırın', 'bar', 'fiş'].flatMap((x) => KESIN.map((code) => [x, code] as const)))('%s gönderilmedi (%s): yalnız onun işareti yazılmaz, kasiyere bildirilir', async (x, code) => {
    const k = kasa((j) => (ad(j) === x ? { ok: false, code, error: 'olmadı' } : TAMAM));
    const r = await k.ode();
    expect([...r.marks].sort()).toEqual(eksik(x));
    expect(r.error).toMatch(/olmadı/);
    expect(r.pendingPayment).toBeUndefined();
  });

  it.each([
    ['fırın', null], ['bar', null], ['fiş', null],
    ['fırın', { ok: false, code: 'DELIVERY_UNKNOWN' }], ['fiş', { ok: false, code: 'DELIVERY_UNKNOWN' }],
    ['fırın', { ok: false, error: 'eski sürüm' }], ['fiş', { ok: false, error: 'eski sürüm' }],
    ['bar', { ok: false, code: 'YENI_KOD' }], ['fiş', { ok: false, code: 'YENI_KOD' }],
  ] as [string, Yanit][])('%s sonucu bilinmiyor (%o): işareti tutulur ve bekleyen yazılır; öbürleri bekletilmez', async (x, y) => {
    const k = kasa((j) => (ad(j) === x ? y : TAMAM));
    const r = await k.ode();
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(r.pendingPayment!.map((p) => [...p.marks].sort())).toEqual([[...kendi[x]].sort()]);
    expect(!!r.unsure).toBe(x !== 'fiş');
    expect(k.aktar(k.kayit(r))).toEqual(HEPSI);
  });
});

describe('geç yanıt', () => {
  it.each(['fırın', 'bar', 'fiş'].flatMap((x) => ['PAPER_OUT', 'COVER_OPEN', 'NO_PRINTER', 'DRIVER_ERROR'].map((code) => [x, code] as const)))('%s için geç %s yalnız kendi işaretini kaldırır', async (x, code) => {
    const k = kasa(() => null);
    const r = await k.ode();
    k.yaz(k.is(x), { ok: false, code });
    expect(k.aktar(k.kayit(r))).toEqual(eksik(x));
  });

  it.each([{ ok: true }, { ok: false }, { ok: false, code: 'DELIVERY_UNKNOWN' }, { ok: false, code: 'YENI_KOD' }] as Yanit[])('geç %o işaret kaldırmaz', async (y) => {
    const k = kasa(() => null);
    const r = await k.ode();
    for (const x of ['fırın', 'bar', 'fiş']) k.yaz(k.is(x), y);
    expect(k.aktar(k.kayit(r))).toEqual(HEPSI);
  });

  it.each([['maybeSent', { maybeSent: true }], ['maybeRelayed', { relay: { maybeRelayed: true } }]])('ilk aktarımdan sonra (%s) geç yanıt kararı değiştirmez', async (_ad, ek) => {
    const k = kasa(() => null);
    const e = { ...k.kayit(await k.ode()), ...ek } as OutboxEntry;
    k.yaz(k.is('fiş'), { ok: false, code: 'PAPER_OUT' });
    expect(k.aktar(e)).toEqual(HEPSI);
  });

  it.each([['bir gün geri', -86_400_000], ['bir gün ileri', 86_400_000]])('saat %s alınsa da geç yanıt kendi fişiyle eşleşir', async (_ad, fark) => {
    const k = kasa(() => null);
    const r = await k.ode();
    k.st.saat += fark;
    k.yaz(k.is('bar'), { ok: false, code: 'PAPER_OUT' });
    expect(k.aktar(k.kayit(r))).toEqual(eksik('bar'));
  });

  it.each([['geri', -3_600_000], ['ileri', 3_600_000]])('basım sürerken saat bir saat %s alınırsa sonuç yine okunur, iş yinelenmez', async (_ad, fark) => {
    const k = kasa(() => TAMAM);
    k.st.yanit = () => { if (k.st.isler.length === 3) { k.st.saat += fark; k.st.yanit = () => TAMAM; } return TAMAM; };
    const r = await k.ode();
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(r.pendingPayment).toBeUndefined();
    expect(k.st.isler).toHaveLength(3);
  });
});

describe('depo hatası', () => {
  it('iş listesi yazılamazsa hiçbir fiş çıkmaz, işaret yazılmaz, kasiyere bildirilir; ürünler gönderilmemiş kalır', async () => {
    const k = kasa(() => TAMAM);
    k.st.yazilmaz = QUEUE_KEY;
    const r = await k.ode();
    expect(k.st.isler).toEqual([]);
    expect(r).toMatchObject({ marks: [], error: expect.stringMatching(/iletilemedi/) });
    expect(unsentLines('t1', masa().lines as unknown as LocalLine[], k.store)).toHaveLength(2);
  });

  it('kasa işleri hiç almazsa hepsi geri çekilir, basılmadı sayılır ve sonra da basılmaz', async () => {
    const k = kasa(() => TAMAM);
    k.st.almaz = true;
    const r = await k.ode();
    expect(r.marks).toEqual([]);
    expect(r.error).toMatch(/yanıt vermedi/);
    expect(JSON.parse(k.veri.get(QUEUE_KEY)!)).toEqual([]);
  });

  it('alınmamış iş geri çekilemezse (yazma hatası) sonra basılabilir: basılmadı denmez, işaretler kalır', async () => {
    const k = kasa(() => TAMAM);
    k.st.almaz = true;
    const yaz = k.store.setItem;
    let ilk = true;
    k.store.setItem = (key, v) => { if (key === QUEUE_KEY && !ilk) throw new DOMException('dolu', 'QuotaExceededError'); if (key === QUEUE_KEY) ilk = false; yaz(key, v); };
    const r = await k.ode();
    expect(JSON.parse(k.veri.get(QUEUE_KEY)!)).toHaveLength(3);
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(r).toMatchObject({ unsure: true });
    expect(k.aktar(k.kayit(r))).toEqual(HEPSI);
  });

  it('süre bittiği anda gelen sonuç silinmez, ilk aktarımda okunur', async () => {
    const k = kasa(() => null);
    const bitis = k.st.saat + 3000;
    k.st.saatOkundu = () => { if (k.st.saat >= bitis) k.yaz(k.is('fiş'), { ok: false, code: 'PAPER_OUT' }); };
    const r = await k.ode();
    k.st.saatOkundu = () => {};
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(k.aktar(k.kayit(r))).toEqual(eksik('fiş'));
  });

  it('sonuç okunamazsa hepsi bilinmiyor sayılır; ilk aktarımda da okunamazsa işaretler kalır', async () => {
    const k = kasa(() => TAMAM);
    k.st.okunmaz = RESULT_KEY;
    const r = await k.ode();
    expect([...r.marks].sort()).toEqual(HEPSI);
    expect(r).toMatchObject({ unsure: true });
    expect(r.pendingPayment).toHaveLength(3);
    expect(k.aktar(k.kayit(r))).toEqual(HEPSI);
  });

  it('bozuk sonuç kaydı (dizi, metin, eksik alan) basılmadı sayılmaz', async () => {
    const k = kasa(() => null);
    const e = k.kayit(await k.ode());
    for (const v of ['[]', '"x"', '{', JSON.stringify({ [k.is('fiş')]: { ok: false, code: 'PAPER_OUT' } })]) {
      k.veri.set(RESULT_KEY, v);
      expect(k.aktar(e)).toEqual(HEPSI);
    }
  });
});

describe('paylar', () => {
  it('mutfak ilk payda bir kez; ara payda yalnız çekmece; son payda fiş önceki payı da yazar', async () => {
    const k = kasa(() => TAMAM);
    const pay = { ...NAKIT, amount: 9000, tendered: 9000, closes: false };
    const ilk = await k.ode(masa(), pay, 'p1');
    expect([...ilk.marks].sort()).toEqual([FIRIN_2, BAR_1, 'DRAWER'].sort());
    const iki = await k.ode(masa({ paidTotal: 9000 }), pay, 'p2');
    expect(iki.marks).toEqual(['DRAWER']);
    k.st.isler.length = 0;
    const son = await k.ode(masa({ paidTotal: 18000, payments: [{ name: 'Nakit', amount: 9000 }, { name: 'Nakit', amount: 9000 }] } as Partial<LocalTicket>), { ...pay, closes: true }, 'p3');
    expect([...son.marks].sort()).toEqual([FIS, 'DRAWER'].sort());
    expect(JSON.stringify(k.st.isler[0].document).match(/90,00/g)!.length).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['onaylanmamış tutar', { paidTotal: 9000, localReceiptDeferred: true }],
    ['bekleyen kart', { pendingTotal: 9000 }],
    ['tutmayan toplam', { paidTotal: 5000 }],
  ] as [string, Partial<LocalTicket>][])('%s varsa kapanış fişi basılmaz ve bu bildirilir; mutfak ve çekmece sürer', async (_ad, over) => {
    const k = kasa(() => TAMAM);
    const r = await k.ode(masa(over), { ...NAKIT, amount: 18000, tendered: 18000 });
    expect(r.receiptDeferred).toBe(true);
    expect([...r.marks].sort()).toEqual([FIRIN_2, BAR_1, 'DRAWER'].sort());
    expect(k.st.isler.some((j) => j.kind === 'RECEIPT')).toBe(false);
  });

  it('ilk payda mutfak sonucu bilinmiyorsa sonraki pay onu yeniden basmaz', async () => {
    const k = kasa((j) => (j.kind === 'KITCHEN' ? null : TAMAM));
    const pay = { ...NAKIT, amount: 9000, tendered: 9000, closes: false };
    expect((await k.ode(masa(), pay, 'p1')).unsure).toBe(true);
    k.st.yanit = () => TAMAM;
    expect((await k.ode(masa({ paidTotal: 9000 }), pay, 'p2')).marks).toEqual(['DRAWER']);
  });

  it('ilk payda mutfak kesin basılamadıysa sonraki pay basar', async () => {
    const k = kasa((j) => (j.kind === 'KITCHEN' ? { ok: false, code: 'PAPER_OUT', error: 'kâğıt yok' } : TAMAM));
    const pay = { ...NAKIT, amount: 9000, tendered: 9000, closes: false };
    expect((await k.ode(masa(), pay, 'p1')).marks).toEqual(['DRAWER']);
    k.st.yanit = () => TAMAM;
    expect([...(await k.ode(masa({ paidTotal: 9000 }), pay, 'p2')).marks].sort()).toEqual([FIRIN_2, BAR_1, 'DRAWER'].sort());
  });
});
