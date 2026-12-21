/**
 * Kapatma turu (51): rapor aboneliğinin uyarılar bölümüne çalışma saati
 * farkı. Çalışma saatleri raporundaki kişi satırlarından (planlanan vardiya
 * ile vardiyaya denk gelen gerçekleşen çalışma, `differenceMinutes`) farkı
 * eşiği (dakika, mutlak değer) aşan kişiler seçilir. Eşik boşsa (varsayılan)
 * uyarı üretilmez; abonelik metni değişmez.
 */

export interface WorkHoursRow {
  personName: string;
  branchNames: string[];
  plannedMinutes: number;
  limitedMinutes: number;
  differenceMinutes: number;
}

export interface WorkHoursAlert {
  kind: string;
  day: string;
  branch: string;
  staff: string;
  detail: string;
}

export const WORK_HOURS_ALERT_KIND = 'Çalışma saati farkı';

const hm = (minutes: number) => {
  const m = Math.abs(Math.round(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h} sa ${r} dk` : `${h} sa`) : `${r} dk`;
};

/** Eşik metni: "çalışma saati farkı en çok 2 sa". */
export const workHoursLimitText = (diffMin: number) => `çalışma saati farkı en çok ${hm(diffMin)}`;

/**
 * Farkı eşiği aşan kişiler, en büyük farktan küçüğe. Planlanmış vardiyası
 * olmayan kişi (yalnız giriş-çıkış) sayılmaz: fark planla ölçülür.
 */
export function workHoursAlerts(rows: WorkHoursRow[], diffMin: number | null): WorkHoursAlert[] {
  if (diffMin === null || diffMin <= 0) return [];
  return rows
    .filter((r) => r.plannedMinutes > 0 && Math.abs(r.differenceMinutes) > diffMin)
    .sort((a, b) => Math.abs(b.differenceMinutes) - Math.abs(a.differenceMinutes) || a.personName.localeCompare(b.personName, 'tr'))
    .map((r) => ({
      kind: WORK_HOURS_ALERT_KIND,
      day: '',
      branch: r.branchNames.join(', '),
      staff: r.personName,
      detail: `Planlanan ${hm(r.plannedMinutes)}, gerçekleşen ${hm(r.limitedMinutes)}: ${hm(r.differenceMinutes)} ${r.differenceMinutes < 0 ? 'eksik' : 'fazla'} (eşik ${hm(diffMin)})`,
    }));
}
