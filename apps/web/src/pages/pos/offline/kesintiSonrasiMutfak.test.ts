/**
 * Kesintide eklenen ürünlerin bağlantı gelince mutfağa gönderilmesi (`kitchenOnSync`):
 * AUTO kendisi bir kez gönderir, ASK kasiyere sorar. Ödeme sürerken, iki eşitleme
 * çakışırken ve adisyon sunucuda başka kimlik alınca aynı ürün iki kez gitmez;
 * bir masanın beklemesi ya da hatası öbür masaları durdurmaz.
 * Gerçek çalışma ortamı, gerçek kuyruk ve depo; yalnız sunucu taklittir.
 */
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ITEM_CAY, type Json, offlineServer, session } from '../offlineTestKit';
import { createPosDb } from './idb';
import { type PrintReview, PrintReviews } from './printReview';
import { DEFAULT_OFFLINE_POLICY, OfflineRuntime } from './runtime';

const KASA = 'term-1';
const kimlik = { membershipId: 'm-ayse', staffName: 'Ayşe Yılmaz' };
const acik: OfflineRuntime[] = [];
afterEach(() => {
  for (const rt of acik.splice(0)) { rt.stop(); rt.db.close(); }
  sessionStorage.clear();
  localStorage.clear();
});

interface Ayar { mod: 'AUTO' | 'ASK'; factory?: IDBFactory; eskiSunucu?: boolean; srv?: ReturnType<typeof offlineServer> }

/** Kasa, kesintide: `ekle` bir masaya çay yazar, `baglan` ağı geri getirir. */
async function kasa(o: Ayar) {
  const srv = o.srv ?? offlineServer({ replay: !o.eskiSunucu });
  /** İstek sunucuya gitmeden önce bekletilir ya da düşürülür. */
  const ara: { fn: (method: string, path: string, body?: Json) => Promise<void> | void } = { fn: () => undefined };
  /** Sunucuya çıkan her gönderim isteği (reddedilse de). */
  const istenen: string[] = [];
  const rt = new OfflineRuntime({
    apiBase: '/api', idbFactory: o.factory ?? new IDBFactory(), getDeviceToken: () => 'ipt', getSessionToken: () => 'pss_ayse',
    backoffBaseMs: 1, connectivity: { onlineProbeMs: 3600_000 },
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input), 'http://test.local').pathname.replace(/^\/api/, '');
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = init?.body ? (JSON.parse(String(init.body)) as Json) : undefined;
      if (body?.type === 'SEND') istenen.push(path.split('/')[3]);
      if (!srv.net.down) await ara.fn(method, path, body);
      // Eski sunucu cihazın verdiği adisyon kimliğini tanımaz, kendi kimliğini verir.
      if (o.eskiSunucu && method === 'POST' && path === '/pos/tickets') return srv.fetchImpl(input, { ...init, body: JSON.stringify({ ...body, id: undefined }) });
      return srv.fetchImpl(input, init);
    }) as typeof fetch,
  });
  acik.push(rt);
  srv.net.down = true;
  rt.setPolicy({ ...DEFAULT_OFFLINE_POLICY, kitchenOnSync: o.mod });
  rt.setTerminal(KASA);
  rt.start();
  rt.conn.setBrowserOnline(false);
  rt.registerSession(session);
  await rt.outbox.ready;
  const sorulan: string[][] = [];
  rt.onUi((e) => { if (e.type === 'kitchen') sorulan.push(e.ticketIds); });
  const ortak = () => ({ opId: crypto.randomUUID(), terminalId: KASA, ...kimlik, createdAt: new Date().toISOString(), offline: true });
  const ekle = async (id = crypto.randomUUID() as string, ac = true) => {
    if (ac) await rt.enqueue({ ...ortak(), ticketId: id, kind: 'OPEN', open: { id, tempNumber: 1 } });
    await rt.enqueue({ ...ortak(), ticketId: id, kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: ITEM_CAY, quantity: 1 } });
    return id;
  };
  const baglan = () => { srv.net.down = false; rt.conn.setBrowserOnline(true); };
  const kop = () => { srv.net.down = true; rt.conn.setBrowserOnline(false); };
  const inceleme = (ticketId: string, opId = crypto.randomUUID() as string): PrintReview => ({ opId, ticketId, terminalId: KASA, membershipId: kimlik.membershipId, ticket: 'Masa', amount: 1500, card: false, at: new Date().toISOString() });
  return { srv, rt, ara, sorulan, ekle, baglan, kop, inceleme, gonderilen: (id?: string) => istenen.filter((x) => !id || x === id) };
}
/** Kuyruk gitti ve ardından gelen işler bitti. */
const yatis = async (rt: OfflineRuntime) => {
  await vi.waitFor(() => expect(rt.outbox.size).toBe(0), { timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 60));
};
const bekle = (f: () => void) => vi.waitFor(f, { timeout: 10_000 });

