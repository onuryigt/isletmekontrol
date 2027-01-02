/**
 * POS-10a: satış ekranının yerel deposu. IndexedDB `ik-pos` veritabanı;
 * tarayıcıda IndexedDB yoksa (eski tarayıcı, bazı gizli pencereler, jsdom
 * testleri) ya da açılamazsa aynı arayüzle bellekte çalışır ve `persistent`
 * false olur (ekran "kuyruk bu tarayıcıda kalıcı değil" der).
 *
 * Depolar (docs/pos-cevrimdisi.md §1):
 * - `outbox`   kuyruk kayıtları (anahtar `seq`, kendiliğinden artar: gönderim sırası)
 * - `snapshots` son bilinen haller (anahtar: ad)
 * - `pins`     çevrimdışı PIN kayıtları (anahtar: `terminalId:membershipId`)
 * - `meta`     küçük ayarlar ve sayaçlar (anahtar: ad)
 * - `synclog`  eşitleme günlüğü (anahtar `id`, kendiliğinden artar)
 * - `relaylog` ana kasanın başka cihazlardan aldığı işlemlerin ilk sonucu
 *              (anahtar: `opId`; §23.8, 7 gün). Sürüm 2 ile eklendi; sürüm
 *              1'deki depolar ve verileri yükseltmede olduğu gibi kalır.
 */

export type StoreName = 'outbox' | 'snapshots' | 'pins' | 'meta' | 'synclog' | 'relaylog';

const AUTO_KEY: Partial<Record<StoreName, string>> = { outbox: 'seq', synclog: 'id' };
const STORES: StoreName[] = ['outbox', 'snapshots', 'pins', 'meta', 'synclog', 'relaylog'];
export const POS_DB_NAME = 'ik-pos';
export const POS_DB_VERSION = 2;
const DB_VERSION = POS_DB_VERSION;

type PairUpdate<A, B> = (first: A | undefined, second: B | undefined) => [A, B];

export interface PosDb {
  /** Açık ve kapalı adisyonları tek işlemde oku, değiştir ve birlikte kaydet. */
  updateSnapshotPair<A, B>(a: string, b: string, update: PairUpdate<A, B>): Promise<[A, B]>;
  /** false: veriler yalnız bellekte (sayfa kapanınca gider). */
  readonly persistent: boolean;
  /** Veritabanı açıldı (ya da belleğe düşüldü). */
  readonly ready: Promise<void>;
  get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
  /** Aynı yazma işleminde oku ve güncelle. Dönüşüm eşzamanlı ve yan etkisiz olmalı. */
  updateMeta<T>(key: string, update: (current: T | undefined) => T): Promise<T>;
  /** Anahtar sırasıyla bütün kayıtlar. */
  getAll<T>(store: StoreName): Promise<T[]>;
  /** Kendiliğinden artan depolarda (`outbox`, `synclog`) anahtar kayıttadır; diğerlerinde `key` verilir. */
  put<T>(store: StoreName, value: T, key?: IDBValidKey, check?: (rows: T[]) => void): Promise<IDBValidKey>;
  delete<T>(store: StoreName, key: IDBValidKey | IDBValidKey[], check?: (rows: T[]) => void): Promise<void>;
  /** Devredilmiş adisyonun yerel kopyası ile doğrulanmış ödemeyi birlikte kaldır. */
  finishTransfer<T>(seq: number, snapshotKey: string, ticketId: string, matches: (rows: T[]) => boolean): Promise<boolean>;
  /** Okuma ve koşullu silme aynı işlemde yapılır. */
  deleteIf<T>(store: StoreName, key: IDBValidKey, matches: (current: T) => boolean): Promise<boolean>;
  /**
   * Kendiliğinden artan depoda kaydı yalnız hâlâ duruyorsa yazar (aynı işlemde
   * denetlenir): başka sekme silmişse silinmiş kayıt geri gelmez. Yazıldıysa true.
   */
  putIfExists<T>(store: StoreName, value: T, matches?: (current: T) => boolean): Promise<boolean>;
  /** Tek işlemde siler ve ekler (ya hepsi ya hiçbiri); eklenenlerin anahtarları döner. */
  swap<T>(store: StoreName, remove: IDBValidKey[], add: T[], check?: (rows: T[]) => void): Promise<IDBValidKey[]>;
  clear(store: StoreName): Promise<void>;
  count(store: StoreName): Promise<number>;
  close(): void;
}

