/**
 * Gün sınırı testlerinin saati. Uygulamanın saati (Date) sahte, zamanlayıcılar
 * gerçektir; veritabanının now() değeri sahte olamaz.
 */
const HOUR = 3600_000;
const REAL = ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] as const;

/** Uygulamanın saatini bir sonraki `jest.useRealTimers()`e kadar kurar; saat oradan akmaya devam eder. */
export const setClock = (at: Date) => jest.useFakeTimers({ now: at, doNotFake: [...REAL] });

/** İşi verilen anda çalıştırır. */
export async function during<T>(at: Date, run: () => Promise<T>): Promise<T> {
  jest.useFakeTimers({ now: at, doNotFake: [...REAL] });
  try {
    return await run();
  } finally {
    jest.useRealTimers();
  }
}

/** Gerçek "şimdi"nin yerel saatle `hour` olduğu sabit farklı dilim ve oradaki gün hesabı. */
export function zoneAt(hour: number) {
  let offset = (hour - new Date().getUTCHours() + 24) % 24;
  if (offset > 12) offset -= 24;
  const today = new Date(Date.now() + offset * HOUR).toISOString().slice(0, 10);
  const midnight = Date.parse(`${today}T00:00:00Z`);
  return {
    name: `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`,
    /** `ago` gün önce, yerel saat `h`. */
    at: (ago: number, h: number) => new Date(midnight - ago * 24 * HOUR + (h - offset) * HOUR),
    day: (ago = 0) => new Date(midnight - ago * 24 * HOUR).toISOString().slice(0, 10),
  };
}

/** İstanbul'un son `ago`. gününde saat (`3.5` = 03:30). */
export const istAt = (ago: number, h: number) => {
  const today = new Date(Date.now() + 3 * HOUR).toISOString().slice(0, 10);
  return new Date(Date.parse(`${today}T00:00:00Z`) - ago * 24 * HOUR + (h - 3) * HOUR);
};
export const istDayAgo = (ago = 0) => new Date(Date.now() + 3 * HOUR - ago * 24 * HOUR).toISOString().slice(0, 10);

/** İstanbul günü (YYYY-AA-GG). UTC günü gece 00.00–03.00 arasında bir gün geride kalır; hafta ve ay da onunla kayar. */
export const istanbulDay = (at: number | Date = Date.now()) => new Date(Number(at) + 3 * HOUR).toISOString().slice(0, 10);
