/**
 * KIRMIZI TESTLER (PR 207, dc5dd8c6). Yer: apps/web/src/pages/pos/offline/gecOdemeFisiKirmizi.test.ts
 *
 * Kesintide alınan ödemede yazıcı işi zamanında alıp sonucu geç verirse
 * (`ik.pos.lp.r`): para bir kez yazılır, basılmış fiş ve açılmış çekmece
 * yinelenmez, yazıcıya hiç ulaşmamış fişi sunucu basar. Karar ilk gönderimde donar.
 *
 * Kasa uygulaması burada saatiyle birlikte taklittir; işi sırayla alır, sonucu
 * sayfanın saatiyle yazar (`LocalPrints.PageFunction` ile aynı).
 */
import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Ticket } from '../../../lib/pos';
import { defaultBlocks } from '../../../lib/printRender/receipt-blocks';
import { createPosDb, type PosDb } from './idb';
import { type LocalTicket, printLocally, type PrintKit, saveKit } from './localPrint';
import { type NewOutboxEntry, Outbox } from './outbox';
import { type ReplayCommandBody, type ReplayOp, SyncEngine, type SyncTransport } from './sync';
import { QUEUE_KEY, RESULT_KEY, TILL_KEY, type TillJob, type TillResult } from './tillPrint';

const OVEN = '11111111-1111-4111-8111-111111111111';
const TILL = '33333333-3333-4333-8333-333333333333';
const COPY = '55555555-5555-4555-8555-555555555555';
const FIS = `${TILL}:RECEIPT`;

const printer = (id: string, name: string, usb: boolean) => ({ id, name, connection: usb ? 'USB' : 'NETWORK', host: usb ? null : '10.0.0.9', port: usb ? null : 9100, usbName: usb ? 'POS-80' : null, columns: 42, copies: 1, stationId: usb ? null : 's-oven' });
const paket = (over: Partial<PrintKit> = {}): PrintKit => ({
  version: 1, at: '2026-12-19T20:00:00.000Z',
  business: { name: 'Lokanta', legalName: null, address: null, phone: null, taxOffice: null, taxNumber: null } as PrintKit['business'],
  branchName: 'Merkez', terminalName: 'Kasa', timezone: 'Europe/Istanbul', currency: 'TRY', wifi: [], footer: null, qr: null,
  settings: { printOnCloseTable: true },
  rules: [
    { id: 'r1', event: 'ORDER', channels: [], target: 'STATIONS', copies: 1, enabled: true },
    { id: 'r2', event: 'CLOSE_TABLE', channels: [], target: 'BILL_PRINTER', copies: 1, enabled: true },
  ] as PrintKit['rules'],
  printers: [printer(OVEN, 'Fırın', false), printer(TILL, 'Kasa', true), printer(COPY, 'Muhasebe', false)],
  stations: [{ id: 's-oven', name: 'Fırın' }],
  billPrinterId: TILL, paymentDrawer: true,
  methods: [{ id: 'nakit', name: 'Nakit', openDrawer: true, printReceipt: true }, { id: 'kart', name: 'Kart', openDrawer: false, printReceipt: true }],
  destinations: {}, fallback: [{ stationId: 's-oven', printerIds: [OVEN] }],
  blocks: { kitchen: defaultBlocks('KITCHEN'), kitchenByStation: {}, bill: defaultBlocks('BILL') },
  ...over,
});

type Yanit = Omit<TillResult, 'at'>;
const OK: Yanit = { ok: true };
const hata = (code: string): Yanit => ({ ok: false, code, error: code });

