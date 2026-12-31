/**
 * POS-10a: kuyruktaki bir komut sunucudan hata alınca ne olacağı
 * (docs/pos-cevrimdisi.md §3). Saf işlev: güncel adisyon + bekleyen komut +
 * hata → yeniden gönder / bekle / PIN iste / çakışma (neden ve seçenekler).
 */
import { isMoneyCommand } from './moneyOps';
import { fillWords } from '../terminalDictionary';
import type { Ticket, TicketCommand, TicketLine } from '../../../lib/pos';
import type { TicketLock } from '../../../lib/posFloor';
import type { LineBase, OutboxEntry } from './outbox';
import { fmtRecordedMoney, recordedCurrency } from '../../../lib/format';

export type ConflictKind = 'line_changed' | 'closed' | 'locked' | 'table_occupied' | 'rejected' | 'payment';

export type ConflictOption =
  /** Benim değişikliğimi uygula (güncel halin üzerine). */
  | 'apply_amount'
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
  | 'discard'
  // ---- POS-10b: kuyruktaki ödeme (asla vazgeçilmez; ya adisyona işlenir ya kasa farkına yazılır) ----
  /** Alınan nakdi güncel adisyona işle (tutar aynı; yalnız güncel kalanı onaylar). */
  | 'pay_apply'
  /** Kalanı işle, fazlasını müşteriye iade et (fark kaydı). */
  | 'pay_part_refunded'
  /** Tutarın tamamı kasa farkı: müşteriye geri verildi. */
  | 'pay_diff_refunded'
  /** Tutarın tamamı kasa farkı: kasada fazla olarak kaldı. */
  | 'pay_diff_kept'
  | 'verify_payment';

/** Eski sürümde saklanmış seçimleri de geçersiz kıl. Yalnızca mevcut kaydı oku. */
export const CASH_DECISION_NOTICE = {
  tr: 'İşlem kapalı. Kasa farkı yok. Yalnız daha önce alınmış nakdin durumunu bildirin.',
  en: 'Attempt closed. No cash difference recorded. Report only cash already collected.',
};

export function paymentReview(code?: string, detail?: string): string | undefined {
  if (code === 'POS_PAYMENT_UNVERIFIED') return 'Ödeme sonucu belirsiz. Tekrar para almayın veya iade yapmayın.';
  if (code === 'POS_PAYMENT_ABANDONED') return detail?.trim() || 'İşlem kapatılmış. Yeniden tahsil etmeyin. Kasa farkını kontrol edin.';
  if (code === 'POS_OP_APPLIED') return detail?.trim() || 'Bu ödeme adisyona işlenmiş. Tekrar ödeme almayın veya iade yapmayın.';
  if (code === 'POS_PAYMENT_HELD_RESOLVED') return 'Kasa farkı için daha önce karar verilmiş. Tekrar ödeme almayın veya iade yapmayın.';
}

/** POS-10b: ödeme çakışmasının tutarları (seçenek metinleri bunlarla yazılır). */
export interface PayConflictInfo {
  currency?: string;
  /** Cihazda alınan (adisyona sayılacak) tutar. */
  amount: number;
  /** Sunucudaki güncel kalan (bilinmiyorsa null). */
  remaining: number | null;
  /** Ödeme anında cihazın gördüğü kalan. */
  expectedRemaining: number | null;
  /** Adisyon kapandı / iptal edildi / bulunamadı. */
  closed: boolean;
  /** POS-8: kasa başlatılmamış (yeniden deneme kasa açılınca). */
  drawer?: boolean;
  expiredDrawer?: boolean;
}

