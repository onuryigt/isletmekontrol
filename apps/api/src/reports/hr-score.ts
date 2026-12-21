/**
 * İK karnesi puanlaması (54. aşama, P47). Saf mantık: her ölçüt 0-5 arası
 * puan alır; verisi olmayan ölçüt "yok" (null) sayılır ve genel puana
 * girmez. Genel puan, verisi olan ölçütlerin ağırlıklı ortalamasıdır.
 *
 *  - Dakiklik: zamanında gelinen vardiyanın, gelinen vardiyalara oranı.
 *  - Devamsızlık: gelinmeyen vardiya oranının 1,5 katı kadar düşer.
 *  - Mola aşımı: hakkı aşan molaların bütün molalara oranı kadar düşer.
 *  - Görev başarısı: süresi dönemde dolan atanmış görevlerden zamanında
 *    tamamlananların oranı.
 *  - Görev değerlendirmesi: yöneticinin verdiği 1-5 puanların ortalaması.
 *  - Denetim: şubelerin dönemdeki denetim puanı (yüzde), kişinin o şubede
 *    çalıştığı süre payıyla ağırlıklandırılır.
 *  - Kayıtlar: 5'ten başlar; uyarı 1, ihtar 2 puan düşürür; teşekkür 0,5 ekler.
 */

import { tmsg } from '../i18n/msg';

export const HR_METRICS = ['punctuality', 'attendance', 'breaks', 'tasks', 'taskRating', 'inspection', 'records'] as const;
export type HrMetric = (typeof HR_METRICS)[number];

/** Ölçüt adları (Türkçe; dışa aktarımda sözlükten çevrilir). */
export const HR_METRIC_LABELS: Record<HrMetric, string> = {
  punctuality: tmsg('Dakiklik'),
  attendance: tmsg('Devamsızlık'),
  breaks: tmsg('Mola aşımı'),
  tasks: tmsg('Görev başarısı'),
  taskRating: tmsg('Görev değerlendirmesi'),
  inspection: tmsg('Denetim puanı'),
  records: tmsg('Uyarı ve teşekkür'),
};

export const DEFAULT_HR_WEIGHTS: Record<HrMetric, number> = {
  punctuality: 25,
  attendance: 25,
  breaks: 10,
  tasks: 15,
  taskRating: 10,
  inspection: 10,
  records: 5,
};

/** Kayıtlı ağırlıkları doğrular; eksik ya da geçersiz olanın yerine varsayılan. */
export function normalizeWeights(raw: unknown): Record<HrMetric, number> {
  const out = { ...DEFAULT_HR_WEIGHTS };
  if (raw && typeof raw === 'object') {
    for (const k of HR_METRICS) {
      const v = (raw as Record<string, unknown>)[k];
      if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100) out[k] = v;
    }
  }
  return out;
}

export interface HrInputs {
  /** Değerlendirilen vardiyalar (izinli ve henüz sürenler hariç). */
  onTime: number;
  late: number;
  absent: number;
  breaks: number;
  overrunBreaks: number;
  tasksDue: number;
  tasksOnTime: number;
  ratings: number[];
  /** Şube başına denetim yüzdesi ve kişinin o şubedeki çalışma dakikası. */
  inspections: { scorePct: number; minutes: number }[];
  warnings: number;
  reprimands: number;
  commendations: number;
}

const clamp = (v: number) => Math.max(0, Math.min(5, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

export function scoreMetrics(i: HrInputs): Record<HrMetric, number | null> {
  const attended = i.onTime + i.late;
  const planned = attended + i.absent;
  const weighted = i.inspections.filter((x) => x.minutes > 0);
  const minutes = weighted.reduce((s, x) => s + x.minutes, 0);
  return {
    punctuality: attended ? round1(clamp((5 * i.onTime) / attended)) : null,
    attendance: planned ? round1(clamp(5 * (1 - Math.min(1, (i.absent / planned) * 1.5)))) : null,
    breaks: i.breaks ? round1(clamp(5 * (1 - i.overrunBreaks / i.breaks))) : null,
    tasks: i.tasksDue ? round1(clamp((5 * i.tasksOnTime) / i.tasksDue)) : null,
    taskRating: i.ratings.length ? round1(clamp(i.ratings.reduce((s, r) => s + r, 0) / i.ratings.length)) : null,
    inspection: minutes ? round1(clamp((5 * weighted.reduce((s, x) => s + x.scorePct * x.minutes, 0)) / minutes / 100)) : null,
    records: round1(clamp(5 - i.warnings - 2 * i.reprimands + 0.5 * i.commendations)),
  };
}

/** Verisi olan ölçütlerin ağırlıklı ortalaması; hiçbiri yoksa null. */
export function overallScore(metrics: Record<HrMetric, number | null>, weights: Record<HrMetric, number>): number | null {
  let sum = 0;
  let w = 0;
  for (const k of HR_METRICS) {
    const v = metrics[k];
    if (v === null || !weights[k]) continue;
    sum += v * weights[k];
    w += weights[k];
  }
  // Yalnız "kayıtlar" ölçütü varsa (5'ten başladığı için) puan verilmez.
  const informative = HR_METRICS.some((k) => k !== 'records' && metrics[k] !== null && weights[k] > 0);
  return w && informative ? round1(sum / w) : null;
}