/** Gerçek ve sayfa saati: `kay` saat ayarının değiştiği kadar farkı tutar. */
class Kasa {
  gecen = 0;
  kay = 0;
  readonly bas = Date.now();
  isler: TillJob[] = [];
  private bekleyen: { at: number; id: string; r: Yanit }[] = [];
  private olaylar: { at: number; f: () => void }[] = [];
  /** `plan[tür]`: sonucun geldiği an (iş yazıldıktan sonra ms) ve kendisi; yoksa hiç gelmez. */
  constructor(readonly plan: (j: TillJob) => { ms: number; r: Yanit } | null) {
    this.nabiz();
  }
  now = () => this.bas + this.gecen + this.kay;
  private nabiz() {
    localStorage.setItem(TILL_KEY, JSON.stringify({ at: this.now() }));
  }
  /** Sonucu sayfanın deposuna, sayfanın o anki saatiyle yazar. */
  yaz(id: string, r: Yanit) {
    const m = JSON.parse(localStorage.getItem(RESULT_KEY) ?? '{}') as Record<string, TillResult>;
    localStorage.setItem(RESULT_KEY, JSON.stringify({ ...m, [id]: { ...r, at: this.now() } }));
  }
  anda(at: number, f: () => void) {
    this.olaylar.push({ at, f });
  }
  sleep = async (ms: number) => this.ilerle(ms);
  ilerle(ms: number) {
    this.gecen += ms;
    for (const o of this.olaylar.filter((x) => x.at <= this.gecen)) o.f();
    this.olaylar = this.olaylar.filter((x) => x.at > this.gecen);
    this.nabiz();
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) ?? '[]') as TillJob[];
    if (q.length) {
      localStorage.setItem(QUEUE_KEY, '[]');
      this.isler.push(...q);
      for (const j of q) {
        const p = this.plan(j);
        if (p) this.bekleyen.push({ at: p.ms, id: j.id, r: p.r });
      }
    }
    for (const b of this.bekleyen.filter((x) => x.at <= this.gecen)) this.yaz(b.id, b.r);
    this.bekleyen = this.bekleyen.filter((x) => x.at > this.gecen);
  }
}

/** Sürüm tutan, aynı işlemi bir kez yazan sunucu; `yanitKaybi` iken yanıt yolda kaybolur. */
function sunucu() {
  const st = { yanitKaybi: false };
  const odemeler = new Map<string, ReplayCommandBody>();
  const govdeler: ReplayCommandBody[] = [];
  let t = { id: 't1', number: 7, version: 3, status: 'OPEN', lines: [] } as unknown as Ticket;
  const komut = async (_id: string, body: ReplayCommandBody) => {
    govdeler.push(body);
    const duplicate = odemeler.has(body.clientOpId);
    if (!duplicate) {
      odemeler.set(body.clientOpId, body);
      t = { ...t, version: t.version + 1 };
    }
    if (st.yanitKaybi) throw new TypeError('Failed to fetch');
    return { ticket: t, duplicate };
  };
  const transport = {
    command: komut,
    replay: async (ops: ReplayOp[]) => {
      const results = [];
      for (const op of ops) results.push({ opId: op.body.clientOpId, status: 'ok' as const, ticket: (await komut('t1', op.body as ReplayCommandBody)).ticket });
      return { results };
    },
    getTicket: async () => t,
  } as unknown as SyncTransport;
  return { st, transport, odemeler, govdeler };
}

const gorunum = (over: Partial<LocalTicket> = {}, sent = true) => ({
  id: 't1', number: 0, tempNumber: 3, orderType: 'DINE_IN', tableId: 'm1', tableName: 'M1', openedAt: '2026-12-19T20:00:00.000Z', total: 12000, ...over,
  lines: [{ id: 'l1', menuItemId: 'pide', name: 'Pide', quantity: 1, unitPrice: 12000, total: 12000, taxRateBp: 1000, note: null, children: [], sent, queued: !sent }],
});

let factory: IDBFactory;
let srv: ReturnType<typeof sunucu>;
beforeEach(() => {
  localStorage.clear();
  factory = new IDBFactory();
  srv = sunucu();
  saveKit(paket());
});

interface OdeOpts { closes?: boolean; methodId?: string; sent?: boolean; db?: PosDb; amount?: number }
/** Ekranın yaptığı: önce basar, sonucu ödemeyle birlikte kuyruğa yazar (`useTicket.queuePay`). */
async function ode(kasa: Kasa, o: OdeOpts = {}) {
  const opId = crypto.randomUUID();
  const amount = o.amount ?? 12000;
  const local = await printLocally(opId, gorunum({}, o.sent ?? true), 'Ayşe', { methodId: o.methodId ?? 'nakit', amount, closes: o.closes ?? true }, { now: kasa.now, sleep: kasa.sleep });
  const kayit: NewOutboxEntry = {
    opId, terminalId: 'k1', ticketId: 't1', kind: 'COMMAND', membershipId: 'm', staffName: 'Ayşe', createdAt: new Date(kasa.now()).toISOString(), offline: true,
    cmd: { type: 'PAY', paymentMethodId: o.methodId ?? 'nakit', amount, ...(local.marks.length ? { localPrinted: local.marks } : {}) } as NewOutboxEntry['cmd'],
    ...(local.pendingPayment ? { pendingPaymentPrint: local.pendingPayment } : {}),
  };
  const outbox = new Outbox(o.db ?? createPosDb(factory));
  await outbox.add(kayit);
  return { opId, local, kayit };
}

