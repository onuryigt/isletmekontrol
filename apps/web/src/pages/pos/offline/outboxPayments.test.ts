/**
 * Aynı kasanın iki sekmesi aynı depoyu paylaşır. Ödeme, sekmenin bildiği
 * ödemelerle diskteki ödemeler aynıysa ve aynı yazma işleminde yazılır.
 */
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createPosDb, type PosDb } from './idb';
import { type NewOutboxEntry, Outbox, type OutboxEntry } from './outbox';
import { PrintReviews } from './printReview';

afterEach(() => void vi.restoreAllMocks());

const kayit = (over: Partial<NewOutboxEntry> = {}): NewOutboxEntry => ({
  opId: crypto.randomUUID(), terminalId: 'term-1', ticketId: 't1', kind: 'COMMAND', cmd: { type: 'ADD_ITEM', menuItemId: 'tost' },
  membershipId: 'm-ayse', staffName: 'Ayşe', createdAt: '2026-12-22T10:00:00.000Z', offline: true, ...over,
});
const odeme = (amount: number, kalan: number, over: Partial<NewOutboxEntry> = {}) =>
  kayit({ cmd: { type: 'PAY', paymentMethodId: 'nakit', mode: 'AMOUNT', amount, expectedRemaining: kalan }, ...over });
const DEGISTI = { code: 'POS_PAY_CHANGED' };

async function sekme(factory: IDBFactory, alias?: (id: string) => string) {
  const db = createPosDb(factory);
  const kuyruk = new Outbox(db, alias);
  await kuyruk.ready;
  return { db, kuyruk };
}
const disk = async (db: PosDb) => (await db.getAll<OutboxEntry>('outbox')).flatMap((e) => (e.cmd?.type === 'PAY' ? [e.cmd.amount] : []));

describe('iki sekme aynı adisyondan ödeme alır', () => {
  it.each([
    ['tam ve tam', 6_000, 6_000], ['kısmi ve tam', 2_000, 6_000], ['tam ve kısmi', 6_000, 2_000], ['iki eşit pay', 3_000, 3_000],
  ])('aynı anda %s: 25 denemenin her birinde yalnız biri yazılır, öbürü durdurulur', async (_ad, x, y) => {
    for (let i = 0; i < 25; i++) {
      const f = new IDBFactory();
      const [a, b] = [await sekme(f), await sekme(f)];
      const r = await Promise.allSettled([a.kuyruk.add(odeme(x, 6_000)), b.kuyruk.add(odeme(y, 6_000))]);
      expect(r.filter((q) => q.status === 'fulfilled')).toHaveLength(1);
      expect(r.find((q) => q.status === 'rejected')).toMatchObject({ reason: DEGISTI });
      expect(await disk(a.db)).toEqual([r[0].status === 'fulfilled' ? x : y]);
      // Durdurulan ödeme sekmenin kendi listesinde de görünmez.
      expect(a.kuyruk.size + b.kuyruk.size).toBe(1);
    }
  });

  it('art arda: ikinci sekme durur, listeyi yenileyince önceki ödemeyi görür ve kalanı yazar', async () => {
    const f = new IDBFactory();
    const [a, b] = [await sekme(f), await sekme(f)];
    await a.kuyruk.add(odeme(4_000, 6_000));
    await expect(b.kuyruk.verifyPayments('t1')).rejects.toMatchObject(DEGISTI); // fiş basılmadan önce
    await expect(b.kuyruk.add(odeme(6_000, 6_000))).rejects.toMatchObject(DEGISTI);
    await b.kuyruk.reload();
    await b.kuyruk.verifyPayments('t1');
    await b.kuyruk.add(odeme(2_000, 2_000));
    expect(await disk(b.db)).toEqual([4_000, 2_000]);
    await expect(a.kuyruk.add(odeme(2_000, 2_000))).rejects.toMatchObject(DEGISTI);
    expect(await disk(b.db)).toEqual([4_000, 2_000]);
  });

  it('başka adisyonun ödemesi ve öbür sekmede eklenen ürün ödemeyi durdurmaz', async () => {
    const f = new IDBFactory();
    const [a, b] = [await sekme(f), await sekme(f)];
    await a.kuyruk.add(odeme(6_000, 6_000, { ticketId: 't2' }));
    await a.kuyruk.add(kayit());
    await b.kuyruk.verifyPayments('t1');
    await b.kuyruk.add(odeme(6_000, 6_000));
    expect(await disk(b.db)).toEqual([6_000, 6_000]);
  });

  it('geçici kimlikle yazılmış ödeme, adisyon sunucu kimliği aldıktan sonra da görülür', async () => {
    const f = new IDBFactory();
    const es = (id: string) => (id === 'gecici' ? 'sunucu' : id);
    const [a, b] = [await sekme(f), await sekme(f, es)];
    await a.kuyruk.add(odeme(6_000, 6_000, { ticketId: 'gecici' }));
    await expect(b.kuyruk.verifyPayments('sunucu')).rejects.toMatchObject(DEGISTI);
    await expect(b.kuyruk.add(odeme(6_000, 6_000, { ticketId: 'sunucu' }))).rejects.toMatchObject(DEGISTI);
  });

  it('başka kasada alınmış ve aktarılmış nakit bu denetime takılıp kaybolmaz', async () => {
    const f = new IDBFactory();
    const [a, b] = [await sekme(f), await sekme(f)];
    await a.kuyruk.add(odeme(4_000, 6_000));
    await b.kuyruk.add(odeme(2_000, 6_000, { relayed: true, terminalId: 'term-2' }));
    expect(await disk(b.db)).toEqual([4_000, 2_000]);
  });

  it('eski sürümde açık kalmış sekmenin denetimsiz yazdığı ödemeyi yeni sekme görür', async () => {
    const f = new IDBFactory();
    const yeni = await sekme(f);
    const eski = createPosDb(f);
    await eski.put('outbox', { ...odeme(6_000, 6_000), state: 'queued', attempts: 0 });
    await expect(yeni.kuyruk.verifyPayments('t1')).rejects.toMatchObject(DEGISTI);
    await expect(yeni.kuyruk.add(odeme(6_000, 6_000))).rejects.toMatchObject(DEGISTI);
    expect(await disk(yeni.db)).toEqual([6_000]);
  });

  it('kendi ödemesi gönderilip kuyruktan çıkınca aynı sekme sıradaki payı alabilir', async () => {
    const { db, kuyruk } = await sekme(new IDBFactory());
    const ilk = await kuyruk.add(odeme(4_000, 6_000));
    await kuyruk.verifyPayments('t1');
    void kuyruk.remove(ilk.seq);
    await kuyruk.verifyPayments('t1');
    await kuyruk.add(odeme(2_000, 2_000));
    expect(await disk(db)).toEqual([2_000]);
  });
});

