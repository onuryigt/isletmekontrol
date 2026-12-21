import { tx } from '../../../i18n';
/** Kasada sadakat kayıtlarında hazır tarih aralıkları (yerel gün sınırları, bitiş hariç). */
export const RANGE_PRESETS = [
  { key: '', label: tx('Tüm zamanlar') },
  { key: 'today', label: tx('Bugün') },
  { key: 'yesterday', label: tx('Dün') },
  { key: '7d', label: tx('Son 7 gün') },
  { key: '30d', label: tx('Son 30 gün') },
  { key: '90d', label: tx('Son 90 gün') },
  { key: 'month', label: tx('Bu ay') },
  { key: 'lastMonth', label: tx('Geçen ay') },
  { key: 'year', label: tx('Son 1 yıl') },
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number]['key'];

const day = (d: Date, add = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + add);

/** Seçilen hazır aralığı sunucunun beklediği ISO anlarına çevirir. */
export function presetRange(key: RangePreset, now = new Date()): { from?: string; to?: string } {
  const today = day(now);
  const tomorrow = day(now, 1);
  const pair = (from: Date, to: Date) => ({ from: from.toISOString(), to: to.toISOString() });
  switch (key) {
    case 'today': return pair(today, tomorrow);
    case 'yesterday': return pair(day(now, -1), today);
    case '7d': return pair(day(now, -6), tomorrow);
    case '30d': return pair(day(now, -29), tomorrow);
    case '90d': return pair(day(now, -89), tomorrow);
    case 'month': return pair(new Date(now.getFullYear(), now.getMonth(), 1), tomorrow);
    case 'lastMonth': return pair(new Date(now.getFullYear(), now.getMonth() - 1, 1), new Date(now.getFullYear(), now.getMonth(), 1));
    case 'year': return pair(day(now, -364), tomorrow);
    default: return {};
  }
}
