import type { Ticket } from '../../../lib/pos';
import type { PosDb } from './idb';
import type { OutboxEntry } from './outbox';

// Müşteri bilgisi, kalem ayrıntısı veya oturum anahtarı saklanmaz.
export type KitchenIntent = { id: string; version: number; member: string; op: string };

export class KitchenResume {
  constructor(private db: PosDb, private key: string) {}

  async record(entry: OutboxEntry, ticket: Ticket, op: string) {
    const stored = await this.db.updateMeta<KitchenIntent[]>(this.key, (rows = []) => {
      const old = rows.find(row => row.id === ticket.id);
      // Düzeltme yeni gönderim başlatamaz veya araya giren başka bir sürümü onaylayamaz.
      if (entry.cmd?.type !== 'ADD_ITEM' &&
          (!old || old.member !== entry.membershipId || old.version + 1 !== ticket.version)) return rows;
      if (old && old.version >= ticket.version) return rows;
      const rest = rows.filter(row => row.id !== ticket.id);
      rest.push({ id: ticket.id, member: entry.membershipId, version: ticket.version, op });
      return rest;
    });
    return stored.find(row => row.id === ticket.id && row.version === ticket.version && row.member === entry.membershipId);
  }

  async clearThrough(ticket: Ticket) {
    await this.db.updateMeta<KitchenIntent[]>(this.key, (rows = []) =>
      rows.filter(row => row.id !== ticket.id || row.version > ticket.version));
  }

  async list(member?: string) {
    const rows = await this.db.get<KitchenIntent[]>('meta', this.key);
    return (rows ?? []).filter(row => member === undefined || row.member === member);
  }

  async remove(row: KitchenIntent) {
    await this.db.updateMeta<KitchenIntent[]>(this.key, (rows = []) => rows.filter(x => x.op !== row.op));
  }
}