export interface ConflictInfo {
  kind: ConflictKind;
  /** Kasiyere gösterilen düz Türkçe açıklama. */
  message: string;
  quote?: import('./operationQuote').OperationQuote;
  options: ConflictOption[];
  status: number;
  code?: string;
  /** Kilitte: kim, hangi terminal. */
  by?: { name: string | null; terminalName: string | null };
  /** Masa doluysa masadaki adisyon. */
  tableTicketId?: string;
  tableTicketNumber?: number;
  /** POS-10b: ödeme çakışmasında tutarlar. */
  pay?: PayConflictInfo;
  /**
   * Yerel merkez (ana kasa): kayıt başka cihazdan aktarıldı; başka adisyona
   * taşıma burada yapılamaz (imza adisyonu kapsar), asıl cihazda çözülür.
   */
  atOrigin?: true;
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
export const ADDITIVE_COMMANDS = new Set<TicketCommand['type']>(['ADD_ITEM', 'SET_CUSTOMER', 'SET_INFO', 'SET_STAGE', 'DISCARD']);
/** Kalem komutları: hedef kalem duruyor ve hali değişmemişse yeniden gönderilir. */
export const LINE_COMMANDS = new Set<TicketCommand['type']>(['SET_QUANTITY', 'UPDATE_LINE', 'SET_NOTE', 'REMOVE_LINE']);
/**
 * Kesikken kuyruğa alınabilen komutlar (§8). Liste bir İZİN listesidir: burada
 * olmayan her komut (POS-4 işlemleri; POS-4b kampanya/kupon ve geri al; POS-6
 * mutfağa gönder, marş, yeniden bas, servis edildi, hesap fişi, çağrı numarası;
 * POS-10c uzaktan onay) yalnız çevrimiçi gider ve kesikken "İnternet gerekli" der.
 */
export const QUEUEABLE_COMMANDS = new Set<TicketCommand['type']>([...ADDITIVE_COMMANDS, ...LINE_COMMANDS, 'SET_TICKET_NOTE']);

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

export function writesLineNote(cmd: OutboxEntry['cmd']): boolean {
  return cmd?.type === 'SET_NOTE' || (cmd?.type === 'UPDATE_LINE' && cmd.note !== undefined);
}

// Eski kuyruk kayıtlarında ilk not yok. Başka kasanın dolu notunu bunlarla ezmeyin.
export function ticketNoteChanged(entry: Pick<OutboxEntry, 'cmd' | 'base'>, ticket: Ticket): boolean {
  return entry.cmd?.type === 'SET_TICKET_NOTE' && (entry.base?.note ?? null) !== (ticket.ticketNote ?? null);
}

export function rebase(entry: Pick<OutboxEntry, 'kind' | 'cmd' | 'base' | 'paymentCurrency'>, err: OpError, opts: { canTakeover: boolean; now?: () => Date }): RebaseDecision {
  const d = decide(entry, err, opts);
  if (d.action !== 'conflict' || !isMoneyCommand(entry.cmd)) return d;
  // İndirim, ikram ve iptal başka adisyona taşınmaz. Yetki ya da ayar dönüşte açılmış olabilir.
  const options = d.conflict.options.filter(o => o !== 'to_new_ticket');
  if (err.status === 403 && options.includes('discard') && !options.includes('retry')) options.unshift('retry');
  return { ...d, conflict: { ...d.conflict, options } };
}

function decide(entry: Pick<OutboxEntry, 'kind' | 'cmd' | 'base' | 'paymentCurrency'>, err: OpError, opts: { canTakeover: boolean; now?: () => Date }): RebaseDecision {
  const at = (opts.now?.() ?? new Date()).toISOString();
  const ticket = detailTicket(err.details);
  const base = { status: err.status, code: err.code, at };

  if (err.status <= 0 || err.status >= 500 || err.status === 408 || err.status === 429) return { action: 'retry' };
  if (err.status === 401) return { action: 'auth' };
  if (entry.cmd?.type === 'PAY') return rebasePayment(entry.cmd, err, ticket, base, opts, entry.paymentCurrency);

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
    // Gizli hesaba ekleme yapmadan ürün ve ödemeyi masasız hızlı satışa taşı.
    // Masada çoklu adisyon kapalı olduğu için aynı masaya ikinci hesap açılmaz.
    type Target = { id?: string; number?: number; hidden?: boolean };
    const d = (err.details ?? {}) as Target & { ticketId?: string; ticket?: Target; tickets?: Target[] };
    const target = Array.isArray(d.tickets) ? d.tickets[0] : d.ticket ?? { id: d.ticketId, number: d.number };
    if (d.hidden || target?.hidden || typeof target?.id !== 'string' || !target.id) {
      return { action: 'conflict', ticket: null, conflict: { ...base, kind: 'table_occupied', message: 'Masa başka cihazda açıldı.', options: ['to_new_ticket', 'discard'] } };
    }
    const { id, number } = target;
    return {
      action: 'conflict',
      ticket: null,
      conflict: { ...base, kind: 'table_occupied', message: `Masa başka cihazda açıldı${number ? ` (#${number})` : ''}.`, tableTicketId: id, tableTicketNumber: number, options: ['add_to_table_ticket', 'discard'] },
    };
  }
  if (err.code === 'DAY_CLOSED') {
    // POS-8: gün sonu (Z) alındı; o günün adisyonuna yazılamaz.
    return { action: 'conflict', ticket, conflict: { ...base, kind: 'closed', message: 'İş günü kapandı (gün sonu alındı): kuyruktaki işlem bu adisyona yazılamaz.', options: entry.kind === 'OPEN' ? ['discard'] : ['to_new_ticket', 'discard'] } };
  }
  // Tutar reddi güncel adisyonla da gelebilir. Sürümü yenileyerek aynı işlemi göndermeyin.
  const versionConflict = err.status === 409 && ticket && entry.kind === 'COMMAND' && err.code !== 'POS_OFFLINE_AMOUNT_CHANGED';
  if (err.code === 'TICKET_VERSION' || versionConflict) {
    const cmd = entry.cmd;
    if (!cmd) return { action: 'resend', ticket };
    if (ticket && ticketNoteChanged(entry, ticket)) {
      return { action: 'conflict', ticket, conflict: {
        ...base, kind: 'rejected', message: 'Adisyon notu başka kasada değişti.', options: ['keep_server'],
      } };
    }
    if (LINE_COMMANDS.has(cmd.type)) {
      const lineId = 'lineId' in cmd ? cmd.lineId : undefined;
      // Sürüm farkı var ama güncel adisyon gelmediyse bir kez güncel halle yeniden denenir (sürüm sorgulanır).
      if (!ticket) return { action: 'resend', ticket: null };
      const line = ticket.lines.find((l) => l.id === lineId);
      if (lineUnchanged(entry.base, line)) return { action: 'resend', ticket };
      const gone = !line;
      const noteChanged = !gone && writesLineNote(cmd) && (entry.base?.note ?? null) !== (line.note ?? null);
      const canApply = !gone && !noteChanged && !(cmd.type === 'REMOVE_LINE' && line?.sent);
      return {
        action: 'conflict',
        ticket,
        conflict: {
          ...base,
          kind: 'line_changed',
          message: gone ? 'Kalem başka cihazda silindi ya da taşındı.' : noteChanged ? 'Kalem notu başka kasada değişti.' : line?.sent && !entry.base?.sent ? 'Kalem başka cihazda kayda geçti.' : 'Kalem başka cihazda değişti.',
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

export function paymentBalanceMessage({ expectedRemaining, remaining, currency }: PayConflictInfo): string {
  if (expectedRemaining == null || remaining == null || expectedRemaining === remaining) {
    return 'Ödeme işlenemedi: Alınan tutar adisyonun kalanından fazla.';
  }
  return `Ödeme işlenemedi: sunucuda kalan ${fmtRecordedMoney(remaining, currency)}, bu cihazda ${fmtRecordedMoney(expectedRemaining, currency)} görünüyordu.`;
}

/**
 * POS-10b: kuyruktaki ödeme sunucuda uygulanamadı. Ödeme kaydı asla
 * "Vazgeç" ile atılmaz: para kasaya girmiştir. Seçenekler:
 * - sürüm farkı (`TICKET_VERSION`): güncel sürümle yeniden gönderilir (tutar ve
 *   beklenen kalan aynı; sunucu kalan değiştiyse `POS_OFFLINE_PAY_STALE` verir);
 * - kalan değişti: tutar kalanı aşmıyorsa "Alınan nakdi işle" (tutar aynı, yalnız
 *   güncel kalan onaylanır); aşıyorsa "Kalanı işle, fazlasını iade et"; her
 *   durumda tutarın tamamını kasa farkı (iade / kasada fazla) olarak yazmak;
 * - adisyon kapandı, iptal, bulunamadı, ret: kasa farkı (iade / kasada fazla);
 * - kilit, bekleyen marş, geçici ret: "Yeniden dene" (ve kilitte "Devral").
 */
function rebasePayment(cmd: Extract<TicketCommand, { type: 'PAY' }>, err: OpError, ticket: Ticket | null, base: { status: number; code?: string; at: string }, opts: { canTakeover: boolean }, paymentCurrency?: string): RebaseDecision {
  if (err.code === 'TICKET_VERSION' && ticket?.status === 'OPEN') return { action: 'resend', ticket };
  if (err.code === 'TICKET_VERSION' && !ticket) return { action: 'resend', ticket: null };
  const amount = cmd.amount ?? 0;
  const d = (err.details ?? {}) as { remaining?: number; expectedRemaining?: number };
  const closed = err.code === 'TICKET_CLOSED' || err.status === 404 || (!!ticket && ticket.status !== 'OPEN');
  const remaining = typeof d.remaining === 'number' ? d.remaining : ticket && !closed ? (typeof ticket.remaining === 'number' ? ticket.remaining : Math.max(0, ticket.total - ticket.paidTotal)) : closed ? 0 : null;
  const currency = recordedCurrency(paymentCurrency) ?? recordedCurrency(ticket?.currency);
  const pay: PayConflictInfo = { ...(currency ? { currency } : {}), amount, remaining, expectedRemaining: cmd.expectedRemaining ?? (typeof d.expectedRemaining === 'number' ? d.expectedRemaining : null), closed };
  const diffs: ConflictOption[] = ['pay_diff_refunded', 'pay_diff_kept'];
  const conflict = (message: string, options: ConflictOption[]): RebaseDecision => ({ action: 'conflict', ticket, conflict: { ...base, kind: 'payment', message, options, pay } });
  const review = paymentReview(err.code, err.message);
  if (review) return conflict(review, ['verify_payment']);
  if (err.code === 'TICKET_LOCKED' || err.status === 423) {
    const lock = (err.details as { lock?: TicketLock } | undefined)?.lock;
    return conflict(`Ödeme işlenemedi: adisyonu ${lock?.name ?? 'başka bir personel'} düzenliyor.`, [...(opts.canTakeover ? (['takeover'] as const) : []), 'retry', ...diffs]);
  }
  // POS-8: nakit açık kasa ister; kasa başlatılınca aynı ödeme yeniden gönderilir. Gün kapandıysa yalnız kasa farkı.
  if (err.code === 'DRAWER_REQUIRED') {
    pay.drawer = true;
    if ((err.details as { reason?: string } | undefined)?.reason === 'EXPIRED') {
      pay.expiredDrawer = true;
      return conflict('Kasanın süresi doldu. Gün sonunu tamamlayıp yeni kasa açın. Müşteriden tekrar para almayın.', ['retry', ...diffs]);
    }
  }
  if (err.code === 'DRAWER_REQUIRED') return conflict('Ödeme işlenemedi: şubede kasa başlatılmamış. Kasayı başlatın (⋮ › Kasa ve vardiya), sonra "Yeniden dene"ye dokunun.', ['retry', ...diffs]);
  if (err.code === 'DAY_CLOSED') return conflict('Ödeme işlenemedi: bu iş günü kapandı (gün sonu alındı). Alınan nakit kasa farkı olarak yazılır.', diffs);
  if (err.code === 'POS_PENDING_COURSES') return conflict('Ödeme işlenemedi: adisyonda bekleyen marş var. Marşı gönderin ya da atlayın, sonra yeniden deneyin.', ['retry', ...diffs]);
  if (err.status === 403 && err.code && TRANSIENT_403.has(err.code)) return conflict(err.message || 'Sunucu şu an ödemeyi kabul etmiyor.', ['retry', ...diffs]);
  if (closed) return conflict(err.code === 'TICKET_CLOSED' || ticket ? 'Ödeme işlenemedi: adisyon bu arada başka cihazda kapandı ya da iptal edildi.' : 'Ödeme işlenemedi: adisyon sunucuda bulunamadı.', diffs);
  if (err.code === 'POS_OFFLINE_PAY_STALE' || err.code === 'PAYMENT_EXCEEDS_REMAINING') {
    if (remaining === 0) return conflict('Ödeme işlenemedi: adisyonun kalanı bu arada başka cihazda ödendi.', diffs);
    const choice = remaining !== null && amount <= remaining ? 'pay_apply' : 'pay_part_refunded';
    return conflict(paymentBalanceMessage(pay), [choice, ...diffs]);
  }
  return conflict(`Ödeme işlenemedi: ${err.message || 'sunucu kabul etmedi.'}`, diffs);
}

/** Durum düzelince geçen 403'ler: hesap salt okunur / askıda, şube kapalı, terminal rolü, modül kapalı. */
export const TRANSIENT_403 = new Set(['ACCOUNT_READ_ONLY', 'ACCOUNT_SUSPENDED', 'POS_BRANCH_CLOSED', 'TERMINAL_ROLE', 'MODULE_DISABLED']);

/** Seçeneğin düğme metni. */
export const OPTION_LABEL: Record<ConflictOption, string> = {
  apply_amount: 'Güncel tutarla uygula',
  apply_mine: 'Benim değişikliğimi uygula',
  keep_server: 'Sunucudakini koru',
  to_new_ticket: 'Kuyruktaki ürünleri yeni adisyona aktar',
  add_to_table_ticket: 'Masadaki adisyona ekle',
  takeover: 'Devral',
  retry: 'Yeniden dene',
  discard: 'Vazgeç',
  pay_apply: 'Alınan nakdi bu adisyona işle',
  pay_part_refunded: 'Kalanı işle, fazlasını müşteriye iade et',
  pay_diff_refunded: 'Para müşteriye geri verildi (kasa farkı)',
  pay_diff_kept: 'Para kasada kaldı (kasa farkı)',
  verify_payment: 'Ödeme sonucunu kontrol et',
};

/** Seçeneğin kısa açıklaması. */
export const OPTION_HINT: Record<ConflictOption, string> = {
  apply_amount: 'İşlem aynı kayıtla yeniden gönderilir.',
  apply_mine: 'Kalemin güncel halinin üzerine sizin değişikliğiniz yazılır.',
  keep_server: 'Diğer cihazdaki hal kalır; sizin değişikliğiniz düşer ve kayda geçer.',
  to_new_ticket: 'Bu adisyona eklediğiniz ürünler yeni bir hızlı satış adisyonuna taşınır.',
  add_to_table_ticket: 'Ürünler masada açılmış olan adisyona eklenir.',
  takeover: 'Adisyonun düzenlemesini siz alırsınız; diğer cihaz salt okunur olur.',
  retry: 'Durum düzeldiyse (hesap, şube, terminal ayarı) aynı işlem yeniden gönderilir.',
  discard: 'Kuyruktaki işlem gönderilmez; kim, ne zaman vazgeçti kayda geçer.',
  pay_apply: 'Cihazda alınan tutar olduğu gibi adisyona işlenir; başka tutar alınmaz. Kalan varsa adisyon açık kalır.',
  pay_part_refunded: 'Adisyonun güncel kalanı kadarı işlenir; fazlası müşteriye geri verilir ve kasa farkı olarak kaydedilir.',
  pay_diff_refunded: 'Ödeme adisyona işlenmez; tutar müşteriye geri verildi diye kasa farkı kaydı yazılır.',
  pay_diff_kept: 'Ödeme adisyona işlenmez; tutar kasada fazla olarak kaydedilir (gün sonunda görünür).',
  verify_payment: 'Sadece kayıt sorgulanır. Yeni tahsilat veya iade yapılmaz.',
};

export const OPTION_ENGLISH: Record<ConflictOption, [label: string, hint: string]> = {
  apply_amount: ['Apply updated amount', 'The operation is sent again with the same record.'],
  apply_mine: ['Apply my change', 'Your change is written over the current item.'],
  keep_server: ['Keep the server version', 'The version on the other device stays; your change is dropped and logged.'],
  to_new_ticket: ['Move queued items to a new ticket', 'Items you added to this ticket move to a new quick sale ticket.'],
  add_to_table_ticket: ['Add to the table’s ticket', 'Items are added to the ticket already open at the table.'],
  takeover: ['Take over', 'You take over editing; the other device becomes read-only.'],
  retry: ['Try again', 'If the problem is solved (account, branch, terminal setting), the same operation is sent again.'],
  discard: ['Discard', 'The queued operation is not sent; who discarded it and when is logged.'],
  pay_apply: ['Apply the cash received to this ticket', 'The amount received is applied to the ticket as it is; nothing else is collected. If a balance remains, the ticket stays open.'],
  pay_part_refunded: ['Apply the balance and refund the excess', 'Only the current balance is applied; the excess is returned to the customer and recorded as a cash difference.'],
  pay_diff_refunded: ['Money returned to the customer (cash difference)', 'The payment is not applied to the ticket; a cash difference is recorded as returned to the customer.'],
  pay_diff_kept: ['Money stayed in the till (cash difference)', 'The payment is not applied to the ticket; the amount is recorded as excess in the till (shown at day end).'],
  verify_payment: ['Check payment result', 'Only the record is checked. Nothing is collected or refunded.'],
};

type Tr = (tr: string, en: string, vars?: Record<string, string | number>) => string;
const turkish: Tr = (text, _en, vars) => fillWords(text, Object.fromEntries(Object.entries(vars ?? {}).map(([k, v]) => [k, String(v)])));

export const optionText = (o: ConflictOption, tr: Tr = turkish) => ({ label: tr(OPTION_LABEL[o], OPTION_ENGLISH[o][0]), hint: tr(OPTION_HINT[o], OPTION_ENGLISH[o][1]) });

/** POS-10b: ödeme çakışmasında seçeneğin tutarlı metni ("Alınan 120,00 ₺'yi işle; kalan 30,00 ₺ kalır"). */
export function payOptionText(o: ConflictOption, p: PayConflictInfo, money: (k: number) => string, tr: Tr = turkish): { label: string; hint: string } {
  const rem = p.remaining ?? 0;
  switch (o) {
    case 'pay_apply':
      return { label: tr('Alınan {tutar} nakdi bu adisyona işle', 'Apply the {tutar} cash received to this ticket', { tutar: money(p.amount) }), hint: p.amount === rem ? tr('Adisyon kapanır. Başka tutar alınmaz.', 'The ticket is closed. Nothing else is collected.') : tr('Adisyon açık kalır: kalan {kalan}. Başka tutar alınmaz.', 'The ticket stays open: {kalan} due. Nothing else is collected.', { kalan: money(rem - p.amount) }) };
    case 'pay_part_refunded':
      return { label: tr('Kalanı ({kalan}) işle, fazlasını ({fazla}) müşteriye iade et', 'Apply the balance ({kalan}) and refund the excess ({fazla})', { kalan: money(rem), fazla: money(p.amount - rem) }), hint: tr('Fazla tutar kasa farkı olarak kaydedilir. Onay gelmeden para vermeyin.', 'The excess is recorded as a cash difference. Do not hand over money before it is confirmed.') };
    case 'pay_diff_refunded':
      return { label: tr('{tutar} müşteriye geri verildi', '{tutar} was returned to the customer', { tutar: money(p.amount) }), hint: tr('Ödeme adisyona işlenmez; kasa farkı (iade) kaydı yazılır.', 'The payment is not applied to the ticket; a cash difference (refund) is recorded.') };
    case 'pay_diff_kept':
      return { label: tr('{tutar} kasada fazla olarak kalsın', 'Keep {tutar} in the till as excess', { tutar: money(p.amount) }), hint: tr('Ödeme adisyona işlenmez; kasa farkı (kasada fazla) kaydı yazılır, gün sonunda görünür.', 'The payment is not applied to the ticket; a cash difference (excess) is recorded and shown at day end.') };
    case 'retry':
      if (p.expiredDrawer) return { label: tr('Yeni kasayı açtım, yeniden dene', 'I opened a new till, try again'), hint: tr('Önce gün sonunu tamamlayıp yeni kasayı açın. Müşteriden tekrar para almayın.', 'Complete the day end and open the new till first. Do not collect from the customer again.') };
      if (p.drawer) return { label: tr('Kasayı başlattım, yeniden dene', 'I opened the till, try again'), hint: tr('Satış ekranında ⋮ › Kasa ve vardiya ile kasayı başlatın; ödeme aynı anahtarla yeniden gönderilir (çift tahsilat olmaz).', 'Open the till on the sale screen with ⋮ › Till and shift; the same payment is sent again (no double charge).') };
      return optionText(o, tr);
    default:
      return optionText(o, tr);
  }
}
