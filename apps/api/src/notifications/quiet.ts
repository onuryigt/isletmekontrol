/**
 * Sessiz saatler (saf mantık).
 *
 * Sessiz saat yalnızca uygulama dışı kanalları (telefon, e-posta) etkiler:
 * bildirim uygulama içinde her zaman hemen oluşur. İki kaynak vardır:
 *  - Kişinin kendi sessiz saatleri (kendi saat diliminde).
 *  - Bildirim bir şubeyle ilgiliyse şubenin sessiz saatleri (şubenin saat
 *    diliminde). Şube ya sabit bir aralık ya da "çalışma saatleri dışı"
 *    seçer; gece yarısını geçen çalışma saatleri (ör. 18:00–02:00) için
 *    sessiz aralık 02:00–18:00 olur.
 *
 * İkisinden biri sessizse bildirim bekletilir. Kipi "atla" olan bir aralık
 * varsa hiç gönderilmez; yoksa en geç biten aralığın sonunda toplu gönderilir.
 */
import { closedWindow, OpenHours, quietUntil } from '../common/clock';

export type QuietModeCode = 'DIGEST' | 'SKIP';
export const QUIET_MODES: QuietModeCode[] = ['DIGEST', 'SKIP'];

export interface QuietWindow {
  /** Gece yarısından itibaren dakika (0-1439). */
  start: number;
  end: number;
  timeZone: string;
  mode: QuietModeCode;
  source: 'personal' | 'branch';
}

export interface PersonalQuietPref {
  quietEnabled: boolean;
  quietStart: number;
  quietEnd: number;
  quietTimeZone: string;
  quietMode: QuietModeCode;
}

export interface BranchQuietRow {
  enabled: boolean;
  useOpenHours: boolean;
  start: number;
  end: number;
  mode: QuietModeCode;
}

export function personalWindow(pref: PersonalQuietPref | null | undefined): QuietWindow | null {
  if (!pref || !pref.quietEnabled || pref.quietStart === pref.quietEnd) return null;
  return { start: pref.quietStart, end: pref.quietEnd, timeZone: pref.quietTimeZone, mode: pref.quietMode, source: 'personal' };
}

/**
 * Şubenin sessiz aralığı. "Çalışma saatleri dışı" seçili ama şubede
 * çalışma saati girilmemişse (ciro hedefi yok) sabit aralık kullanılır.
 * 24 saat açık şubede çalışma saatleri dışı yoktur.
 */
export function branchWindow(row: BranchQuietRow | null | undefined, hours: OpenHours | null, timeZone: string): QuietWindow | null {
  if (!row || !row.enabled) return null;
  if (row.useOpenHours && hours) {
    const w = closedWindow(hours);
    return w ? { ...w, timeZone, mode: row.mode, source: 'branch' } : null;
  }
  if (row.start === row.end) return null;
  return { start: row.start, end: row.end, timeZone, mode: row.mode, source: 'branch' };
}

export type QuietDecision = { quiet: false } | { quiet: true; mode: QuietModeCode; releaseAt: Date };

export function quietDecision(now: Date, windows: (QuietWindow | null)[]): QuietDecision {
  let releaseAt: Date | null = null;
  let skip = false;
  for (const w of windows) {
    if (!w) continue;
    const until = quietUntil(now, w.timeZone, w.start, w.end);
    if (!until) continue;
    if (w.mode === 'SKIP') skip = true;
    if (!releaseAt || until > releaseAt) releaseAt = until;
  }
  if (!releaseAt) return { quiet: false };
  return { quiet: true, mode: skip ? 'SKIP' : 'DIGEST', releaseAt };
}

/** Bekletilen bildirim bundan eskiyse toplu gönderime alınmaz (zamanlayıcı uzun süre kapalı kaldıysa). */
export const OUTBOX_MAX_AGE_MS = 48 * 60 * 60_000;
