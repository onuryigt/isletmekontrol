/**
 * POS-3: şube başına canlı olay yayını (SSE kaynağı).
 *
 * Olaylar işlem (transaction) tamamlandıktan sonra yayınlanır; terminal
 * olayı alınca ilgili özeti (masa planı, adisyon, ayar, paket) yeniden
 * okur. Olay yalnız "neyin değiştiğini" söyler, veriyi taşımaz: bağlantı
 * kopup yeniden kurulduğunda kaçırılan olay olmaz, terminal tam özeti tazeler.
 *
 * Süreç içi yayın tek API sürecine yeter (docker-compose tek süreç). Birden
 * çok süreçte PostgreSQL LISTEN/NOTIFY köprüsü bu sınıfın `publish`'ine
 * bağlanır (docs/pos-3.md "bilinen eksikler").
 */
import { Injectable } from '@nestjs/common';

export type PosEventType =
  /** Talep veya karar değişti. */
  | 'approval'
  /** Adisyon değişti (komut, açılış, kilit). */
  | 'ticket'
  /** Masa planı değişti (yerleşim, masa temizlendi). */
  | 'floor'
  /** Satış paketi değişti (tükendi). */
  | 'menu'
  /** Terminal ayarları değişti (işletme/profil/terminal). */
  | 'settings'
  /** Kilit devralındı: eski sahibin terminaline. */
  | 'takeover';

export interface PosEvent {
  type: PosEventType;
  /** Olayın sırası (süreç içinde artan). */
  seq: number;
  at: string;
  requestId?: string;
  state?: string;
  ticketId?: string;
  tableId?: string | null;
  version?: number;
  /** takeover: kilidi kaybeden terminal ve devralan. */
  terminalId?: string;
  byName?: string;
  byTerminalName?: string;
  /** takeover: kira aynı kişinin başka terminaline geçti. */
  sameStaff?: boolean;
}

type Listener = (e: PosEvent) => void;

@Injectable()
export class PosEventsService {
  private seq = 0;
  /** Şube → dinleyiciler. İşletme düzeyi olaylar (ayar, paket) şubelere dağıtılır. */
  private readonly branches = new Map<string, Set<Listener>>();

  subscribe(branchId: string, fn: Listener): () => void {
    let set = this.branches.get(branchId);
    if (!set) this.branches.set(branchId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (!set!.size) this.branches.delete(branchId);
    };
  }

  /** Açık bağlantı sayısı (sağlık ve test için). */
  listeners(branchId?: string): number {
    if (branchId) return this.branches.get(branchId)?.size ?? 0;
    let n = 0;
    for (const s of this.branches.values()) n += s.size;
    return n;
  }

  publish(branchIds: string | string[], e: Omit<PosEvent, 'seq' | 'at'>) {
    const event: PosEvent = { ...e, seq: ++this.seq, at: new Date().toISOString() };
    for (const id of Array.isArray(branchIds) ? branchIds : [branchIds]) {
      for (const fn of this.branches.get(id) ?? []) {
        try {
          fn(event);
        } catch {
          /* kopmuş bağlantı: kendi kapanışında temizlenir */
        }
      }
    }
    return event;
  }
}
