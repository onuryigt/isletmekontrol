/**
 * POS-6: yazdırma işinin durum makinesi (docs/pos-6.md §3.1). Saf: veritabanı
 * ve saat yok; her geçiş yeni durum ve geçmiş satırı üretir. Kuyruk servisi
 * (print-queue.service.ts) durumu okur, olayı uygular ve sonucu yazar.
 *
 *   PENDING ──DISPATCH──▶ DISPATCHED ──ACK RECEIVED──▶ (receivedAt) ──ACK PRINTED──▶ PRINTED (son)
 *      ▲                     ├── ACK FAILED(kod) ─────────────────────────────────▶ FAILED
 *      │                     ├── alındı onayı 5 sn'de gelmezse ───────────────────▶ FAILED (DELIVERY_UNKNOWN)
 *      │                     └── basıldı onayı 60 sn'de gelmezse ─────────────────▶ FAILED (DELIVERY_UNKNOWN)
 *      └── REQUEUE (zamanı gelince; 5 sn, 15 sn, 45 sn, 2 dk, 5 dk) ◀── FAILED (deneme hakkı var)
 *   FAILED: art arda `failoverAfter` hata + yedek yazıcı → yedeğe aktarılır (PENDING, failStreak 0)
 *   FAILED: deneme hakkı bitti → kalıcı hata (nextAttemptAt boş); elle RETRY / REROUTE
 *   herhangi (PRINTED hariç) ──CANCEL──▶ CANCELLED
 *
 * Köprü yoksa (NO_BRIDGE) iş PENDING kalır; deneme sayılmaz.
 * Geç gelen onaylar: PRINTED ve CANCELLED son durumdur, sonraki onaylar etkisizdir;
 * eski denemenin (attempt < attempts) onayı yok sayılır. Bu denemenin geç gelen
 * PRINTED onayı (zaman aşımıyla FAILED olmuş ya da yedeğe aktarılmış iş) işi
 * PRINTED yapar: fiş fiziksel olarak basılmıştır, bir daha basılmamalı.
 */
import type { PrintErrorCode, PrintJobStatus } from './print-types';

/** Yeniden deneme beklemeleri (ms): 5 sn, 15 sn, 45 sn, 2 dk, 5 dk (sonrası 5 dk). */
export const PRINT_BACKOFF_MS = [5_000, 15_000, 45_000, 120_000, 300_000] as const;
/** Köprü işi bu sürede almazsa (RECEIVED) deneme zaman aşımı. */
export const RECEIVE_TIMEOUT_MS = 5_000;
/** Köprü işi aldıktan sonra bu sürede basıldı/hata demezse zaman aşımı. */
export const PRINT_TIMEOUT_MS = 60_000;

/**
 * Bir iş en çok bu kadar bekler; sonra kendiliğinden basılmaz (EXPIRED), elle
 * yeniden bastırılabilir. Mutfağa giden fişler kısa bekler: kasa ya da yazıcı
 * saatler sonra açıldığında eski siparişler mutfağa dökülmemeli.
 */
export const PRINT_MAX_WAIT_MS = { kitchen: 30 * 60_000, other: 2 * 60 * 60_000 } as const;
export function maxWaitMs(kind: string): number {
  return kind === 'KITCHEN' || kind === 'VOID' || kind === 'MOVE' || kind === 'MESSAGE' ? PRINT_MAX_WAIT_MS.kitchen : PRINT_MAX_WAIT_MS.other;
}
/** Bekleme, işin oluşturulmasından ya da son elle yeniden deneme/aktarmadan sayılır. */
export function waitingSince(createdAt: Date, history: PrintHistoryEntry[]): Date {
  let since = createdAt.getTime();
  for (const h of history) if (h.status === 'RETRY' || h.status === 'REROUTE') since = Math.max(since, Date.parse(h.at) || 0);
  return new Date(since);
}

export interface PrintHistoryEntry {
  at: string;
  attempt: number;
  /** Geçişten sonraki durum ya da olay: DISPATCHED, RECEIVED, PRINTED, FAILED, PENDING, FAILOVER, REROUTE, RETRY, CANCELLED, NO_BRIDGE. */
  status: string;
  code?: string | null;
  printerId: string;
  bridgeTerminalId?: string | null;
  note?: string | null;
}

export interface JobState {
  status: PrintJobStatus;
  printerId: string;
  originalPrinterId: string | null;
  attempts: number;
  maxAttempts: number;
  failStreak: number;
  nextAttemptAt: Date | null;
  dispatchedAt: Date | null;
  receivedAt: Date | null;
  printedAt: Date | null;
  failedAt: Date | null;
  bridgeTerminalId: string | null;
  errorCode: string | null;
  error: string | null;
  history: PrintHistoryEntry[];
}

