/**
 * Denetimde düzelmeyen madde (saf mantık): docs/sozlesme/denetimde-duzelmeyen-madde.md.
 * Rapor bir maddenin dönemde ne sıklıkta kaldığını söyler; burada sorulan, bir şubede
 * üst üste kalıp kalmadığı ve "düzeltildi" denen maddenin gerçekten düzelip düzelmediğidir.
 */

/** Bu kadar denetimdir üst üste kalan madde söylenir. */
export const MIN_STREAK = 2;

export interface ScoredAnswer {
  inspectionId: string;
  /** Denetimin bittiği an: sıralama ve görevin önce mi sonra mı bittiği buna göredir. */
  at: Date;
  day: string;
  passed: boolean;
  note: string | null;
  task: { id: string; completedAt: Date | null } | null;
}

/** NONE: görevi yok. OPEN: görev sürüyor. CHECKING: görev son denetimden sonra bitti. RETURNED: görev bitti, madde yine kaldı. */
export type RepeatState = 'NONE' | 'OPEN' | 'CHECKING' | 'RETURNED';

export interface RepeatFail {
  streak: number;
  since: string;
  last: { inspectionId: string; day: string; note: string | null };
  state: RepeatState;
  /** Bitirildiği hâlde sonraki denetimde maddeyi düzeltmemiş görev sayısı. */
  failedFixes: number;
}

/** Bir şubede bir sorunun puanlanan yanıtları (uygulanamaz ve puansız olanlar gelmez). */
export function repeatFail(answers: ScoredAnswer[]): RepeatFail | null {
  const sorted = [...answers].sort((a, b) => a.at.getTime() - b.at.getTime());
  const fails = sorted.slice(sorted.map((a) => a.passed).lastIndexOf(true) + 1);
  if (fails.length < MIN_STREAK) return null;
  const last = fails[fails.length - 1];
  // Bir görev birden çok maddeye ya da denetime bağlı olabilir: bir kez sayılır.
  const tasks = [...new Map([...fails].reverse().flatMap((a) => (a.task ? [[a.task.id, { ...a.task, from: a.inspectionId }] as const] : []))).values()];
  // Son denetimin kendi görevi o denetimde sınanmış değildir: denetim yeniden açılıp bitirilince bitiş anı ileri kayar.
  const tried = (t: (typeof tasks)[number]) => t.completedAt !== null && t.completedAt < last.at && t.from !== last.inspectionId;
  const failedFixes = tasks.filter(tried).length;
  const state: RepeatState = tasks.some((t) => !t.completedAt)
    ? 'OPEN'
    : tasks.some((t) => !tried(t))
      ? 'CHECKING'
      : failedFixes
        ? 'RETURNED'
        : 'NONE';
  return { streak: fails.length, since: fails[0].day, last: { inspectionId: last.inspectionId, day: last.day, note: last.note }, state, failedFixes };
}