describe('ayara göre gönderim', () => {
  it('AUTO: her masa bir kez gider, kasiyere sorulmaz; sonraki eşitleme yinelemez', async () => {
    const k = await kasa({ mod: 'AUTO' });
    const [a, b] = [await k.ekle(), await k.ekle()];
    k.baglan();
    await bekle(() => expect(k.gonderilen()).toHaveLength(2));
    await k.rt.engine.drain();
    await yatis(k.rt);
    expect(k.gonderilen().sort()).toEqual([a, b].sort());
    expect(k.sorulan).toEqual([]);
    expect(k.rt.kitchenPending()).toEqual([]);
  });

  it('ASK: kasiyer karar verene kadar hiçbir şey gitmez; biri gönderilir, öbürü "gönderme" ile bırakılır', async () => {
    const k = await kasa({ mod: 'ASK' });
    const [a, b] = [await k.ekle(), await k.ekle()];
    k.baglan();
    await bekle(() => expect([...k.rt.kitchenPending()].sort()).toEqual([a, b].sort()));
    expect(k.gonderilen()).toEqual([]);
    expect(k.sorulan.flat()).toEqual(expect.arrayContaining([a, b]));
    await k.rt.sendKitchen(a);
    k.rt.skipKitchen(b);
    expect(k.rt.kitchenPending()).toEqual([]);
    await k.rt.sendKitchen(a); // ikinci dokunuş
    await k.rt.engine.drain();
    await yatis(k.rt);
    expect(k.gonderilen()).toEqual([a]);
  });

  it.each(['AUTO', 'ASK'] as const)('%s: geçici kimlikli adisyon sunucudaki kimliğiyle bir kez gider', async (mod) => {
    const k = await kasa({ mod, eskiSunucu: true });
    const gecici = await k.ekle();
    k.baglan();
    await yatis(k.rt);
    const gercek = [...k.srv.tickets.keys()][0];
    expect(gercek).not.toBe(gecici);
    if (mod === 'ASK') {
      expect(k.rt.kitchenPending()).toEqual([gercek]);
      await k.rt.sendKitchen(gercek);
    }
    await bekle(() => expect(k.gonderilen()).toEqual([gercek]));
    expect(k.rt.kitchenPending()).toEqual([]);
  });
});

describe('ödeme ile çakışma', () => {
  it.each(['AUTO', 'ASK'] as const)('%s: ödeme fişi basılırken masa ne gönderilir ne sorulur; geçici kimlikle tutulan kayıt da tanınır, öbür masa sürer', async (mod) => {
    const k = await kasa({ mod, eskiSunucu: true });
    const gecici = await k.ekle();
    await k.rt.printReviews.begin(k.inceleme(gecici));
    k.baglan();
    await yatis(k.rt);
    const odenen = [...k.srv.tickets.keys()][0];
    k.kop();
    await k.ekle();
    k.baglan();
    await yatis(k.rt);
    const oteki = [...k.srv.tickets.keys()].find((x) => x !== odenen)!;
    if (mod === 'ASK') expect(k.rt.kitchenPending()).toEqual([oteki]);
    else expect(k.gonderilen()).toEqual([oteki]);
    expect(k.sorulan.flat()).not.toContain(odenen);
    await k.rt.sendKitchen(odenen); // eski ekrandaki düğme
    expect(k.gonderilen(odenen)).toEqual([]);
  });

  it.each(['AUTO', 'ASK'] as const)('%s: adisyon okunurken ödeme başlarsa gönderim komutu çıkmaz', async (mod) => {
    const k = await kasa({ mod });
    const id = await k.ekle();
    let birak!: () => void;
    let okunuyor = false;
    k.ara.fn = (method, path) => {
      if (method !== 'GET' || path !== `/pos/tickets/${id}` || k.rt.outbox.size) return;
      okunuyor = true;
      return new Promise<void>((r) => { birak = r; });
    };
    k.baglan();
    if (mod === 'ASK') {
      await bekle(() => expect(k.rt.kitchenPending()).toEqual([id]));
      void k.rt.sendKitchen(id).catch(() => undefined);
    }
    await bekle(() => expect(okunuyor).toBe(true));
    await k.rt.printReviews.begin(k.inceleme(id));
    birak();
    await new Promise((r) => setTimeout(r, 60));
    expect(k.gonderilen()).toEqual([]);
    expect(k.rt.kitchenPending()).toEqual([]);
  });

  it.each(['AUTO', 'ASK'] as const)('%s: sayfa ödeme fişi basılırken kapandıysa yeni açılış geçici kimlikli masayı ne gönderir ne sorar', async (mod) => {
    const factory = new IDBFactory();
    const ilk = await kasa({ mod, factory, eskiSunucu: true });
    const gecici = await ilk.ekle();
    await ilk.rt.printReviews.begin(ilk.inceleme(gecici));
    ilk.rt.stop();
    ilk.rt.db.close();
    const k = await kasa({ mod, factory, srv: ilk.srv, eskiSunucu: true });
    k.baglan();
    await yatis(k.rt);
    expect([...k.srv.tickets.keys()]).toHaveLength(1);
    expect(k.gonderilen()).toEqual([]);
    expect(k.sorulan).toEqual([]);
    expect(k.rt.kitchenPending()).toEqual([]);
    expect(await k.rt.printReviews.interrupted(KASA)).toMatchObject([{ ticketId: gecici, amount: 1500 }]);
  });

  it('adisyon okunurken aynı kasanın başka sekmesinde ödeme başlarsa gönderim komutu çıkmaz', async () => {
    const factory = new IDBFactory();
    const k = await kasa({ mod: 'AUTO', factory });
    const id = await k.ekle();
    const sekme = new PrintReviews(createPosDb(factory), (x) => x);
    let basladi = false;
    k.ara.fn = async (method, path) => {
      if (method !== 'GET' || path !== `/pos/tickets/${id}` || k.rt.outbox.size || basladi) return;
      await sekme.begin(k.inceleme(id));
      basladi = true;
    };
    k.baglan();
    await bekle(() => expect(basladi).toBe(true));
    await new Promise((r) => setTimeout(r, 60));
    expect(k.gonderilen()).toEqual([]);
  });
});

