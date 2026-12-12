/**
 * Vardiya taleplerinin kendiliğinden kapanma kuralı (24. aşama). Saf mantık:
 * veritabanı istemez, birim testleriyle denenir.
 *
 * Açık bir talep şu durumlardan hangisi önce gelirse o an kapanır:
 * - Talebin dokunduğu vardiyalardan biri başladı (ya da saat değişikliğinde
 *   istenen başlangıç geldi): talep artık uygulanamaz.
 * - İş arkadaşı (takas/devir) belirli süre içinde yanıt vermedi.
 * - Yönetici(ler) belirli süre içinde karar vermedi. Süre, talebin yönetici
 *   onayına düştüğü andan (iş arkadaşının kabulü ya da açılış) sayılır.
 */

export type ExpiryReason = 'SHIFT_STARTED' | 'PEER_TIMEOUT' | 'MANAGER_TIMEOUT';

export interface ExpiryConfig {
  /** İş arkadaşının yanıt süresi (saat). */
  peerHours: number;
  /** Yöneticinin karar süresi (saat). */
  managerHours: number;
}

const HOUR = 3_600_000;

export const DEFAULT_EXPIRY: ExpiryConfig = { peerHours: 48, managerHours: 72 };

function hoursFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** Süreler ortam değişkeniyle değiştirilebilir; geçersiz değer varsayılana döner. */
export function expiryConfig(): ExpiryConfig {
  return {
    peerHours: hoursFromEnv('SHIFT_REQUEST_PEER_HOURS', DEFAULT_EXPIRY.peerHours),
    managerHours: hoursFromEnv('SHIFT_REQUEST_MANAGER_HOURS', DEFAULT_EXPIRY.managerHours),
  };
}

export interface ExpiryInput {
  status: string;
  createdAt: Date;
  peerRespondedAt: Date | null;
  requestedStartsAt: Date | null;
  shift: { startsAt: Date };
  targetShift: { startsAt: Date } | null;
}

/** Açık talebin kendiliğinden kapanacağı an ve nedeni. Açık değilse null. */
export function expiryOf(r: ExpiryInput, cfg: ExpiryConfig = DEFAULT_EXPIRY): { at: Date; reason: ExpiryReason } | null {
  if (r.status !== 'PENDING_PEER' && r.status !== 'PENDING') return null;
  const starts = [r.shift.startsAt, r.targetShift?.startsAt, r.requestedStartsAt].filter((d): d is Date => !!d);
  const startAt = Math.min(...starts.map((d) => d.getTime()));
  const stage =
    r.status === 'PENDING_PEER'
      ? { at: r.createdAt.getTime() + cfg.peerHours * HOUR, reason: 'PEER_TIMEOUT' as const }
      : { at: (r.peerRespondedAt ?? r.createdAt).getTime() + cfg.managerHours * HOUR, reason: 'MANAGER_TIMEOUT' as const };
  // Eşitlikte vardiyanın başlaması daha anlaşılır bir neden.
  return startAt <= stage.at ? { at: new Date(startAt), reason: 'SHIFT_STARTED' } : { at: new Date(stage.at), reason: stage.reason };
}

export function isExpired(r: ExpiryInput, now: Date, cfg: ExpiryConfig = DEFAULT_EXPIRY): ExpiryReason | null {
  const e = expiryOf(r, cfg);
  return e && e.at.getTime() <= now.getTime() ? e.reason : null;
}

/** Bildirimde ve ekranda gösterilen neden. */
export function expiryReasonText(reason: string | null | undefined, cfg: ExpiryConfig = DEFAULT_EXPIRY): string {
  switch (reason) {
    case 'SHIFT_STARTED':
      return 'Vardiya başladı, talep artık uygulanamaz';
    case 'PEER_TIMEOUT':
      return `${cfg.peerHours} saat içinde iş arkadaşından yanıt gelmedi`;
    case 'MANAGER_TIMEOUT':
      return `${cfg.managerHours} saat içinde yönetici kararı verilmedi`;
    default:
      return 'Süresi doldu';
  }
}
