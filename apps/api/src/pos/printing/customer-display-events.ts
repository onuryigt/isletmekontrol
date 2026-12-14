/**
 * POS-6: müşteri ekranı canlı yayını (süreç içi). Olay yalnız "ekranın
 * durumu değişti" der; ekran `GET /pos/customer-display/state` ile tazeler
 * (bağlantı kopup gelince kaçırılan olay olmaz). Anahtar: müşteri ekranı
 * terminalinin kimliği.
 */
import { Injectable } from '@nestjs/common';

export interface DisplayEvent {
  type: 'state' | 'config';
  seq: number;
  at: string;
  mode?: string;
}

type Listener = (e: DisplayEvent) => void;

@Injectable()
export class PosCustomerDisplayEvents {
  private seq = 0;
  private readonly displays = new Map<string, Set<Listener>>();

  subscribe(terminalId: string, fn: Listener): () => void {
    let set = this.displays.get(terminalId);
    if (!set) this.displays.set(terminalId, (set = new Set()));
    set.add(fn);
    return () => {
      set!.delete(fn);
      if (!set!.size) this.displays.delete(terminalId);
    };
  }

  publish(terminalIds: string[], e: Omit<DisplayEvent, 'seq' | 'at'>) {
    const event: DisplayEvent = { ...e, seq: ++this.seq, at: new Date().toISOString() };
    for (const id of terminalIds) for (const fn of this.displays.get(id) ?? []) fn(event);
  }

  listeners(terminalId: string) {
    return this.displays.get(terminalId)?.size ?? 0;
  }
}
