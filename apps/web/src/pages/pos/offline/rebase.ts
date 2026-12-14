/**
 * POS-10a: kuyruktaki bir komut sunucudan hata alınca ne olacağı
 * (docs/pos-cevrimdisi.md §3). Saf işlev: güncel adisyon + bekleyen komut +
 * hata → yeniden gönder / bekle / PIN iste / çakışma (neden ve seçenekler).
 */
import type { Ticket, TicketCommand, TicketLine } from '../../../lib/pos';
import type { TicketLock } from '../../../lib/posFloor';
import type { LineBase, OutboxEntry } from './outbox';

export type ConflictKind = 'line_changed' | 'closed' | 'locked' | 'table_occupied' | 'rejected';

export type ConflictOption =
  /** Benim değişikliğimi uygula (güncel halin üzerine). */
  | 'apply_mine'
  /** Sunucudakini koru (benim komutum düşer). */
  | 'keep_server'
  /** Kuyruktaki ürünleri yeni adisyona aktar. */
  | 'to_new_ticket'
  /** Masadaki adisyona ekle. */
  | 'add_to_table_ticket'
  /** Devral (yetkiliyse). */
  | 'takeover'
  /** Geçici ret (hesap salt okunur, şube kapalı, terminal rolü): durum düzelince yeniden dene. */
  | 'retry'
  /** Vazgeç (kayda geçer). */
  | 'discard';

export interface ConflictInfo {
  kind: ConflictKind;
  /** Kasiyere gösterilen düz Türkçe açıklama. */
  message: string;
  options: ConflictOption[];
  status: number;
  code?: string;
  /** Kilitte: kim, hangi terminal. */
  by?: { name: string | null; terminalName: string | null };
  /** Masa doluysa masadaki adisyon. */
  tableTicketId?: string;
  tableTicketNumber?: number;
  at: string;
}

export interface OpError {
  status: number;
  code?: string;
  message: string;
  details?: unknown;
}

export type RebaseDecision =
  /** Ağ hatası ya da geçici sunucu hatası: aynı clientOpId ile sonra. */
  | { action: 'retry' }
  /** Personel oturumu düştü: PIN istenir. */
  | { action: 'auth' }
  /** Güncel sürümle yeniden gönder. */
  | { action: 'resend'; ticket: Ticket | null }
  | { action: 'conflict'; conflict: ConflictInfo; ticket: Ticket | null };

/** Eklemeli komutlar: sürüm farklıysa güncel sürümle yeniden gönderilir. */
export const ADDITIVE_COMMANDS = new Set<TicketCommand['type']>(['ADD_ITEM', 'SET_CUSTOMER', 'SET_TICKET_NOTE', 'SET_INFO', 'SET_STAGE', 'DISCARD']);
/** Kalem komutları: hedef kalem duruyor ve hali değişmemişse yeniden gönderilir. */
export const LINE_COMMANDS = new Set<TicketCommand['type']>(['SET_QUANTITY', 'UPDATE_LINE', 'SET_NOTE', 'REMOVE_LINE']);
/**
 * Kesikken kuyruğa alınabilen komutlar (§8). Liste bir İZİN listesidir: burada
 * olmayan her komut (POS-4 işlemleri; POS-4b kampanya/kupon ve geri al; POS-6
 * mutfağa gönder, marş, yeniden bas, servis edildi, hesap fişi, çağrı numarası;
 * POS-10c uzaktan onay) yalnız çevrimiçi gider ve kesikken "İnternet gerekli" der.
 */
export const QUEUEABLE_COMMANDS = new Set<TicketCommand['type']>([...ADDITIVE_COMMANDS, ...LINE_COMMANDS]);

/** Bir hata nesnesini (ApiError ya da replay sonucu) sade biçime çevirir. */
export function toOpError(err: unknown): OpError {
  if (err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number') {
    const e = err as { status: number; code?: string; message?: string; details?: unknown };
    return { status: e.status, code: e.code, message: e.message ?? 'Bir sorun oluştu.', details: e.details };
  }
  if (err instanceof TypeError) return { status: 0, message: 'Sunucuya ulaşılamadı.' };
  return { status: -1, message: err instanceof Error ? err.message : 'Bir sorun oluştu.' };
}

function detailTicket(details: unknown): Ticket | null {
  const t = (details as { ticket?: Ticket } | undefined)?.ticket;
  return t && typeof t === 'object' && typeof t.id === 'string' && Array.isArray(t.lines) ? t : null;
}

/** Kalem komut anındaki haliyle aynı mı (adet, not, kayda geçme). */
export function lineUnchanged(base: LineBase | undefined, line: TicketLine | undefined): boolean {
  if (!line) return false;
  if (!base || base.fromTmp) return true;
  if (base.quantity !== undefined && line.quantity !== base.quantity) return false;
  if (base.note !== undefined && (line.note ?? null) !== (base.note ?? null)) return false;
  if (base.sent !== undefined && !!line.sent !== !!base.sent) return false;
  return true;
}