/** Sayfa yeniden açılmış gibi: kuyruk diskten okunur ve gönderilir. */
async function esitle() {
  const outbox = new Outbox(createPosDb(factory));
  await outbox.ready;
  const engine = new SyncEngine({
    outbox, transport: srv.transport, tokenFor: () => 'jeton', isOffline: () => false, canTakeover: () => true, onTicket: () => undefined, onEvent: () => undefined,
    newId: () => crypto.randomUUID(), assignTempNumber: async () => 1, backoffBaseMs: 1,
  });
  await engine.drain();
  engine.stop();
  return outbox;
}
const isaretler = (b: ReplayCommandBody) => [...((b as { localPrinted?: string[] }).localPrinted ?? [])].sort();
const tek = () => {
  expect(srv.odemeler.size).toBe(1);
  return isaretler([...srv.odemeler.values()][0]);
};

describe('kasanın yazdığı kesin "basılmadı" kodları geç gelirse', () => {
  it.each(['NO_PRINTER', 'PAPER_OUT', 'COVER_OPEN', 'DRIVER_ERROR'])('geç %s: fişi yine sunucu basar', async (kod) => {
    const kasa = new Kasa(() => ({ ms: 65_000, r: hata(kod) }));
    await ode(kasa);
    kasa.ilerle(20_000);
    await esitle();
    expect(tek()).toEqual([]);
  });

  it('aynı ödemede geç OFFLINE gelen mutfak fişini sunucu basar', async () => {
    const kasa = new Kasa((j) => (j.kind === 'KITCHEN' ? { ms: 65_000, r: hata('OFFLINE') } : { ms: 66_000, r: OK }));
    await ode(kasa, { sent: false });
    kasa.ilerle(20_000);
    await esitle();
    expect(tek()).toEqual([FIS, 'DRAWER'].sort());
  });
});

describe('beklerken cihaz saati geri alınırsa', () => {
  it('birkaç saniye geri alınırsa zamanında basılan fiş belirsiz sayılmaz, kasiyer bekletilmez', async () => {
    const kasa = new Kasa(() => ({ ms: 2_000, r: OK }));
    kasa.anda(1_000, () => { kasa.kay = -5_000; });
    const { local } = await ode(kasa);
    expect(local.pendingPayment).toBeUndefined();
    expect(kasa.gecen).toBeLessThan(10_000);
  });

  it('on dakika geri alınırsa ödeme on dakika bekletilmez', async () => {
    const kasa = new Kasa(() => ({ ms: 2_000, r: OK }));
    kasa.anda(1_000, () => { kasa.kay = -600_000; });
    await ode(kasa);
    expect(kasa.gecen).toBeLessThanOrEqual(61_000);
  });

  it('geri alındıktan sonra gelen kesin "basılmadı" sonucu da okunur', async () => {
    const kasa = new Kasa(() => ({ ms: 5_000, r: hata('OFFLINE') }));
    kasa.anda(1_000, () => { kasa.kay = -20_000; });
    await ode(kasa);
    await esitle();
    expect(tek()).toEqual([]);
  });

  it('mutfağa gönder: geri alınmış saatle gelen kesin "basılmadı" sonucu basılmış sayılmaz, fişi sunucu basar', async () => {
    const kasa = new Kasa(() => ({ ms: 3_000, r: hata('PAPER_OUT') }));
    kasa.anda(1_000, () => { kasa.kay = -5_000; });
    const local = await printLocally('op-gonder', gorunum({}, false), 'Ayşe', null, { now: kasa.now, sleep: kasa.sleep });
    expect(local.marks).toEqual([]);
    expect(local.kitchen).toEqual([]);
  });

  it('mutfağa gönder: geri alınmış saatle basılan fişte kasiyer bir dakika bekletilmez', async () => {
    const kasa = new Kasa(() => ({ ms: 2_000, r: OK }));
    kasa.anda(1_000, () => { kasa.kay = -5_000; });
    const local = await printLocally('op-gonder2', gorunum({}, false), 'Ayşe', null, { now: kasa.now, sleep: kasa.sleep });
    expect(local.unsure).toBeUndefined();
    expect(kasa.gecen).toBeLessThan(10_000);
  });
});
