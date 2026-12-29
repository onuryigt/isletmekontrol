/**
 * Kasa uygulamasıyla (Windows) yerel yazdırma kanalı.
 *
 * Bağlantı yokken fişi sunucu bastıramaz. Sayfa işi tarayıcı deposuna yazar;
 * kasa uygulaması saniyede bir okur, yazıcıya gönderir ve sonucu geri yazar.
 * Kasa uygulaması yoksa (düz tarayıcı) kanal kapalıdır ve fiş bağlantı gelince
 * sunucudan basılır (docs/pos-cevrimdisi.md §22).
 */
import { createPosDb } from './idb';
import type { PrintDocument } from '../../../lib/printRender/print-types';

export const TILL_KEY = 'ik.pos.till';
export const QUEUE_KEY = 'ik.pos.lp.q';
export const RESULT_KEY = 'ik.pos.lp.r';
/** Kasa uygulaması en geç bu kadar önce kendini bildirmiş olmalı. */
export const TILL_ALIVE_MS = 8000;

export interface TillPrinter {
  id: string;
  name: string;
  connection: string;
  host: string | null;
  port: number | null;
  usbName: string | null;
  columns: number | null;
}

export interface TillJob {
  id: string;
  /** KITCHEN, RECEIPT ya da DRAWER (yalnız çekmece). */
  kind: 'KITCHEN' | 'RECEIPT' | 'DRAWER';
  printer: TillPrinter;
  document?: PrintDocument;
  copies: number;
  /** Mutfak fişindeki toplam adet (sunucuyla karşılaştırılır; kasa kullanmaz). */
  qty?: number;
  at: number;
}

export interface TillResult {
  ok: boolean;
  code?: string;
  error?: string;
  at: number;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

const read = <T>(store: Store, key: string, fallback: T): T => {
  try {
    const raw = store.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** Başka bir işin veya bozuk bir kaydın yanıtı baskı kararı veremez. */
type StoredResult = TillResult & { waiting?: true };
function resultsOf(store: Store): Record<string, StoredResult> | null {
  // Yalnız hiç kayıt olmaması boş sonuçtur. Okuma hatasında diğer işlerin
  // yanıtlarını ezmek veya kayıp bir yanıt yüzünden tekrar basmak güvenli değil.
  try {
    const raw = store.getItem(RESULT_KEY);
    if (raw === null) return {};
    const results = JSON.parse(raw);
    return results && typeof results === 'object' && !Array.isArray(results) ? results : null;
  } catch {
    return null;
  }
}

function validResult(r: TillResult | undefined): r is TillResult {
  // Eşleştirme tekil iş kimliğiyle yapılır. İş sürerken sistem saati düzeltilebilir.
  return !!r && typeof r.ok === 'boolean' && Number.isFinite(r.at);
}

// Kasa bu kodları yalnız teslim başlamadıysa bildirir. Yeni bir kodun
// güvenli olduğu doğrulanana kadar fişi ya da çekmeceyi tekrarlama.
const NOT_DELIVERED = new Set(['TIMEOUT', 'OFFLINE', 'PRINTER_OFFLINE', 'NO_TILL', 'NO_PRINTER', 'PAPER_OUT', 'COVER_OPEN', 'DRIVER_ERROR']);
export function notDelivered(r: TillResult | undefined): boolean {
  return validResult(r) && !r.ok && typeof r.code === 'string' && NOT_DELIVERED.has(r.code);
}

/** Kişi, yazıcı adresi ve fiş içeriği olmadan yalnız bu işlemin tekrar önleme bilgisi. */
export interface PendingPaymentPrint {
  id: string;
  at: number;
  marks: string[];
}

/** Geç gelen yanıt yalnız ilk aktarımdan önce değerlendirilir. Belirsiz iş otomatik tekrarlanmaz. */
export function paymentPrintMarks(marks: string[], pending: PendingPaymentPrint[], store: Store = localStorage): string[] {
  const results = resultsOf(store);
  const keep = new Set(marks);
  for (const job of pending) {
    if (notDelivered(results?.[job.id])) {
      for (const mark of job.marks) keep.delete(mark);
    }
  }
  return [...keep];
}

/** Kasa uygulaması açık ve yerel basıma hazır mı. */
export function tillAlive(store: Store = localStorage, now = Date.now()): boolean {
  const mark = read<{ at?: number } | null>(store, TILL_KEY, null);
  return typeof mark?.at === 'number' && Math.abs(now - mark.at) <= TILL_ALIVE_MS;
}

export interface TillOptions {
  store?: Store;
  /** Kasanın işi almasını bekleme süresi. */
  timeoutMs?: number;
  /** Kasanın aldığı işin sonucunu bekleme süresi. */
  claimedTimeoutMs?: number;
  pollMs?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const PRINT_REV = 'ik.pos.lp.rev';

// Kilit devredildiğinde diğer sekme henüz eski localStorage kopyasını görüyor
// olabilir. Son yazım işaretini görmeden önceki kuyruğun üzerine yazma.
export async function withTillLock<T>(store: Store, run: () => T): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) return run();
  let expired = false;
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error('PRINT_LOCK_TIMEOUT'));
    }, 2000);
  });
  const write = async () => {
    if (expired) throw new Error('PRINT_LOCK_TIMEOUT');
    if (typeof indexedDB === 'undefined' || store !== localStorage) return run();
    const db = createPosDb();
    try {
      const last = await db.get<{ id: string; at: number }>('meta', PRINT_REV);
      if (last && Math.abs(Date.now() - last.at) < 60000) {
        const start = performance.now();
        while (store.getItem(PRINT_REV) !== last.id) {
          if (performance.now() - start >= 500) throw new Error('PRINT_QUEUE_STALE');
          await new Promise(resolve => setTimeout(resolve, 5));
        }
      }
      if (expired) throw new Error('PRINT_LOCK_TIMEOUT');
      const result = run();
      const id = crypto.randomUUID();
      store.setItem(PRINT_REV, id);
      await db.put('meta', { id, at: Date.now() }, PRINT_REV);
      return result;
    } finally { db.close(); }
  };
  try {
    // Hem kilit sırasına hem kilit altındaki depo işlemine aynı üst sınırı uygula.
    const locked = locks.request('ik-pos-till-print', () => Promise.race([write(), timeout]));
    return await Promise.race([locked, timeout]);
  } finally { clearTimeout(timer!); }
}

