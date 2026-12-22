/**
 * Şube ciro hedefi (saf mantık). Hedef haftanın her günü için ayrı tutulur
 * (pazartesi..pazar, kuruş); 0 o gün hedef yok demektir (ör. kapalı gün).
 * Gün kapandıktan sonra, ertesi gün şubenin saatiyle `checkHour`da, dünün
 * net cirosu hedefin `thresholdPct` yüzdesinin altındaysa bildirim gider.
 */
export const WEEKDAY_LABELS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];

export type TargetStatus = 'MET' | 'MISSED' | 'NO_DATA';

/** Günün (UTC gece yarısı) pazartesi=0 haftaiçi sırası. */
export function weekdayIndex(day: Date): number {
  return (day.getUTCDay() + 6) % 7;
}

/** O günün hedefi (kuruş) ya da hedef yoksa null. */
export function targetOn(amounts: number[], day: Date): number | null {
  const v = amounts[weekdayIndex(day)] ?? 0;
  return v > 0 ? v : null;
}

/**
 * Sonuç: o gün hiç fiş yoksa NO_DATA (kasa verisi gelmemiş olabilir, ya da
 * şube kapalıydı: bildirim gönderilmez); net ciro eşik altındaysa MISSED.
 */
export function evaluateTarget(input: { target: number; net: number; receipts: number; thresholdPct: number }): TargetStatus {
  if (input.receipts === 0 && input.net === 0) return 'NO_DATA';
  return input.net < (input.target * input.thresholdPct) / 100 ? 'MISSED' : 'MET';
}

/** Hedefin yüzde kaçı tutturuldu (bir ondalık). */
export function achievement(net: number, target: number): number {
  return Math.round((net / target) * 1000) / 10;
}

/** Bir anın verilen saat dilimindeki günü ve saati. */
export function localDayHour(instant: Date, timeZone: string): { day: string; hour: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** Kuruşu "18.450 TL" ya da "18.450,50 TL" biçiminde yazar; `unit` başka para biriminin yazısıdır. */
export function formatTl(kurus: number, unit = 'TL'): string {
  const tl = kurus / 100;
  const s = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: Number.isInteger(tl) ? 0 : 2, maximumFractionDigits: 2 }).format(tl);
  return `${s} ${unit}`;
}
