/**
 * Ekrandaki satışın kuyruğu dışında bir adisyona (son satışlardaki kapanmış
 * adisyon: iade, yeniden açma) tek komut. Ağ hatasında AYNI clientOpId ile
 * yeniden denenir; sunucu tekrarı tek uygular.
 */
import type { Ticket, TicketCommand } from '../../../lib/pos';
import { DEFAULT_RETRY_DELAYS } from '../commandQueue';
import { isRetryable, newOpId, type PosApi } from '../posApi';

export async function sendDirect(api: PosApi, ticket: Pick<Ticket, 'id' | 'version'>, cmd: TicketCommand, opts: { clientOpId?: string; retryDelays?: number[]; sleep?(ms: number): Promise<void> } = {}): Promise<Ticket> {
  const clientOpId = opts.clientOpId ?? newOpId();
  const delays = opts.retryDelays ?? DEFAULT_RETRY_DELAYS;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await api.command(ticket.id, { ...cmd, clientOpId, version: ticket.version });
      return res.ticket;
    } catch (err) {
      if (attempt < delays.length && isRetryable(err)) {
        await sleep(delays[attempt]);
        continue;
      }
      throw err;
    }
  }
}

/** Uç yanıtı `{ticket}` ya da doğrudan adisyon olabilir. */
export function ticketOf(res: unknown): Ticket | null {
  if (!res || typeof res !== 'object') return null;
  const r = res as { ticket?: Ticket; id?: string; lines?: unknown };
  if (r.ticket && typeof r.ticket === 'object' && typeof r.ticket.id === 'string') return r.ticket;
  if (typeof r.id === 'string' && Array.isArray(r.lines)) return res as Ticket;
  return null;
}

/** Liste yanıtı dizi ya da `{key: [...]}` olabilir. */
export function listOf<T>(res: unknown, ...keys: string[]): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === 'object') {
    for (const k of keys) {
      const v = (res as Record<string, unknown>)[k];
      if (Array.isArray(v)) return v as T[];
    }
  }
  return [];
}
