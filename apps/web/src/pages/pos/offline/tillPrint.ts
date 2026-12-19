/**
 * Kasa uygulamasıyla (Windows) yerel yazdırma kanalı.
 *
 * Bağlantı yokken fişi sunucu bastıramaz. Sayfa işi tarayıcı deposuna yazar;
 * kasa uygulaması saniyede bir okur, yazıcıya gönderir ve sonucu geri yazar.
 * Kasa uygulaması yoksa (düz tarayıcı) kanal kapalıdır ve fiş bağlantı gelince
 * sunucudan basılır (docs/pos-cevrimdisi.md §22).
 */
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

/**
 * İşleri kasaya verir ve her birinin sonucunu bekler. Süre dolarsa iş kuyruktan
 * geri alınır ve basılmadı sayılır (bağlantı gelince sunucu basar).
 */
export async function printOnTill(jobs: TillJob[], o: TillOptions = {}): Promise<Record<string, TillResult>> {
  const store = o.store ?? localStorage;
  const now = o.now ?? Date.now;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: Record<string, TillResult> = {};
  if (!jobs.length) return out;
  if (!tillAlive(store, now())) {
    for (const j of jobs) out[j.id] = { ok: false, code: 'NO_TILL', error: 'Kasa uygulaması açık değil.', at: now() };
    return out;
  }
  try {
    store.setItem(QUEUE_KEY, JSON.stringify([...read<TillJob[]>(store, QUEUE_KEY, []).filter((q) => !jobs.some((j) => j.id === q.id)), ...jobs]));
  } catch {
    for (const j of jobs) out[j.id] = { ok: false, code: 'DRIVER_ERROR', error: 'Fiş kasaya iletilemedi.', at: now() };
    return out;
  }
  // Kasa işi aldığında kuyruktan çıkarır. Alınmamış iş kısa sürede geri çekilir; alınmış iş
  // (yazıcı yanıtı bekleniyor olabilir) daha uzun beklenir ki aynı fişi sonra sunucu da basmasın.
  const start = now();
  const pickBy = start + (o.timeoutMs ?? 8000);
  const hardBy = start + (o.claimedTimeoutMs ?? 60000);
  const want = new Set(jobs.map((j) => j.id));
  while (want.size && now() < hardBy) {
    const results = read<Record<string, TillResult>>(store, RESULT_KEY, {});
    for (const id of [...want]) {
      if (results[id]) {
        out[id] = results[id];
        want.delete(id);
      }
    }
    if (!want.size) break;
    if (now() >= pickBy) {
      const waiting = read<TillJob[]>(store, QUEUE_KEY, []);
      const untouched = waiting.filter((q) => want.has(q.id));
      if (untouched.length) {
        try {
          store.setItem(QUEUE_KEY, JSON.stringify(waiting.filter((q) => !want.has(q.id))));
        } catch {
          /* depo yazılamıyorsa yapılacak bir şey yok */
        }
        for (const q of untouched) {
          out[q.id] = { ok: false, code: 'TIMEOUT', error: 'Kasa uygulaması yanıt vermedi.', at: now() };
          want.delete(q.id);
        }
        if (!want.size) break;
      }
    }
    await sleep(o.pollMs ?? 250);
  }
  for (const id of want) out[id] = { ok: false, code: 'DELIVERY_UNKNOWN', error: 'Yazıcıdan yanıt gelmedi; fiş basılmış olabilir.', at: now() };
  // Okunan sonuçları temizle (liste büyümesin).
  try {
    const rest = read<Record<string, TillResult>>(store, RESULT_KEY, {});
    for (const j of jobs) delete rest[j.id];
    const cutoff = now() - 24 * 3600 * 1000;
    for (const [id, r] of Object.entries(rest)) if (!r || r.at < cutoff) delete rest[id];
    store.setItem(RESULT_KEY, JSON.stringify(rest));
  } catch {
    /* yok say */
  }
  return out;
}