describe('aynı anda iki eşitleme ve hatalar', () => {
  it('iki eşitleme aynı masayı birlikte okursa tek gönderim çıkar', async () => {
    const k = await kasa({ mod: 'AUTO' });
    const id = await k.ekle();
    const bekleyen: (() => void)[] = [];
    k.ara.fn = (method, path) => (method === 'GET' && path === `/pos/tickets/${id}` && !k.rt.outbox.size ? new Promise<void>((r) => { bekleyen.push(r); }) : undefined);
    k.baglan();
    await bekle(() => expect(bekleyen).toHaveLength(1));
    void k.rt.engine.drain();
    await bekle(() => expect(bekleyen).toHaveLength(2));
    for (const f of bekleyen) f();
    await bekle(() => expect(k.gonderilen()).toEqual([id]));
    await new Promise((r) => setTimeout(r, 60));
    expect(k.gonderilen()).toEqual([id]);
    expect(k.rt.kitchenPending()).toEqual([]);
  });

  it.each([
    ['adisyon okuması', (id: string, method: string, path: string) => method === 'GET' && path === `/pos/tickets/${id}`],
    ['gönderim komutu', (id: string, method: string, path: string, body?: Json) => method === 'POST' && path.startsWith(`/pos/tickets/${id}/`) && body?.type === 'SEND'],
  ] as const)('bir masanın %s yolda düşerse öbürü gider; düşen masa listede kalır ve yeniden gönderilebilir', async (_ad, duser) => {
    const k = await kasa({ mod: 'AUTO' });
    const [a, b] = [await k.ekle(), await k.ekle()];
    let dussun = true;
    k.ara.fn = (method, path, body) => {
      if (dussun && !k.rt.outbox.size && duser(a, method, path, body)) throw new TypeError('Failed to fetch');
    };
    const uygulanan = () => k.srv.applied.filter((c) => c.type === 'SEND').map((c) => c.ticketId);
    k.baglan();
    await bekle(() => expect(uygulanan()).toEqual([b]));
    await bekle(() => expect(k.rt.kitchenPending()).toEqual([a]));
    dussun = false;
    await k.rt.sendKitchen(a);
    expect(uygulanan()).toEqual([b, a]);
    expect(k.rt.kitchenPending()).toEqual([]);
  });

  it('bağlantı adisyon okunurken yeniden koparsa komut çıkmaz, masa unutulmaz', async () => {
    const k = await kasa({ mod: 'AUTO' });
    const id = await k.ekle();
    let birak: (() => void) | null = null;
    k.ara.fn = (method, path) => (method === 'GET' && path === `/pos/tickets/${id}` && !k.rt.outbox.size && !birak ? new Promise<void>((r) => { birak = r; }) : undefined);
    k.baglan();
    await bekle(() => expect(birak).not.toBeNull());
    k.rt.conn.setBrowserOnline(false);
    birak!();
    await new Promise((r) => setTimeout(r, 60));
    expect(k.gonderilen()).toEqual([]);
    k.rt.conn.setBrowserOnline(true);
    await bekle(() => expect(k.gonderilen()).toEqual([id]));
  });
});
