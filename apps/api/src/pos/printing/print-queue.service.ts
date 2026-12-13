/**
 * POS-6: kalıcı ve onaylı yazdırma kuyruğu (docs/pos-6.md §3).
 * SÖZLEŞME (öteki modüller yalnız bunu kullanır):
 *  - `enqueue(tx, input)`: işlemin içinde iş açar; `dedupeKey` varsa idempotent
 *    (aynı anahtarla var olan işi döner). Dispatch işlem kaydedilince (`onCommit`).
 *  - `ticketStatus(tx, ticketId)`: adisyonun iş özetleri (rozet için).
 */
import { Injectable } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import type { EnqueueInput } from './print-types';

export interface TicketPrintSummary {
  pending: number;
  printed: number;
  failed: number;
  /** Son başarısız işlerin kısa özeti (rozet ipucu). */
  failures: { id: string; printerName: string; kind: string; errorCode: string | null; error: string | null }[];
  /** Köprüsü bağlı olmadığı için bekleyen iş var: "mutfağa gitmedi". */
  noBridge: boolean;
}

@Injectable()
export class PosPrintQueueService {
  async enqueue(_tx: Tx, _input: EnqueueInput): Promise<{ id: string; status: string; duplicate: boolean }> {
    throw new Error('PosPrintQueueService.enqueue henüz uygulanmadı.');
  }

  async ticketStatus(_tx: Tx, _ticketId: string): Promise<TicketPrintSummary> {
    return { pending: 0, printed: 0, failed: 0, failures: [], noBridge: false };
  }
}
