/** Kiosk sayfası için saf hesaplar (derinlik turu): cihaz sağlığı ve giriş yolları. */
import type { AttendanceRecord, Branch, KioskDevice } from '../../api/types';
import { t } from '../../i18n';

/** Kiosk QR gösterirken sunucuya en geç 5 dakikada bir uğrar; 15 dakika sessizlik çevrimdışı sayılır. */
export const OFFLINE_AFTER_MIN = 15;

export type KioskHealth = { state: 'online' | 'offline' | 'pairing' | 'idle'; minutesSilent: number | null };

export function kioskHealth(k: Pick<KioskDevice, 'status' | 'lastSeenAt' | 'pairedAt'>, now: Date): KioskHealth {
  if (k.status === 'PAIRING') return { state: 'pairing', minutesSilent: null };
  if (k.status !== 'PAIRED') return { state: 'idle', minutesSilent: null };
  const seen = k.lastSeenAt ?? k.pairedAt;
  if (!seen) return { state: 'offline', minutesSilent: null };
  const min = Math.max(0, Math.round((now.getTime() - new Date(seen).getTime()) / 60_000));
  return { state: min <= OFFLINE_AFTER_MIN ? 'online' : 'offline', minutesSilent: min };
}

/** "12 dk", "5 sa", "3 gün". */
export function silentText(min: number): string {
  if (min < 60) return t('{n} dk', { n: min });
  if (min < 48 * 60) return t('{n} sa', { n: Math.round(min / 60) });
  return t('{n} gün', { n: Math.round(min / 1440) });
}

export interface EntryRow {
  branchId: string;
  branchName: string;
  qr: number;
  app: number;
  manager: number;
  total: number;
  /** QR payı, yüzde. */
  qrPct: number;
}

/** Şube şube girişlerin nasıl yapıldığı (yalnız giriş anı sayılır). */
export function entryMethods(records: AttendanceRecord[]): EntryRow[] {
  const rows = new Map<string, EntryRow>();
  for (const r of records) {
    const row = rows.get(r.branchId) ?? { branchId: r.branchId, branchName: r.branchName, qr: 0, app: 0, manager: 0, total: 0, qrPct: 0 };
    if (r.source === 'MANAGER') row.manager += 1;
    else if (r.clockInMethod === 'QR') row.qr += 1;
    else row.app += 1;
    row.total += 1;
    rows.set(r.branchId, row);
  }
  return [...rows.values()]
    .map((r) => ({ ...r, qrPct: r.total ? Math.round((r.qr / r.total) * 100) : 0 }))
    .sort((a, b) => b.total - a.total || a.branchName.localeCompare(b.branchName, 'tr'));
}

/** Eşleşmiş kioskı olmayan şubeler. */
export function branchesWithoutKiosk(branches: Branch[], kiosks: KioskDevice[]): Branch[] {
  const covered = new Set(kiosks.filter((k) => k.status === 'PAIRED').map((k) => k.branchId));
  return branches.filter((b) => !covered.has(b.id));
}
