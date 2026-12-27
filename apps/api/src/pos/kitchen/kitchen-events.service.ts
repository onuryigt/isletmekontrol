/**
 * POS-6: mutfak canlı yayını (şube başına, süreç içi). KDS, numaratör ve
 * terminal olay akışları buradan beslenir; olaylar işlem kaydedildikten
 * sonra (`onCommit`) yayınlanır.
 *
 * Olay türleri:
 *  - `kitchen`: mutfak siparişi/kalemi değişti (KDS ve numaratör tazeler);
 *  - `waiter_call`: garson çağrısı açıldı/yanıtlandı/kapandı;
 *  - `course_ready`: bir marşın bütün kalemleri hazır (yalnız garson terminalleri);
 *  - `print_failed`: yazdırma işi kalıcı hataya düştü (yazdırma kuyruğu yayınlar).
 *
 * Olay yalnız neyin değiştiğini söyler (ve kısa özet); istemci veriyi yeniden
 * okur. Kopukluktan sonra KDS `GET /pos/kds/state?since=` ile eşitlenir.
 */
import { Injectable } from '@nestjs/common';

export type KitchenEventType = 'kitchen' | 'waiter_call' | 'course_ready' | 'print_failed' | 'barcode';

export interface KitchenEvent {
  type: KitchenEventType;
  seq: number;
  at: string;
  ticketId?: string | null;
  orderIds?: string[];
  stationIds?: (string | null)[];
  /** Neden: SEND, FIRE, VOID, CHANGE, STATUS, MOVE, MERGE, CALL_NUMBER … */
  reason?: string;
  /** Ek veri (çağrı, marş, iş özeti). */
  data?: Record<string, unknown>;
  /** `waiter_call`: olayın gideceği terminaller; istemciye yazılmaz. */
  terminalIds?: string[];
}

type Listener = (e: KitchenEvent) => void;

let current: PosKitchenEventsService | null = null;

/** Nest dışından (yazdırma kuyruğu, köprü) yayın: `print_failed` gibi. */
export function publishKitchenEvent(branchId: string, e: Omit<KitchenEvent, 'seq' | 'at'>) {
  return current?.publish(branchId, e) ?? null;
}

@Injectable()
export class PosKitchenEventsService {
  private seq = 0;
  private readonly branches = new Map<string, Set<Listener>>();

  constructor() {
    current = this;
  }

  subscribe(branchId: string, fn: Listener): () => void {
    let set = this.branches.get(branchId);
    if (!set) this.branches.set(branchId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (!set!.size) this.branches.delete(branchId);
    };
  }

  listeners(branchId?: string): number {
    if (branchId) return this.branches.get(branchId)?.size ?? 0;
    let n = 0;
    for (const s of this.branches.values()) n += s.size;
    return n;
  }

  publish(branchId: string, e: Omit<KitchenEvent, 'seq' | 'at'>): KitchenEvent {
    const event: KitchenEvent = { ...e, seq: ++this.seq, at: new Date().toISOString() };
    for (const fn of this.branches.get(branchId) ?? []) {
      try {
        fn(event);
      } catch {
        /* kopmuş bağlantı: kendi kapanışında temizlenir */
      }
    }
    return event;
  }
}