function clone<T>(v: T): T {
  if (v === undefined || v === null) return v;
  return typeof structuredClone === 'function' ? structuredClone(v) : (JSON.parse(JSON.stringify(v)) as T);
}

const compareKeys = (a: IDBValidKey, b: IDBValidKey) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);

/** Bellekteki depo (IndexedDB yokken ve testlerde). */
export function memoryDb(): PosDb {
  const data = new Map<StoreName, Map<IDBValidKey, unknown>>(STORES.map((s) => [s, new Map()]));
  const seq = new Map<StoreName, number>();
  const m = (s: StoreName) => data.get(s)!;
  return {
    persistent: false,
    ready: Promise.resolve(),
    async get<T>(s: StoreName, key: IDBValidKey) {
      return clone(m(s).get(key) as T | undefined);
    },
    async updateSnapshotPair<A, B>(a: string, b: string, update: PairUpdate<A, B>) {
      const store = m('snapshots');
      const pair = update(clone(store.get(a) as A | undefined), clone(store.get(b) as B | undefined));
      const [first, second] = clone(pair);
      store.set(a, first);
      store.set(b, second);
      return pair;
    },
    async updateMeta<T>(key: string, update: (current: T | undefined) => T) {
      const value = update(clone(m('meta').get(key) as T | undefined));
      m('meta').set(key, clone(value));
      return value;
    },
    async getAll<T>(s: StoreName) {
      return [...m(s).entries()].sort(([a], [b]) => compareKeys(a, b)).map(([, v]) => clone(v as T));
    },
    async put<T>(s: StoreName, value: T, key?: IDBValidKey, check?: (rows: T[]) => void) {
      if (check) check(clone([...m(s).values()]) as T[]);
      const field = AUTO_KEY[s];
      let k = key;
      let stored: unknown = value;
      if (field) {
        const own = (value as Record<string, unknown>)[field] as number | undefined;
        if (typeof own === 'number') {
          k = own;
          seq.set(s, Math.max(seq.get(s) ?? 0, own));
        } else {
          const next = (seq.get(s) ?? 0) + 1;
          seq.set(s, next);
          k = next;
          stored = { ...(value as object), [field]: next };
        }
      }
      if (k === undefined) throw new Error(`${s}: anahtar gerekli`);
      m(s).set(k, clone(stored));
      return k;
    },
    async delete<T>(s: StoreName, key: IDBValidKey | IDBValidKey[], check?: (rows: T[]) => void) {
      if (check) check(clone([...m(s).values()]) as T[]);
      for (const k of Array.isArray(key) ? key : [key]) m(s).delete(k);
    },
    async finishTransfer<T>(seq: number, snapshotKey: string, ticketId: string, matches: (rows: T[]) => boolean) {
      const queue = m('outbox');
      if (!queue.has(seq) || !matches(clone([...queue.values()]) as T[])) return false;
      const store = m('snapshots');
      const open = clone(store.get(snapshotKey) as Record<string, unknown> | undefined);
      if (open) {
        delete open[ticketId];
        store.set(snapshotKey, open);
      }
      return queue.delete(seq);
    },
    async deleteIf<T>(s: StoreName, key: IDBValidKey, matches: (current: T) => boolean) {
      return m(s).has(key) && matches(m(s).get(key) as T) && m(s).delete(key);
    },
    async putIfExists<T>(s: StoreName, value: T, matches?: (current: T) => boolean) {
      const k = (value as Record<string, unknown>)[AUTO_KEY[s]!] as IDBValidKey;
      if (!m(s).has(k) || (matches && !matches(m(s).get(k) as T))) return false;
      m(s).set(k, clone(value));
      return true;
    },
    async swap<T>(s: StoreName, remove: IDBValidKey[], add: T[], check?: (rows: T[]) => void) {
      if (check) check(clone([...m(s).values()]) as T[]);
      add.forEach((v) => clone(v)); // yazılamayan değer varsa hiçbir şey değişmeden hata
      for (const k of remove) m(s).delete(k);
      const keys: IDBValidKey[] = [];
      for (const v of add) keys.push(await this.put(s, v));
      return keys;
    },
    async clear(s: StoreName) {
      m(s).clear();
    },
    async count(s: StoreName) {
      return m(s).size;
    },
    close() {
      /* bellek */
    },
  };
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('İşlem iptal edildi'));
    tx.onerror = () => reject(tx.error);
  });
}

