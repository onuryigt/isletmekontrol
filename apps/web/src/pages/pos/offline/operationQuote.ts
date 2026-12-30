import { recordedCurrency } from '../../../lib/format';
import type { OutboxEntry } from './outbox';

export type OperationQuote = { expectedAmount: number; amount: number };

function amount(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 1_000_000_000;
}

/** Yalnız bu cihazda oluşturulan ve sunucunun aynı tutarla reddettiği komut.
 * Ana kasaya imzalı gönderilmiş kaydın içeriği değiştirilemez. */
export function operationQuote(entry: OutboxEntry, details: unknown): OperationQuote | undefined {
  const cmd = entry.cmd;
  if (entry.kind !== 'COMMAND' || !entry.offline || entry.origin || entry.relay || entry.relayed ||
      entry.cashDiffRequest || !recordedCurrency(entry.paymentCurrency) || !cmd ||
      !['TREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT'].includes(cmd.type) ||
      !('offlineAmount' in cmd) || ('approval' in cmd && cmd.approval != null) ||
      ('approval' in entry && entry.approval != null) || !details || typeof details !== 'object') return;
  const d = details as Record<string, unknown>;
  if (d.ticket != null) {
    const t = d.ticket as Record<string, unknown>;
    if (t.id !== entry.ticketId || t.status !== 'OPEN' || (t.currency != null && t.currency !== entry.paymentCurrency)) return;
  }
  if (!amount(d.expectedAmount) || d.expectedAmount !== cmd.offlineAmount ||
      !amount(d.amount) || d.amount === d.expectedAmount) return;
  return { expectedAmount: d.expectedAmount, amount: d.amount };
}