function enqueue(jobs: TillJob[], store: Store, now: () => number, out: Record<string, TillResult>, unknown: () => TillResult) {
  // Önceki çağrı zaman aşımına uğradıktan sonra kasa yanıt vermiş olabilir.
  // Sonucu olan işi yazıcıya veya çekmeceye ikinci kez gönderme.
  const previous = resultsOf(store);
  const pending = new Map<string, TillJob>();
  for (const job of jobs) {
    if (!previous) out[job.id] = unknown();
    else if (validResult(previous[job.id])) out[job.id] = previous[job.id];
    else if (Object.hasOwn(previous, job.id)) out[job.id] = unknown();
    else if (!pending.has(job.id)) pending.set(job.id, job);
  }
  if (!previous || !pending.size) return pending;
  let queue: TillJob[];
  try {
    queue = JSON.parse(store.getItem(QUEUE_KEY) ?? '[]');
    const queued = new Set(queue.map(j => j.id));
    // Önceki çağrının sonucu ve zaman aşımı o çağrıya aittir.
    for (const id of pending.keys()) {
      if (!queued.has(id)) continue;
      out[id] = unknown();
      pending.delete(id);
    }
  } catch {
    // Okunamayan kuyruğu ezme, yeniden baskıya izin verme.
    for (const id of pending.keys()) out[id] = unknown();
    return new Map<string, TillJob>();
  }
  if (!pending.size) return new Map<string, TillJob>();
  if (!tillAlive(store, now())) {
    for (const id of pending.keys()) out[id] = { ok: false, code: 'NO_TILL', error: 'Kasa uygulaması açık değil.', at: now() };
    return new Map<string, TillJob>();
  }
  // Windows işi alırken kuyruğu boşaltır. Çıktı gelene kadar başka bir
  // sekme boş kuyruğu "hiç gönderilmedi" saymasın. Kasa aynı kaydı sonuçla ezer.
  const reserved = { ...previous };
  for (const id of pending.keys()) reserved[id] = { ...unknown(), waiting: true };
  let saved = false;
  try {
    // Kasa.cs LocalRead kuyruğu boşalttıktan sonra zamanı da içeren zarfı
    // denetler. Sınırı aşacak eklemeyi iki depo kaydına da dokunmadan reddet.
    const next = JSON.stringify([...queue, ...pending.values()]);
    const envelope = JSON.stringify({ now: now(), jobs: [] }).length - 2;
    if (next.length + envelope > 4_000_000) throw new Error('PRINT_QUEUE_TOO_LARGE');
    store.setItem(RESULT_KEY, JSON.stringify(reserved));
    saved = true;
    store.setItem(QUEUE_KEY, next);
  } catch {
    if (saved) {
      try { store.setItem(RESULT_KEY, JSON.stringify(previous)); } catch { /* belirsiz kalır */ }
    }
    for (const id of pending.keys()) out[id] = { ok: false, code: 'DRIVER_ERROR', error: 'Fiş kasaya iletilemedi.', at: now() };
    return new Map<string, TillJob>();
  }
  return pending;
}

