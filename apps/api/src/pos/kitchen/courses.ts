import { tmsg } from '../../i18n/msg';
/**
 * POS-6: marş (kurs) durum makinesi (saf). Kardo kuralları (B·S8,
 * `K kod/A:122-130`): marş numarası her zaman açık gönderilir; boş ateşleme
 * 400. Bizim fazlamız: "atla" 10 sn içinde geri alınır; atlanan marşın
 * kalemleri bir sonraki ateşlemeyle gider.
 *
 * Marşsız kalem (`course` boş) hemen gider. Marş sistemi açık masada ilk
 * gönderimde en düşük marş ateşlenir, sonrakiler bekletilir (HELD); bir marş
 * ateşlendikten sonra gelen kalem marşı ateşlenmişse hemen gider, değilse
 * bekler.
 */
export type CourseStatus = 'HELD' | 'FIRED' | 'SKIPPED';

export interface CourseRow {
  number: number;
  status: CourseStatus | string;
  skippedAt?: Date | null;
}

export const UNSKIP_WINDOW_MS = 10_000;

export class CourseError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: 400 | 409 = 400,
  ) {
    super(message);
  }
}

export interface SendPlan {
  /** Kalem (marş) → durum. */
  statusOf: (course: number | null) => 'SENT' | 'HELD';
  /** Ateşlenmiş sayılacak marşlar (satırı yoksa açılır). */
  fire: number[];
  /** Bekleyen marş satırı açılacaklar. */
  hold: number[];
}

/**
 * Gönderim planı. `hold`: marşlar bekletilsin mi (oturum kapanışı ve
 * `SEND {holdCourses}`); kapalıysa gönderilen kalemlerin bütün marşları ateşlenir.
 */
export function sendPlan(o: { enabled: boolean; hold: boolean; selectedOnly?: boolean; existing: CourseRow[]; courses: (number | null)[] }): SendPlan {
  const numbers = [...new Set(o.courses.filter((c): c is number => c !== null))].sort((a, b) => a - b);
  if (!o.enabled || !numbers.length) return { statusOf: () => 'SENT', fire: [], hold: [] };
  const fired = new Set(o.existing.filter((c) => c.status === 'FIRED').map((c) => c.number));
  if (o.selectedOnly) {
    // Seçilen bileşen hemen gider. Aynı marşta bekleyen eski siparişlerin durumunu değiştirme.
    const known = new Set(o.existing.map(c => c.number));
    return { statusOf: () => 'SENT', fire: numbers.filter(n => !known.has(n)), hold: [] };
  }
  if (!o.hold) {
    return { statusOf: () => 'SENT', fire: numbers.filter((n) => !fired.has(n)), hold: [] };
  }
  const fire: number[] = [];
  if (!fired.size) {
    // İlk gönderim: en düşük (bekleyen ya da yeni) marş hemen gider.
    const pending = [...numbers, ...o.existing.filter((c) => c.status === 'HELD').map((c) => c.number)].sort((a, b) => a - b);
    fire.push(pending[0]);
    fired.add(pending[0]);
  }
  const known = new Set(o.existing.map((c) => c.number));
  return {
    statusOf: (c) => (c === null || fired.has(c) ? 'SENT' : 'HELD'),
    fire,
    hold: numbers.filter((n) => !fired.has(n) && !known.has(n)),
  };
}

export interface FirePlan {
  /** Ateşlenecek marşlar: istenen ve atlanmış olanlar. */
  fire: number[];
  /** Daha düşük bir marş hâlâ bekliyor (uyarı; ateşleme yine yapılır). */
  outOfOrder: boolean;
}

/** Ateşleme: numara zorunlu; ateşlenmiş marş 409; bekleyen ya da taslak kalemi yoksa 400. */
export function firePlan(o: { course: number | undefined | null; existing: CourseRow[]; hasItems: boolean }): FirePlan {
  if (!o.course) throw new CourseError('POS_COURSE_REQUIRED', tmsg('Ateşlenecek marşı seçin.'));
  const row = o.existing.find((c) => c.number === o.course);
  if (row?.status === 'FIRED') throw new CourseError('POS_COURSE_FIRED', tmsg('{mars}. marş zaten gönderildi.', { mars: o.course }), 409);
  const skipped = o.existing.filter((c) => c.status === 'SKIPPED' && c.number !== o.course).map((c) => c.number);
  if (!o.hasItems && !skipped.length) throw new CourseError('POS_COURSE_EMPTY', tmsg('{mars}. marşta gönderilecek ürün yok.', { mars: o.course }));
  const outOfOrder = o.existing.some((c) => c.status === 'HELD' && c.number < o.course!);
  return { fire: [...new Set([o.course, ...skipped])].sort((a, b) => a - b), outOfOrder };
}

/** Atlama: yalnız bekleyen marş. */
export function checkSkip(o: { course: number | undefined | null; existing: CourseRow[] }) {
  if (!o.course) throw new CourseError('POS_COURSE_REQUIRED', tmsg('Atlanacak marşı seçin.'));
  const row = o.existing.find((c) => c.number === o.course);
  if (!row) throw new CourseError('POS_COURSE_EMPTY', tmsg('{mars}. marşta bekleyen ürün yok.', { mars: o.course }));
  if (row.status === 'FIRED') throw new CourseError('POS_COURSE_FIRED', tmsg('{mars}. marş zaten gönderildi.', { mars: o.course }), 409);
  if (row.status === 'SKIPPED') throw new CourseError('POS_COURSE_SKIPPED', tmsg('{mars}. marş zaten atlandı.', { mars: o.course }), 409);
}

/** Atlamayı geri alma: 10 sn içinde. */
export function checkUnskip(o: { course: number | undefined | null; existing: CourseRow[]; now: Date }) {
  if (!o.course) throw new CourseError('POS_COURSE_REQUIRED', tmsg('Marşı seçin.'));
  const row = o.existing.find((c) => c.number === o.course);
  if (!row || row.status !== 'SKIPPED') throw new CourseError('POS_COURSE_NOT_SKIPPED', tmsg('{mars}. marş atlanmamış.', { mars: o.course }), 409);
  if (!row.skippedAt || o.now.getTime() - row.skippedAt.getTime() > UNSKIP_WINDOW_MS) {
    throw new CourseError('POS_UNSKIP_EXPIRED', tmsg('Atlama {sn} sn içinde geri alınabilir.', { sn: UNSKIP_WINDOW_MS / 1000 }), 409);
  }
}

/** Marşın adı: ayardaki ad ya da "n. Marş". */
export function courseName(n: number | null | undefined, names: string[]): string | null {
  if (!n) return null;
  return names[n - 1]?.trim() || `${n}. Marş`;
}
