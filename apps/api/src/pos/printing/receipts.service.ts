/**
 * POS-6: fiş belgesi üretimi (docs/pos-6.md). Etkin şablon seçilir (şubeye
 * özel > işletmenin > yerleşik varsayılan) ve veri `renderReceipt` ile
 * belgeye çevrilir.
 * SÖZLEŞME (mutfak ve kuyruk bunu kullanır):
 *  - `document(tx, scope, kind, data, opts)` → belge + şablon kimliği/sürümü.
 *  - `printSettings(tx, businessId)` → geçerli yazdırma ayarları ve kurallar.
 *  - `billData(tx, scope, ticketId, kind)` → adisyondan hesap/kapanış fişi verisi.
 */
import { Injectable } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import type { BillReceiptData, KitchenReceiptData, PrintDocument, PrintRule, ReceiptKind, ReportReceiptData } from './print-types';
import { DEFAULT_PRINT_SETTINGS, type PrintSettingsValues } from './print-settings';

export interface ReceiptScope {
  accountId: string;
  businessId: string;
  branchId: string;
}

@Injectable()
export class PosReceiptsService {
  async document(
    _tx: Tx,
    _scope: ReceiptScope,
    _kind: ReceiptKind,
    _data: KitchenReceiptData | BillReceiptData | ReportReceiptData,
    _opts: { columns: number; stationId?: string | null },
  ): Promise<{ document: PrintDocument; templateId: string | null; templateVersion: number | null }> {
    throw new Error('PosReceiptsService.document henüz uygulanmadı.');
  }

  async printSettings(_tx: Tx, _businessId: string): Promise<{ values: PrintSettingsValues; rules: PrintRule[] }> {
    return { values: { ...DEFAULT_PRINT_SETTINGS }, rules: [] };
  }

  async billData(_tx: Tx, _scope: ReceiptScope, _ticketId: string, _kind: 'BILL' | 'RECEIPT'): Promise<BillReceiptData> {
    throw new Error('PosReceiptsService.billData henüz uygulanmadı.');
  }
}