describe('depo yazamaz ya da okunamazsa ödeme alınmış sayılmaz', () => {
  it('kota dolu: ödeme hata verir, sekmede ve diskte görünmez; yer açılınca aynı ödeme bir kez yazılır', async () => {
    const { db, kuyruk } = await sekme(new IDBFactory());
    await kuyruk.add(kayit());
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('dolu', 'QuotaExceededError'); });
    const p = odeme(6_000, 6_000);
    await expect(kuyruk.add(p)).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(kuyruk.byOp(p.opId)).toBeUndefined();
    put.mockRestore();
    expect(await disk(db)).toEqual([]);
    await kuyruk.verifyPayments('t1');
    await kuyruk.add(p);
    expect(await disk(db)).toEqual([6_000]);
  });

  it('yazma isteği geçip işlem sonradan iptal olursa ödeme alınmış sayılmaz', async () => {
    const { db, kuyruk } = await sekme(new IDBFactory());
    const asil = IDBObjectStore.prototype.put;
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a: Parameters<typeof asil>) {
      const r = asil.apply(this, a);
      queueMicrotask(() => r.addEventListener('success', () => this.transaction.abort()));
      return r;
    });
    await expect(kuyruk.add(odeme(6_000, 6_000))).rejects.toBeTruthy();
    put.mockRestore();
    expect(kuyruk.size).toBe(0);
    expect(await disk(db)).toEqual([]);
  });

  it('açılışta kuyruk okunamadıysa diskte duran ödemenin üstüne ikinci ödeme yazılmaz', async () => {
    const f = new IDBFactory();
    await (await sekme(f)).kuyruk.add(odeme(6_000, 6_000));
    const oku = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => { throw new DOMException('okunamadı', 'UnknownError'); });
    const b = await sekme(f);
    expect(b.kuyruk.size).toBe(0);
    await expect(b.kuyruk.verifyPayments('t1')).rejects.toBeTruthy(); // depo hâlâ kapalı
    oku.mockRestore();
    await expect(b.kuyruk.verifyPayments('t1')).rejects.toMatchObject(DEGISTI);
    await expect(b.kuyruk.add(odeme(6_000, 6_000))).rejects.toMatchObject(DEGISTI);
    expect(await disk(b.db)).toEqual([6_000]);
  });
});

describe('eski sürüm deposu', () => {
  const v1 = (f: IDBFactory) => new Promise<IDBDatabase>((ok, no) => {
    const r = f.open('ik-pos', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('outbox', { keyPath: 'seq', autoIncrement: true });
      for (const s of ['snapshots', 'pins', 'meta']) r.result.createObjectStore(s);
      r.result.createObjectStore('synclog', { keyPath: 'id', autoIncrement: true });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
  const yaz = (d: IDBDatabase, v: unknown) => new Promise<void>((ok) => {
    const tx = d.transaction('outbox', 'readwrite');
    tx.objectStore('outbox').put(v);
    tx.oncomplete = () => ok();
  });

  it('yükseltmeden önce alınmış ödeme bilinir: kalan yazılır, öbür sekmenin eski tutarı durur', async () => {
    const f = new IDBFactory();
    const d = await v1(f);
    await yaz(d, { ...odeme(4_000, 6_000), state: 'queued', attempts: 0 });
    d.close();
    const [a, b] = [await sekme(f), await sekme(f)];
    expect(a.db.persistent).toBe(true);
    await a.kuyruk.add(odeme(2_000, 2_000));
    await expect(b.kuyruk.add(odeme(2_000, 2_000))).rejects.toMatchObject(DEGISTI);
    expect(await disk(a.db)).toEqual([4_000, 2_000]);
  });

  it('eski sekme depoyu açık tuttuğu için yükseltilemezse fişli ödeme "Para almayın" diyerek durur', async () => {
    const f = new IDBFactory();
    const eski = await v1(f); // `versionchange` olayında kapanmaz
    const { db } = await sekme(f);
    expect(db.persistent).toBe(false);
    const inceleme = new PrintReviews(db, (id) => id);
    await expect(inceleme.begin({ opId: 'o1', ticketId: 't1', terminalId: 'term-1', membershipId: 'm-ayse', ticket: 'Ç-1', amount: 6_000, card: false, at: '2026-12-22T10:00:00.000Z' }))
      .rejects.toMatchObject({ code: 'POS_PAY_REVIEW', message: expect.stringContaining('Para almayın') });
    eski.close();
  });
});