export interface FailContext {
  /** Art arda bu kadar hatadan sonra yedeğe aktar (varsayılan 2). */
  failoverAfter: number;
  /** Kullanılabilir yedek yazıcı (arşivlenmemiş, KDS değil); yoksa null. */
  backupPrinterId: string | null;
}

export type QueueEvent =
  | { type: 'DISPATCH'; at: Date; bridgeTerminalId?: string | null }
  | { type: 'NO_BRIDGE'; at: Date; message?: string }
  | {
      type: 'ACK';
      at: Date;
      attempt: number;
      status: 'RECEIVED' | 'PRINTED' | 'FAILED';
      code?: string | null;
      message?: string | null;
      fail?: FailContext;
    }
  | {
      type: 'TIMEOUT_CHECK';
      at: Date;
      fail?: FailContext;
      receiveTimeoutMs?: number;
      printTimeoutMs?: number;
    }
  /** Doğrudan hata (sürücü/yapılandırma): deneme sayılmış bir gönderimden sonra. */
  | {
      type: 'FAIL';
      at: Date;
      code: string;
      message?: string | null;
      fail?: FailContext;
    }
  /** Bekleyen yeniden denemenin zamanı geldi: FAILED → PENDING. */
  | { type: 'REQUEUE'; at: Date }
  /** Elle "yeniden dene": yeni deneme hakkıyla PENDING. */
  | { type: 'RETRY'; at: Date; extraAttempts: number }
  /** Elle "başka yazıcıya gönder". */
  | { type: 'REROUTE'; at: Date; printerId: string; extraAttempts: number }
  /** Basılamaz (yazıcı silinmiş/arşivde, yedek yok): deneme hakkı beklemeden kalıcı hata. */
  | { type: 'ABORT'; at: Date; code: string; message?: string | null }
  | { type: 'CANCEL'; at: Date };

export interface Transition {
  state: JobState;
  /** Durum değişti mi (yazılmalı mı). */
  changed: boolean;
  /** Onay yok sayıldı (geç/eski/son durum). */
  ignored?: 'TERMINAL' | 'STALE' | 'WRONG_STATE';
  /** Yedek yazıcıya aktarıldı. */
  failedOver?: boolean;
}

export const isTerminal = (s: Pick<JobState, 'status' | 'nextAttemptAt'>) => s.status === 'PRINTED' || s.status === 'CANCELLED' || (s.status === 'FAILED' && s.nextAttemptAt === null);

// Bölünmüş mutfak fişlerinde anahtarın sonunda ayrıca parça numarası bulunur.
export function isReprint(kind: string, key: string | null) {
  return !!key && (kind === 'BILL' || kind === 'KITCHEN') && (key.startsWith('req:') || /:RESEND(?::\d+)?$/.test(key));
}

export function backoffMs(attempts: number): number {
  const i = Math.min(Math.max(attempts - 1, 0), PRINT_BACKOFF_MS.length - 1);
  return PRINT_BACKOFF_MS[i];
}

const ERROR_TEXT: Record<PrintErrorCode, string> = {
  DELIVERY_UNKNOWN: 'Teslim belirsiz. Çıktıyı kontrol edin. Otomatik tekrar durduruldu.',
  PAPER_OUT: 'Yazıcıda kağıt bitti.',
  OFFLINE: 'Yazıcıya ulaşılamıyor.',
  TIMEOUT: 'Yazıcı zamanında yanıt vermedi.',
  COVER_OPEN: 'Yazıcının kapağı açık.',
  NO_BRIDGE: 'Yazdırma köprüsü bağlı değil.',
  NO_PRINTER: 'Yazıcı bulunamadı.',
  UNSUPPORTED: 'Bu yazıcı bu işi desteklemiyor.',
  DRIVER_ERROR: 'Yazıcı sürücüsü hata verdi.',
  EXPIRED: 'Fiş çok bekledi; kendiliğinden basılmadı. Gerekirse yeniden bastırın.',
};

/** Hata kodunun Türkçe açıklaması (bilinmeyen kod DRIVER_ERROR sayılır). */
export function errorText(code: string | null | undefined): string {
  return ERROR_TEXT[(code ?? 'DRIVER_ERROR') as PrintErrorCode] ?? ERROR_TEXT.DRIVER_ERROR;
}

export function normalizeErrorCode(code: string | null | undefined): PrintErrorCode {
  return code && code in ERROR_TEXT ? (code as PrintErrorCode) : 'DRIVER_ERROR';
}