/**
 * Süre dolunca yalnız hâlâ kuyrukta olduğu doğrulanan iş geri çekilir.
 * Kasanın aldığı işin sonucu belirsizse yeniden baskıya izin verilmez.
 */
export async function printOnTill(jobs: TillJob[], o: TillOptions = {}): Promise<Record<string, TillResult>> {
  const store = o.store ?? localStorage;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: Record<string, TillResult> = {};
  if (!jobs.length) return out;
  const unknown = (): TillResult => ({ ok: false, code: 'DELIVERY_UNKNOWN', error: 'Yazıcıdan yanıt gelmedi; fiş basılmış olabilir.', at: now() });
  let pending: Map<string, TillJob>;
  try {
    pending = await withTillLock(store, () => enqueue(jobs, store, now, out, unknown));
  } catch {
    for (const job of jobs) out[job.id] ??= unknown();
    return out;
  }
  if (!pending.size) return out;
  // Kasa işi aldığında kuyruktan çıkarır. Alınmamış iş kısa sürede geri çekilir; alınmış iş
  // (yazıcı yanıtı bekleniyor olabilir) daha uzun beklenir ki aynı fişi sonra sunucu da basmasın.
  const start = performance.now();
  const pickBy = o.timeoutMs ?? 8000;
  const hardBy = o.claimedTimeoutMs ?? 60000;
  const poll = Math.max(1, o.pollMs ?? 250);
  // Gerçek geçen süre arka planda geciken yoklamayı, toplam bekleme
  // ise uyku sırasında duran sayacı da hesaba katar.
  let waited = 0;
  const want = new Set(pending.keys());
  // Son uyku sırasında (tam süre sınırında) gelen yanıtı da oku.
  while (want.size) {
    const results = resultsOf(store);
    for (const id of [...want]) {
      if (results && !results[id]?.waiting && validResult(results[id])) {
        out[id] = results[id];
        want.delete(id);
      }
    }
    if (!want.size) break;
    const elapsed = Math.max(waited, performance.now() - start);
    if (elapsed >= pickBy) {
      try {
        await withTillLock(store, () => {
          const waiting = read<TillJob[]>(store, QUEUE_KEY, []);
          const untouched = Array.isArray(waiting) ? waiting.filter(q => q && want.has(q.id)) : [];
          if (!untouched.length) return;
          store.setItem(QUEUE_KEY, JSON.stringify(waiting.filter(q => q && !want.has(q.id))));
          for (const q of untouched) {
            out[q.id] = { ok: false, code: 'TIMEOUT', error: 'Kasa uygulaması yanıt vermedi.', at: now() };
            want.delete(q.id);
          }
        });
      } catch {
        // İş hâlâ kuyrukta olabilir. Yeniden bastırılmasına izin verme.
        break;
      }
      if (!want.size) break;
    }
    if (elapsed >= hardBy) break;
    const delay = Math.min(poll, (elapsed < pickBy ? Math.min(pickBy, hardBy) : hardBy) - elapsed);
    await sleep(delay);
    waited += delay;
  }
  for (const id of want) out[id] = unknown();
  // Okunan sonuçları temizle (liste büyümesin).
  try {
    await withTillLock(store, () => {
      const rest = resultsOf(store);
      if (!rest) return;
      for (const j of pending.values()) {
        // Henüz okunmamış geç sonucu veya daha yeni bir yazımı silme.
        if (rest[j.id]?.waiting && out[j.id]?.code === 'TIMEOUT') delete rest[j.id];
        else if (!want.has(j.id) && out[j.id]?.at === rest[j.id]?.at && out[j.id]?.ok === rest[j.id]?.ok) delete rest[j.id];
      }
      const cutoff = now() - 24 * 3600 * 1000;
      for (const [id, r] of Object.entries(rest)) if (!r || r.at < cutoff) delete rest[id];
      store.setItem(RESULT_KEY, JSON.stringify(rest));
    });
  } catch {
    /* yok say */
  }
  return out;
}
