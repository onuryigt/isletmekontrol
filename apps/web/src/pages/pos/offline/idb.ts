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
 */

export type StoreName = 'outbox' | 'snapshots' | 'pins' | 'meta' | 'synclog';

const AUTO_KEY: Partial<Record<StoreName, string>> = { outbox: 'seq', synclog: 'id' };
const STORES: StoreName[] = ['outbox', 'snapshots', 'pins', 'meta', 'synclog'];
export const POS_DB_NAME = 'ik-pos';
const DB_VERSION = 1;

export interface PosDb {
  /** false: veriler yalnız bellekte (sayfa kapanınca gider). */
  readonly persistent: boolean;
  /** Veritabanı açıldı (ya da belleğe düşüldü). */
  readonly ready: Promise<void>;
  get<T>(store: StoreName, key: IDBValidKey): Promise<T | undefined>;
  /** Anahtar sırasıyla bütün kayıtlar. */
  getAll<T>(store: StoreName): Promise<T[]>;
  /** Kendiliğinden artan depolarda (`outbox`, `synclog`) anahtar kayıttadır; diğerlerinde `key` verilir. */
  put<T>(store: StoreName, value: T, key?: IDBValidKey): Promise<IDBValidKey>;
  delete(store: StoreName, key: IDBValidKey | IDBValidKey[]): Promise<void>;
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
    async getAll<T>(s: StoreName) {
      return [...m(s).entries()].sort(([a], [b]) => compareKeys(a, b)).map(([, v]) => clone(v as T));
    },
    async put<T>(s: StoreName, value: T, key?: IDBValidKey) {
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
    async delete(s: StoreName, key: IDBValidKey | IDBValidKey[]) {
      for (const k of Array.isArray(key) ? key : [key]) m(s).delete(k);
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
  const withStore = async <T>(s: StoreName, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const tx = db!.transaction(s, mode);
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
    async getAll<T>(s: StoreName) {
      await ready;
      if (fallback) return fallback.getAll<T>(s);
      return ((await withStore<T[]>(s, 'readonly', (st) => st.getAll() as IDBRequest<T[]>)) ?? []) as T[];
    },
    async put<T>(s: StoreName, value: T, key?: IDBValidKey) {
      await ready;
      if (fallback) return fallback.put(s, value, key);
      const field = AUTO_KEY[s];
      const v = field && (value as Record<string, unknown>)[field] === undefined ? (() => {
        const copy = { ...(value as object) } as Record<string, unknown>;
        delete copy[field];
        return copy;
      })() : value;
      return (await withStore<IDBValidKey>(s, 'readwrite', (st) => (field ? st.put(v) : st.put(v, key)))) as IDBValidKey;
    },
    async delete(s: StoreName, key: IDBValidKey | IDBValidKey[]) {
      await ready;
      if (fallback) return fallback.delete(s, key);
      const keys = Array.isArray(key) ? key : [key];
      if (!keys.length) return;
      const tx = db!.transaction(s, 'readwrite');
      for (const k of keys) tx.objectStore(s).delete(k);
      await txDone(tx);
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