function entry(s: JobState, at: Date, status: string, extra: Partial<PrintHistoryEntry> = {}): PrintHistoryEntry {
  return {
    at: at.toISOString(),
    attempt: s.attempts,
    status,
    printerId: s.printerId,
    ...extra,
  };
}

/** Geçmiş en çok bu kadar satır tutar (en yeniler). */
const HISTORY_MAX = 50;
const push = (s: JobState, e: PrintHistoryEntry): PrintHistoryEntry[] => [...s.history, e].slice(-HISTORY_MAX);

/** Deneme başarısız: yedeğe aktar, beklemeyle yeniden dene ya da kalıcı hata. */
function failState(s: JobState, at: Date, rawCode: string | null | undefined, message: string | null | undefined, ctx: FailContext = { failoverAfter: 2, backupPrinterId: null }): Transition {
  const code = normalizeErrorCode(rawCode);
  const error = (message ?? '').trim().slice(0, 500) || errorText(code);
  const streak = s.failStreak + 1;
  const base: JobState = {
    ...s,
    failStreak: streak,
    failedAt: at,
    errorCode: code,
    error,
  };
  base.history = push(
    s,
    entry(s, at, 'FAILED', {
      code,
      bridgeTerminalId: s.bridgeTerminalId,
      note: error,
    }),
  );
  // Yanıt kaybolsa bile iş köprüde diske yazılmış olabilir.
  const canRetry = code !== 'DELIVERY_UNKNOWN' && s.attempts < s.maxAttempts;
  if (canRetry && ctx.backupPrinterId && ctx.backupPrinterId !== s.printerId && streak >= Math.max(1, ctx.failoverAfter)) {
    const next: JobState = {
      ...base,
      status: 'PENDING',
      originalPrinterId: s.originalPrinterId ?? s.printerId,
      printerId: ctx.backupPrinterId,
      failStreak: 0,
      nextAttemptAt: at,
      bridgeTerminalId: null,
    };
    next.history = push(base, {
      at: at.toISOString(),
      attempt: s.attempts,
      status: 'FAILOVER',
      printerId: ctx.backupPrinterId,
      code,
      note: `Yedek yazıcıya aktarıldı (${streak} hata).`,
    });
    return { state: next, changed: true, failedOver: true };
  }
  if (!canRetry)
    return {
      state: { ...base, status: 'FAILED', nextAttemptAt: null },
      changed: true,
    };
  return {
    state: {
      ...base,
      status: 'FAILED',
      nextAttemptAt: new Date(at.getTime() + backoffMs(s.attempts)),
    },
    changed: true,
  };
}