export function rebase(entry: Pick<OutboxEntry, 'kind' | 'cmd' | 'base'>, err: OpError, opts: { canTakeover: boolean; now?: () => Date }): RebaseDecision {
  const at = (opts.now?.() ?? new Date()).toISOString();
  const ticket = detailTicket(err.details);
  const base = { status: err.status, code: err.code, at };

  if (err.status <= 0 || err.status >= 500 || err.status === 408 || err.status === 429) return { action: 'retry' };
  if (err.status === 401) return { action: 'auth' };

  if (err.code === 'TICKET_LOCKED' || err.status === 423) {
    const lock = (err.details as { lock?: TicketLock } | undefined)?.lock;
    const name = lock?.name ?? null;
    const terminalName = lock?.terminalName ?? null;
    const who = `${name ?? 'Başka bir personel'}${terminalName ? ` (${terminalName} cihazında)` : ''}`;
    return {
      action: 'conflict',
      ticket,
      conflict: { ...base, kind: 'locked', message: `Adisyonu ${who} düzenliyor.`, by: { name, terminalName }, options: [...(opts.canTakeover ? (['takeover'] as const) : []), 'to_new_ticket', 'discard'] },
    };
  }
  if (err.code === 'TICKET_CLOSED') {
    return { action: 'conflict', ticket, conflict: { ...base, kind: 'closed', message: 'Adisyon başka cihazda kapandı ya da iptal edildi.', options: ['to_new_ticket', 'discard'] } };
  }
  if (err.code === 'TABLE_OCCUPIED') {
    // Sunucu masadaki açık adisyonları `tickets: [{ id, number, … }]` ile verir.
    // "Ayrı adisyon aç" seçeneği yok: masada çoklu adisyon açıkken sunucu TABLE_OCCUPIED dönmez,
    // bu hata yalnız çoklu adisyon kapalıyken gelir (ikinci adisyon zaten açılamaz).
    const d = (err.details ?? {}) as { ticketId?: string; ticket?: { id?: string; number?: number }; tickets?: { id?: string; number?: number }[]; number?: number };
    const first = Array.isArray(d.tickets) ? d.tickets[0] : undefined;
    const id = first?.id ?? d.ticket?.id ?? d.ticketId;
    const number = first?.number ?? d.ticket?.number ?? d.number;
    return {
      action: 'conflict',
      ticket: null,
      conflict: { ...base, kind: 'table_occupied', message: `Masa başka cihazda açıldı${number ? ` (#${number})` : ''}.`, tableTicketId: id, tableTicketNumber: number, options: ['add_to_table_ticket', 'discard'] },
    };
  }
  if (err.code === 'TICKET_VERSION' || (err.status === 409 && ticket && entry.kind === 'COMMAND')) {
    const cmd = entry.cmd;
    if (!cmd) return { action: 'resend', ticket };
    if (LINE_COMMANDS.has(cmd.type)) {
      const lineId = 'lineId' in cmd ? cmd.lineId : undefined;
      // Sürüm farkı var ama güncel adisyon gelmediyse bir kez güncel halle yeniden denenir (sürüm sorgulanır).
      if (!ticket) return { action: 'resend', ticket: null };
      const line = ticket.lines.find((l) => l.id === lineId);
      if (lineUnchanged(entry.base, line)) return { action: 'resend', ticket };
      const gone = !line;
      const canApply = !gone && !(cmd.type === 'REMOVE_LINE' && line?.sent);
      return {
        action: 'conflict',
        ticket,
        conflict: {
          ...base,
          kind: 'line_changed',
          message: gone ? 'Kalem başka cihazda silindi ya da taşındı.' : line?.sent && !entry.base?.sent ? 'Kalem başka cihazda kayda geçti.' : 'Kalem başka cihazda değişti.',
          options: canApply ? ['apply_mine', 'keep_server'] : ['keep_server'],
        },
      };
    }
    return { action: 'resend', ticket };
  }
  if (err.status === 404) {
    return { action: 'conflict', ticket, conflict: { ...base, kind: 'rejected', message: err.message || 'Adisyon sunucuda bulunamadı.', options: entry.kind === 'OPEN' ? ['discard'] : ['to_new_ticket', 'discard'] } };
  }
  if (err.status === 403 && err.code && TRANSIENT_403.has(err.code)) {
    return { action: 'conflict', ticket, conflict: { ...base, kind: 'rejected', message: err.message || 'Sunucu şu an bu işlemi kabul etmiyor.', options: ['retry', 'discard'] } };
  }
  return { action: 'conflict', ticket, conflict: { ...base, kind: 'rejected', message: err.message || 'Sunucu bu işlemi kabul etmedi.', options: ['discard'] } };
}

/** Durum düzelince geçen 403'ler: hesap salt okunur / askıda, şube kapalı, terminal rolü, modül kapalı. */
export const TRANSIENT_403 = new Set(['ACCOUNT_READ_ONLY', 'ACCOUNT_SUSPENDED', 'POS_BRANCH_CLOSED', 'TERMINAL_ROLE', 'MODULE_DISABLED']);

/** Seçeneğin düğme metni. */
export const OPTION_LABEL: Record<ConflictOption, string> = {
  apply_mine: 'Benim değişikliğimi uygula',
  keep_server: 'Sunucudakini koru',
  to_new_ticket: 'Kuyruktaki ürünleri yeni adisyona aktar',
  add_to_table_ticket: 'Masadaki adisyona ekle',
  takeover: 'Devral',
  retry: 'Yeniden dene',
  discard: 'Vazgeç',
};

/** Seçeneğin kısa açıklaması. */
export const OPTION_HINT: Record<ConflictOption, string> = {
  apply_mine: 'Kalemin güncel halinin üzerine sizin değişikliğiniz yazılır.',
  keep_server: 'Diğer cihazdaki hal kalır; sizin değişikliğiniz düşer ve kayda geçer.',
  to_new_ticket: 'Bu adisyona eklediğiniz ürünler yeni bir hızlı satış adisyonuna taşınır.',
  add_to_table_ticket: 'Ürünler masada açılmış olan adisyona eklenir.',
  takeover: 'Adisyonun düzenlemesini siz alırsınız; diğer cihaz salt okunur olur.',
  retry: 'Durum düzeldiyse (hesap, şube, terminal ayarı) aynı işlem yeniden gönderilir.',
  discard: 'Kuyruktaki işlem gönderilmez; kim, ne zaman vazgeçti kayda geçer.',
};
