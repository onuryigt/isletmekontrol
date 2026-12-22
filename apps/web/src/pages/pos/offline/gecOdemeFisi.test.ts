/**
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
const MUTFAK = `${OVEN}:KITCHEN:1000`;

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

describe('hesap fişi ve çekmece: sonucun geldiği ana göre', () => {
  it.each([
    ['59,9 sn', 59_900, false],
    ['60 sn', 60_000, false],
    ['61 sn', 61_000, true],
    ['90 sn', 90_000, true],
  ])('%s sonra basıldı: sunucu ne fişi ne çekmeceyi yineler', async (_ad, ms, gec) => {
    const kasa = new Kasa(() => ({ ms, r: OK }));
    const { local } = await ode(kasa);
    expect(!!local.pendingPayment).toBe(gec);
    kasa.ilerle(40_000);
    await esitle();
    expect(tek()).toEqual([FIS, 'DRAWER'].sort());
  });

  it.each([['TIMEOUT', 61_000], ['OFFLINE', 61_000], ['OFFLINE', 90_000]])('geç %s (%i ms): fişi ve çekmeceyi sunucu üstlenir', async (kod, ms) => {
    const kasa = new Kasa(() => ({ ms, r: hata(kod) }));
    const { local } = await ode(kasa);
    expect(local.marks.sort()).toEqual([FIS, 'DRAWER'].sort());
    kasa.ilerle(40_000);
    await esitle();
    expect(tek()).toEqual([]);
  });

  it('sonuç hiç gelmezse ya da "bilinmiyor" gelirse yinelenmez, kasiyere belirsiz denir', async () => {
    for (const plan of [null, { ms: 50_000, r: hata('DELIVERY_UNKNOWN') }, { ms: 70_000, r: hata('DELIVERY_UNKNOWN') }]) {
      localStorage.clear();
      saveKit(paket());
      factory = new IDBFactory();
      srv = sunucu();
      const kasa = new Kasa(() => plan);
      const { local } = await ode(kasa);
      expect(local.pendingPayment).toHaveLength(1);
      expect(local.error).toBeNull();
      kasa.ilerle(40_000);
      await esitle();
      expect(tek()).toEqual([FIS, 'DRAWER'].sort());
    }
  });

  it('ilk gönderim başladıktan sonra gelen sonuç kararı değiştirmez: yinelenen istek aynı içerikle gider', async () => {
    const kasa = new Kasa(() => ({ ms: 90_000, r: hata('OFFLINE') }));
    await ode(kasa);
    srv.st.yanitKaybi = true;
    await esitle();
    kasa.ilerle(40_000);
    srv.st.yanitKaybi = false;
    await new Promise((r) => setTimeout(r, 50)); // yeniden deneme beklemesi
    const kuyruk = await esitle();
    expect(srv.govdeler.length).toBeGreaterThan(1);
    for (const g of srv.govdeler) expect(isaretler(g)).toEqual([FIS, 'DRAWER'].sort());
    expect(srv.odemeler.size).toBe(1);
    expect(kuyruk.size).toBe(0);
  });

  it('yalnız çekmece açılacaksa (hesap kapanmıyor) aynı kural çekmeceye uygulanır', async () => {
    for (const [r, beklenen] of [[OK, ['DRAWER']], [hata('OFFLINE'), []]] as const) {
      localStorage.clear();
      saveKit(paket());
      factory = new IDBFactory();
      srv = sunucu();
      const kasa = new Kasa(() => ({ ms: 65_000, r }));
      await ode(kasa, { closes: false, amount: 5000 });
      expect(kasa.isler.map((j) => j.kind)).toEqual(['DRAWER']);
      kasa.ilerle(20_000);
      await esitle();
      expect(tek()).toEqual(beklenen);
    }
  });

  it('kart ödemesinde yalnız fiş işareti taşınır', async () => {
    const kasa = new Kasa(() => ({ ms: 65_000, r: OK }));
    await ode(kasa, { methodId: 'kart' });
    kasa.ilerle(20_000);
    await esitle();
    expect(tek()).toEqual([FIS]);
  });

  it('mutfak fişi zamanında, hesap fişi geç: iki fişin kararı birbirine karışmaz', async () => {
    const kasa = new Kasa((j) => (j.kind === 'KITCHEN' ? { ms: 2_000, r: OK } : { ms: 65_000, r: hata('OFFLINE') }));
    const { local } = await ode(kasa, { sent: false });
    expect(local.kitchen.map((l) => l.id)).toEqual(['l1']);
    kasa.ilerle(20_000);
    await esitle();
    expect(tek()).toEqual([MUTFAK]);
  });

  it('iki fiş yazıcısından yalnız biri gecikip kapalı çıkarsa öbürünün fişi yinelenmez', async () => {
    saveKit(paket({ rules: [...paket().rules, { id: 'r9', event: 'CLOSE_TABLE', channels: [], target: 'PRINTER', printerId: COPY, copies: 1, enabled: true }] as PrintKit['rules'] }));
    const kasa = new Kasa((j) => (j.printer.id === COPY ? { ms: 65_000, r: hata('OFFLINE') } : { ms: 1_000, r: OK }));
    const { local } = await ode(kasa);
    expect(local.marks.sort()).toEqual([FIS, `${COPY}:RECEIPT`, 'DRAWER'].sort());
    kasa.ilerle(20_000);
    await esitle();
    expect(tek()).toEqual([FIS, 'DRAWER'].sort());
  });

  it('beklerken alınan ikinci ödeme ilkinin sonucunu almaz', async () => {
    const kasa = new Kasa((j) => (j.at < ilkSon ? { ms: 100_000, r: OK } : { ms: 62_000 + 65_000, r: hata('OFFLINE') }));
    let ilkSon = Number.MAX_SAFE_INTEGER;
    const a = await ode(kasa, { closes: false, amount: 5000 });
    ilkSon = kasa.now();
    const b = await ode(kasa, { closes: true, amount: 7000 });
    kasa.ilerle(60_000);
    const kuyruk = await esitle();
    expect(kuyruk.size).toBe(0);
    expect(srv.odemeler.size).toBe(2);
    expect(isaretler(srv.odemeler.get(a.opId)!)).toEqual(['DRAWER']);
    expect(isaretler(srv.odemeler.get(b.opId)!)).toEqual([]);
  });
});

describe('kasanın yazdığı kesin "basılmadı" kodları', () => {
  // `Bridge.PrintLocal`: bu kodlarda yazıcıya tek satır gitmemiştir; sunucu da aynı kodlarda yeniden basar.
  it.each(['NO_PRINTER', 'PAPER_OUT', 'COVER_OPEN', 'DRIVER_ERROR'])('zamanında %s: fişi sunucu basar', async (kod) => {
    const kasa = new Kasa(() => ({ ms: 5_000, r: hata(kod) }));
    const { local } = await ode(kasa);
    expect(local).toMatchObject({ marks: [], error: expect.stringContaining(kod) });
    await esitle();
    expect(tek()).toEqual([]);
  });
});

describe('beklerken cihaz saati değişirse', () => {
  it('ileri alınırsa: beklemeyi bırakır, sonradan gelen kesin sonuç yine okunur', async () => {
    for (const [r, beklenen] of [[OK, [FIS, 'DRAWER'].sort()], [hata('TIMEOUT'), []]] as const) {
      localStorage.clear();
      saveKit(paket());
      factory = new IDBFactory();
      srv = sunucu();
      const kasa = new Kasa(() => ({ ms: 20_000, r }));
      kasa.anda(10_000, () => { kasa.kay = 600_000; });
      await ode(kasa);
      kasa.ilerle(20_000);
      await esitle();
      expect(tek()).toEqual(beklenen);
    }
  });
});

describe('sonuç deposu', () => {
  it('eski sürümün kuyruk kaydı (bekleyen alanı yok) olduğu gibi gider; başka işin sonucu kararı etkilemez', async () => {
    const kasa = new Kasa(() => null);
    const outbox = new Outbox(createPosDb(factory));
    const opId = crypto.randomUUID();
    await outbox.add({ opId, terminalId: 'k1', ticketId: 't1', kind: 'COMMAND', membershipId: 'm', staffName: 'Ayşe', createdAt: new Date().toISOString(), offline: true, cmd: { type: 'PAY', paymentMethodId: 'nakit', amount: 12000, localPrinted: [FIS, 'DRAWER'] } as NewOutboxEntry['cmd'] });
    kasa.yaz(`${opId}:${TILL}:RECEIPT`, hata('OFFLINE'));
    await esitle();
    expect(tek()).toEqual([FIS, 'DRAWER'].sort());
  });

  it.each([['dizi', '[]'], ['boş', 'null'], ['bozuk', '{'], ['saatsiz', null]])('bozuk sonuç kaydı (%s) ödemeyi durdurmaz, fişi yineletmez', async (_ad, ham) => {
    const kasa = new Kasa(() => null);
    const { opId } = await ode(kasa);
    localStorage.setItem(RESULT_KEY, ham ?? JSON.stringify({ [`${opId}:${TILL}:RECEIPT`]: { ok: false, code: 'OFFLINE' } }));
    await esitle();
    expect(tek()).toEqual([FIS, 'DRAWER'].sort());
  });

  it('geç sonuç sonraki basımda silinmez; bir gün sonra temizlenir (liste büyümez)', async () => {
    let sonraki = 65_000;
    const kasa = new Kasa(() => ({ ms: sonraki, r: OK }));
    const a = await ode(kasa);
    kasa.ilerle(10_000);
    sonraki = kasa.gecen + 1_000;
    await ode(kasa, { db: createPosDb(new IDBFactory()) });
    const kalan = () => Object.keys(JSON.parse(localStorage.getItem(RESULT_KEY)!) as object);
    expect(kalan()).toEqual([`${a.opId}:${TILL}:RECEIPT`]);
    kasa.ilerle(25 * 3600_000);
    sonraki = kasa.gecen + 1_000;
    await ode(kasa, { db: createPosDb(new IDBFactory()) });
    expect(kalan()).toEqual([]);
  });

  it('depo doluyken geri çekilemeyen iş basılmış olabilir sayılır; kuyruğa hiç yazılamayan işi sunucu basar', async () => {
    const asil = Storage.prototype.setItem;
    const dolu = (kapali: (k: string, v: string) => boolean) => {
      Storage.prototype.setItem = function (k: string, v: string) {
        if (kapali(k, v)) throw new DOMException('dolu', 'QuotaExceededError');
        asil.call(this, k, v);
      };
    };
    try {
      const now = { t: Date.now() };
      const saat = { now: () => now.t, sleep: async (ms: number) => { now.t += ms; } };
      const bas = (id: string) => printLocally(id, gorunum(), 'Ayşe', { methodId: 'nakit', amount: 12000, closes: true }, saat);
      asil.call(localStorage, TILL_KEY, JSON.stringify({ at: now.t }));
      dolu((k, v) => k === QUEUE_KEY && v === '[]');
      const a = await bas('a');
      expect(a.marks.sort()).toEqual([FIS, 'DRAWER'].sort());
      expect(a.pendingPayment).toHaveLength(1);
      asil.call(localStorage, TILL_KEY, JSON.stringify({ at: now.t }));
      dolu((k) => k === QUEUE_KEY);
      const b = await bas('b');
      expect(b).toMatchObject({ marks: [], error: expect.stringContaining('iletilemedi') });
    } finally {
      Storage.prototype.setItem = asil;
    }
  });
});