export function transition(s: JobState, e: QueueEvent): Transition {
  const same = (ignored?: Transition['ignored']): Transition => ({
    state: s,
    changed: false,
    ignored,
  });
  if (s.errorCode === 'DELIVERY_UNKNOWN' && (e.type === 'RETRY' || e.type === 'REQUEUE' || e.type === 'REROUTE')) return same('WRONG_STATE');
  switch (e.type) {
    case 'DISPATCH': {
      if (s.status !== 'PENDING') return same('WRONG_STATE');
      const attempts = s.attempts + 1;
      const next: JobState = {
        ...s,
        status: 'DISPATCHED',
        attempts,
        dispatchedAt: e.at,
        receivedAt: null,
        nextAttemptAt: null,
        bridgeTerminalId: e.bridgeTerminalId ?? null,
        errorCode: null,
        error: null,
      };
      next.history = push(s, {
        at: e.at.toISOString(),
        attempt: attempts,
        status: 'DISPATCHED',
        printerId: s.printerId,
        bridgeTerminalId: e.bridgeTerminalId ?? null,
      });
      return { state: next, changed: true };
    }
    case 'NO_BRIDGE': {
      if (s.status !== 'PENDING') return same('WRONG_STATE');
      if (s.errorCode === 'NO_BRIDGE') return same();
      const error = e.message ?? errorText('NO_BRIDGE');
      return {
        state: {
          ...s,
          errorCode: 'NO_BRIDGE',
          error,
          nextAttemptAt: null,
          history: push(s, entry(s, e.at, 'NO_BRIDGE', { code: 'NO_BRIDGE' })),
        },
        changed: true,
      };
    }
    case 'ACK': {
      if (s.status === 'PRINTED' || s.status === 'CANCELLED') return same('TERMINAL');
      if (e.attempt !== s.attempts) return same('STALE');
      if (e.status === 'PRINTED') {
        // Bu denemenin basıldı onayı: zaman aşımına düşmüş ya da yedeğe aktarılmış olsa da fiş basıldı.
        const next: JobState = {
          ...s,
          status: 'PRINTED',
          printedAt: e.at,
          nextAttemptAt: null,
          failStreak: 0,
          errorCode: null,
          error: null,
        };
        if (!next.receivedAt) next.receivedAt = e.at;
        next.history = push(s, entry(s, e.at, 'PRINTED', { bridgeTerminalId: s.bridgeTerminalId }));
        return { state: next, changed: true };
      }
      if (s.status !== 'DISPATCHED') return same('WRONG_STATE');
      if (e.status === 'RECEIVED') {
        if (s.receivedAt) return same();
        return {
          state: {
            ...s,
            receivedAt: e.at,
            history: push(
              s,
              entry(s, e.at, 'RECEIVED', {
                bridgeTerminalId: s.bridgeTerminalId,
              }),
            ),
          },
          changed: true,
        };
      }
      return failState(s, e.at, e.code, e.message, e.fail);
    }
    case 'TIMEOUT_CHECK': {
      if (s.status !== 'DISPATCHED' || !s.dispatchedAt) return same();
      const now = e.at.getTime();
      if (!s.receivedAt && now - s.dispatchedAt.getTime() >= (e.receiveTimeoutMs ?? RECEIVE_TIMEOUT_MS)) {
        return failState(s, e.at, 'DELIVERY_UNKNOWN', 'Köprüden alındı onayı gelmedi. Baskıyı kontrol edin.', e.fail);
      }
      if (s.receivedAt && now - s.receivedAt.getTime() >= (e.printTimeoutMs ?? PRINT_TIMEOUT_MS)) {
        return failState(s, e.at, 'DELIVERY_UNKNOWN', 'Köprüden baskı onayı gelmedi. Çıktıyı kontrol edin.', e.fail);
      }
      return same();
    }
    case 'FAIL': {
      if (s.status !== 'DISPATCHED') return same('WRONG_STATE');
      return failState(s, e.at, e.code, e.message, e.fail);
    }
    case 'REQUEUE': {
      if (s.status !== 'FAILED' || !s.nextAttemptAt || s.nextAttemptAt.getTime() > e.at.getTime()) return same();
      return {
        state: {
          ...s,
          status: 'PENDING',
          nextAttemptAt: null,
          bridgeTerminalId: null,
          history: push(s, entry(s, e.at, 'PENDING', { code: s.errorCode })),
        },
        changed: true,
      };
    }
    case 'RETRY': {
      if (s.status === 'PRINTED' || s.status === 'CANCELLED' || s.status === 'DISPATCHED') return same('WRONG_STATE');
      const next: JobState = {
        ...s,
        status: 'PENDING',
        errorCode: null,
        error: null,
        nextAttemptAt: null,
        failStreak: 0,
        maxAttempts: Math.max(s.maxAttempts, s.attempts + Math.max(1, e.extraAttempts)),
        bridgeTerminalId: null,
      };
      next.history = push(s, entry(s, e.at, 'RETRY', { code: s.errorCode }));
      return { state: next, changed: true };
    }
    case 'REROUTE': {
      if (s.status === 'PRINTED' || s.status === 'CANCELLED' || s.status === 'DISPATCHED') return same('WRONG_STATE');
      const next: JobState = {
        ...s,
        status: 'PENDING',
        originalPrinterId: s.originalPrinterId ?? (e.printerId !== s.printerId ? s.printerId : null),
        printerId: e.printerId,
        nextAttemptAt: null,
        failStreak: 0,
        maxAttempts: Math.max(s.maxAttempts, s.attempts + Math.max(1, e.extraAttempts)),
        bridgeTerminalId: null,
        receivedAt: null,
        errorCode: null,
        error: null,
      };
      next.history = push(s, {
        at: e.at.toISOString(),
        attempt: s.attempts,
        status: 'REROUTE',
        printerId: e.printerId,
        note: `Önceki yazıcı: ${s.printerId}`,
      });
      return { state: next, changed: true };
    }
    case 'ABORT': {
      if (s.status === 'PRINTED' || s.status === 'CANCELLED') return same('TERMINAL');
      const code = normalizeErrorCode(e.code);
      const error = e.message ?? errorText(code);
      return {
        state: {
          ...s,
          status: 'FAILED',
          nextAttemptAt: null,
          failedAt: e.at,
          errorCode: code,
          error,
          bridgeTerminalId: null,
          history: push(s, entry(s, e.at, 'FAILED', { code, note: error })),
        },
        changed: true,
      };
    }
    case 'CANCEL': {
      if (s.status === 'PRINTED' || s.status === 'CANCELLED') return same('TERMINAL');
      return {
        state: {
          ...s,
          status: 'CANCELLED',
          nextAttemptAt: null,
          history: push(s, entry(s, e.at, 'CANCELLED')),
        },
        changed: true,
      };
    }
  }
}