function openIdb(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let r: IDBOpenDBRequest;
    try {
      r = factory.open(name, DB_VERSION);
    } catch (err) {
      reject(err);
      return;
    }
    r.onupgradeneeded = () => {
      // Yalnız eksik depolar eklenir; var olanlara (sürüm 1 verisi) dokunulmaz.
      const db = r.result;
      for (const s of STORES) {
        if (db.objectStoreNames.contains(s)) continue;
        const field = AUTO_KEY[s];
        if (field) db.createObjectStore(s, { keyPath: field, autoIncrement: true });
        else db.createObjectStore(s);
      }
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onblocked = () => reject(new Error('IndexedDB kilitli'));
  });
}

/**
 * Depoyu açar. `factory` verilmezse tarayıcının `indexedDB`'si; `null` ise
 * doğrudan bellek. Açılış başarısızsa sessizce belleğe düşer.
 */
export function createPosDb(factory?: IDBFactory | null, name = POS_DB_NAME): PosDb {
  const f = factory === undefined ? (typeof indexedDB !== 'undefined' ? indexedDB : null) : factory;
  if (!f) return memoryDb();
  let fallback: PosDb | null = null;
  let db: IDBDatabase | null = null;
  const ready = openIdb(f, name).then(
    (d) => {
      db = d;
    },
    () => {
      fallback = memoryDb();
    },
  );
  // Satış kuyruğu yazımı mümkünse diske aktarılmadan tamamlanmış sayılmaz.
  // Yeniden üretilebilen anlık görüntü ve günlükler tarayıcı varsayılanında kalır.
  const transaction = (s: StoreName, mode: IDBTransactionMode) =>
    s === 'outbox' && mode === 'readwrite'
      ? db!.transaction(s, mode, { durability: 'strict' })
      : db!.transaction(s, mode);
  const withStore = async <T>(s: StoreName, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = transaction(s, mode);
    const r = fn(tx.objectStore(s));
    const [value] = await Promise.all([r ? req(r) : Promise.resolve(undefined), txDone(tx)]);
    return value as T | undefined;
  };
  const self: PosDb = {
    get persistent() {
      return !fallback;
    },
    ready,
    async get<T>(s: StoreName, key: IDBValidKey) {
      await ready;
      if (fallback) return fallback.get<T>(s, key);
      return withStore<T>(s, 'readonly', (st) => st.get(key) as IDBRequest<T>);
    },
    async updateSnapshotPair<A, B>(a: string, b: string, update: PairUpdate<A, B>) {
      await ready;
      if (fallback) return fallback.updateSnapshotPair(a, b, update);
      const tx = transaction('snapshots', 'readwrite');
      const done = txDone(tx);
      const store = tx.objectStore('snapshots');
      const first = store.get(a);
      const second = store.get(b);
      let pair!: [A, B];
      let failure: unknown;
      // Aynı işlemde istekler sırayla biter. Yazıları işlem kapanmadan ekle.
      second.onsuccess = () => {
        try {
          pair = update(first.result, second.result);
          store.put(pair[0], a);
          if (pair[1] !== second.result) store.put(pair[1], b);
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      await done.catch(err => { throw failure ?? err; });
      return pair;
    },
    async updateMeta<T>(key: string, update: (current: T | undefined) => T) {
      await ready;
      if (fallback) return fallback.updateMeta(key, update);
      const tx = transaction('meta', 'readwrite');
      const done = txDone(tx);
      const store = tx.objectStore('meta');
      const read = store.get(key);
      let value!: T;
      let failure: unknown;
      read.onsuccess = () => {
        try {
          value = update(read.result as T | undefined);
          store.put(value, key);
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      await done.catch(err => { throw failure ?? err; });
      return value;
    },
    async getAll<T>(s: StoreName) {
      await ready;
      if (fallback) return fallback.getAll<T>(s);
      return ((await withStore<T[]>(s, 'readonly', (st) => st.getAll() as IDBRequest<T[]>)) ?? []) as T[];
    },
    async put<T>(s: StoreName, value: T, key?: IDBValidKey, check?: (rows: T[]) => void) {
      await ready;
      if (fallback) return fallback.put(s, value, key, check);
      const field = AUTO_KEY[s];
      const v = field && (value as Record<string, unknown>)[field] === undefined ? (() => {
        const copy = { ...(value as object) } as Record<string, unknown>;
        delete copy[field];
        return copy;
      })() : value;
      if (!check) return (await withStore<IDBValidKey>(s, 'readwrite', (st) => (field ? st.put(v) : st.put(v, key)))) as IDBValidKey;
      // Okuma ve ekleme aynı yazma işleminde. Başka sekme araya girip
      // aynı bakiye üzerinden ikinci bir ödeme ekleyemez.
      const tx = transaction(s, 'readwrite');
      const done = txDone(tx);
      const store = tx.objectStore(s);
      const rows = store.getAll();
      let failure: unknown;
      let saved!: IDBValidKey;
      rows.onsuccess = () => {
        try {
          check(rows.result as T[]);
          const write = field ? store.put(v) : store.put(v, key);
          write.onsuccess = () => { saved = write.result; };
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      await done.catch(err => { throw failure ?? err; });
      return saved;
    },
    async delete<T>(s: StoreName, key: IDBValidKey | IDBValidKey[], check?: (rows: T[]) => void) {
      await ready;
      if (fallback) return fallback.delete(s, key, check);
      const keys = Array.isArray(key) ? key : [key];
      if (!keys.length) return;
      const tx = transaction(s, 'readwrite');
      const done = txDone(tx);
      const store = tx.objectStore(s);
      const remove = () => { for (const k of keys) store.delete(k); };
      if (!check) {
        remove();
        return done;
      }
      // Başka sekme kontrol ile silme arasına yazamasın.
      const rows = store.getAll();
      let failure: unknown;
      rows.onsuccess = () => {
        try {
          check(rows.result as T[]);
          remove();
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      await done.catch(err => { throw failure ?? err; });
    },
    async finishTransfer<T>(seq: number, snapshotKey: string, ticketId: string, matches: (rows: T[]) => boolean) {
      await ready;
      if (fallback) return fallback.finishTransfer(seq, snapshotKey, ticketId, matches);
      const tx = db!.transaction(['outbox', 'snapshots'], 'readwrite', { durability: 'strict' });
      const done = txDone(tx);
      const queue = tx.objectStore('outbox');
      const store = tx.objectStore('snapshots');
      const rows = queue.getAll();
      const snapshot = store.get(snapshotKey);
      let removed = false;
      let failure: unknown;
      snapshot.onsuccess = () => {
        try {
          // İstekler aynı işlemde, sırayla tamamlanır. Başka sekme araya yazamaz.
          if (!matches(rows.result as T[])) return;
          const open = snapshot.result as Record<string, unknown> | undefined;
          if (open) {
            delete open[ticketId];
            store.put(open, snapshotKey);
          }
          queue.delete(seq);
          removed = true;
        } catch (err) {
          failure = err;
          tx.abort();
        }
      };
      await done.catch(err => { throw failure ?? err; });
      return removed;
    },
    async deleteIf<T>(s: StoreName, key: IDBValidKey, matches: (current: T) => boolean) {
      await ready;
      if (fallback) return fallback.deleteIf(s, key, matches);
      const tx = transaction(s, 'readwrite');
      const st = tx.objectStore(s);
      const r = st.get(key);
      let removed = false;
      r.onsuccess = () => {
        if (r.result === undefined || !matches(r.result as T)) return;
        st.delete(key);
        removed = true;
      };
      await txDone(tx);
      return removed;
    },
    async putIfExists<T>(s: StoreName, value: T, matches?: (current: T) => boolean) {
      await ready;
      if (fallback) return fallback.putIfExists(s, value, matches);
      const tx = transaction(s, 'readwrite');
      const st = tx.objectStore(s);
      const key = (value as Record<string, unknown>)[AUTO_KEY[s]!] as IDBValidKey;
      let wrote = false;
      const r = matches ? st.get(key) : st.getKey(key);
      r.onsuccess = () => {
        if (r.result === undefined || (matches && !matches(r.result as T))) return;
        wrote = true;
        st.put(value);
      };
      await txDone(tx);
      return wrote;
    },
    async swap<T>(s: StoreName, remove: IDBValidKey[], add: T[], check?: (rows: T[]) => void) {
      await ready;
      if (fallback) return fallback.swap(s, remove, add, check);
      if (check) {
        // Okuma, denetim ve yazma tek işlemde: arada başka sekme kayıt ekleyemez.
        const tx = transaction(s, 'readwrite');
        const done = txDone(tx);
        const st = tx.objectStore(s), field = AUTO_KEY[s]!, reqs: IDBRequest<IDBValidKey>[] = [];
        const read = st.getAll();
        let failure: unknown;
        read.onsuccess = () => {
          try {
            check(read.result as T[]);
            for (const k of remove) st.delete(k);
            for (const v of add) {
              const copy = { ...(v as object) } as Record<string, unknown>;
              if (copy[field] === undefined) delete copy[field];
              reqs.push(st.put(copy));
            }
          } catch (err) {
            failure = err;
            tx.abort();
          }
        };
        await done.catch(err => { throw failure ?? err; });
        return reqs.map(r => r.result);
      }
      const tx = transaction(s, 'readwrite');
      const st = tx.objectStore(s);
      const field = AUTO_KEY[s]!;
      let reqs: IDBRequest<IDBValidKey>[];
      try {
        for (const k of remove) st.delete(k);
        reqs = add.map((v) => {
          const copy = { ...(v as object) } as Record<string, unknown>;
          if (copy[field] === undefined) delete copy[field];
          return st.put(copy);
        });
      } catch (err) {
        // Yazılamayan değer: silmeler de geri alınır (ya hepsi ya hiçbiri).
        tx.abort();
        await txDone(tx).catch(() => undefined);
        throw err;
      }
      await txDone(tx);
      return reqs.map((r) => r.result);
    },
    async clear(s: StoreName) {
      await ready;
      if (fallback) return fallback.clear(s);
      await withStore(s, 'readwrite', (st) => st.clear());
    },
    async count(s: StoreName) {
      await ready;
      if (fallback) return fallback.count(s);
      return (await withStore<number>(s, 'readonly', (st) => st.count())) ?? 0;
    },
    close() {
      db?.close();
    },
  };
  return self;
}
