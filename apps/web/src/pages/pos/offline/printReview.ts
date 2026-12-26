import { ApiError } from '../../../api/client';
import type { PosDb } from './idb';

// Gerçek ödeme kuyruğundan ayrı tutulur. Bu kayıt hiçbir zaman PAY'e dönüşmez.
export interface PrintReview {
  opId: string;
  ticketId: string;
  terminalId: string;
  membershipId: string;
  staffName?: string;
  ticket: string;
  amount: number;
  card: boolean;
  at: string;
}

const key = (terminalId: string) => 'paymentPrintReview:' + terminalId;
const blocked = () => new ApiError(409, 'Fiş basımı sırasında yarım kalan bir ödeme var. Yeniden para almadan önce kasayı ve ödeme geçmişini kontrol edin.', 'POS_PAY_REVIEW');

export class PrintReviews {
  private readonly active = new Map<string, PrintReview>();
  private readonly listeners = new Set<() => void>();
  constructor(private db: PosDb, private alias: (id: string) => string) {}

  onChange(fn: () => void) {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }

  async list(terminalId: string) {
    const items = await this.db.get<PrintReview[]>('meta', key(terminalId));
    return items ?? [];
  }

  async interrupted(terminalId: string) {
    return (await this.list(terminalId)).filter(item => !this.active.has(item.opId));
  }

  inProgress(terminalId: string, ticketId: string) {
    for (const item of this.active.values()) {
      if (item.terminalId === terminalId && this.alias(item.ticketId) === this.alias(ticketId)) return true;
    }
    return false;
  }

  async pendingAmount(terminalId: string, ticketId: string) {
    const rows = await this.list(terminalId);
    return rows.find(row => this.alias(row.ticketId) === this.alias(ticketId))?.amount;
  }

  async verify(terminalId: string, ticketId: string) {
    const items = await this.list(terminalId).catch(() => { throw blocked(); });
    if (this.inProgress(terminalId, ticketId) || items.some(item => this.alias(item.ticketId) === this.alias(ticketId))) throw blocked();
  }

  async begin(item: PrintReview) {
    const unavailable = () => new ApiError(409, 'Ödeme güvenli biçimde saklanamadı. Fiş gönderilmedi. Para almayın.', 'POS_PAY_REVIEW');
    if (this.active.has(item.opId) || this.inProgress(item.terminalId, item.ticketId)) throw blocked();
    // Ödeme baskısı beklerken bağlantı dönebilir. İlk disk yazısından
    // önce de aynı adisyon için otomatik mutfak gönderimine izin verme.
    this.active.set(item.opId, item);
    try {
      await this.db.ready;
      if (!item.terminalId || !this.db.persistent) throw unavailable();
      await this.db.updateMeta<PrintReview[]>(key(item.terminalId), (rows = []) => {
        if (rows.some(row => this.alias(row.ticketId) === this.alias(item.ticketId))) throw blocked();
        return [...rows, item];
      });
    } catch (err) {
      this.active.delete(item.opId);
      throw err instanceof ApiError ? err : unavailable();
    }
  }

  async remove(terminalId: string, opId: string) {
    await this.db.updateMeta<PrintReview[]>(key(terminalId), (rows = []) => rows.filter(row => row.opId !== opId));
  }

  finish(opId: string) {
    if (this.active.delete(opId)) for (const listener of this.listeners) listener();
  }
}
