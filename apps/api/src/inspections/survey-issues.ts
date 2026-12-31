/**
 * Günlük ankette tekrar eden sorunlar: aynı şubede aynı soruya günlerdir
 * "Hayır" denmesi. Yanıtlanmayan gün sayılmaz; vardiyası olmayan gün sorunu
 * ne uzatır ne kapatır.
 */
export const ISSUE_DAYS = 35;
/** Aralıklı tekrar bu kadar günde en az iki kez olmalı. */
const RECENT_DAYS = 14;

export type IssueState =
  /** Görev bitti ama yine "Hayır". */
  | 'RETURNED'
  | 'REPEATING'
  /** Sürüyor, görevi açık. */
  | 'TASKED'
  /** Görevi açık ama son yanıtlar "Evet": görev kapatılabilir. */
  | 'CLEARED'
  /** Görev bitti, sonrasında henüz yanıt yok. */
  | 'CHECKING'
  | 'FIXED';
const ORDER: IssueState[] = ['RETURNED', 'REPEATING', 'TASKED', 'CLEARED', 'CHECKING', 'FIXED'];

export interface IssueAnswer {
  day: string;
  at: Date;
  membershipId: string;
  personName: string;
  yes: boolean;
  reason?: string;
}
export interface IssueTask {
  createdAt: Date;
  completedAt: Date | null;
  done: boolean;
}
export interface SurveyIssue {
  state: IssueState;
  /** Son yanıttan geriye, "Hayır" içeren ardışık yanıtlanmış gün. */
  streak: number;
  /** Dönemde "Hayır" denen gün ve yanıtlanan gün. */
  noDays: number;
  answeredDays: number;
  /** Ardışık günlerin ilki; ardışık yoksa null. */
  since: string | null;
  lastDay: string;
  lastNo: number;
  lastYes: number;
  /** Ardışık günlerde "Hayır" diyen tek kişi, başkası "Evet" derken. */
  onlyPerson: string | null;
  reasons: { day: string; personName: string; reason: string }[];
  /** Görev bittikten sonra yanıtlanan ve "Hayır" denen gün. */
  after: { days: number; noDays: number } | null;
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Tek şube ve tek soru. `task`: bu soru için açık olan, yoksa son bitirilen görev. Söylenecek bir şey yoksa null. */
export function surveyIssue(answers: IssueAnswer[], task: IssueTask | null, today: string): SurveyIssue | null {
  if (!answers.length) return null;
  const byDay = new Map<string, IssueAnswer[]>();
  for (const a of answers) (byDay.get(a.day) ?? byDay.set(a.day, []).get(a.day)!).push(a);
  const days = [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const no = (list: IssueAnswer[]) => list.filter((a) => !a.yes);
  const firstYes = days.findIndex(([, l]) => !no(l).length);
  const run = firstYes < 0 ? days : days.slice(0, firstYes);
  const bad = days.filter(([, l]) => no(l).length);
  const repeating = run.length >= 2 || (run.length === 1 && bad.filter(([d]) => d > addDays(today, -RECENT_DAYS)).length >= 2);

  // Görevin bittiği gün sabah verilen yanıt işten öncedir: gün değil, an kıyaslanır.
  const doneAt = task?.done ? (task.completedAt ?? task.createdAt) : null;
  const later = doneAt ? days.map(([d, l]) => [d, l.filter((a) => a.at > doneAt)] as const).filter(([, l]) => l.length) : [];
  const after = doneAt ? { days: later.length, noDays: later.filter(([, l]) => no(l).length).length } : null;

  let state: IssueState;
  if (task && !task.done) state = run.length ? 'TASKED' : 'CLEARED';
  else if (doneAt && later.length && no(later[0][1]).length) state = 'RETURNED';
  // Görevden sonra kimse yanıtlamadıysa ne kadar geçerse geçsin sonuç bilinmez.
  else if (doneAt && !later.length) state = 'CHECKING';
  // Son yanıt "Evet": sorun bitti. Bittiği günün sabahındaki "Hayır" onu yeniden açmaz.
  else if (doneAt) {
    if (doneAt.toISOString().slice(0, 10) <= addDays(today, -RECENT_DAYS)) return null;
    state = 'FIXED';
  }
  else if (repeating) state = 'REPEATING';
  else return null;

  const noes = run.flatMap(([, l]) => no(l));
  const who = new Map(noes.map((a) => [a.membershipId, a.personName]));
  const others = run.some(([, l]) => l.some((a) => a.yes && !who.has(a.membershipId)));
  const seen = new Set<string>();
  const reasons = bad
    .flatMap(([, l]) => no(l).sort((a, b) => b.at.getTime() - a.at.getTime()))
    .filter((a) => {
      const key = a.reason?.toLocaleLowerCase('tr');
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3)
    .map((a) => ({ day: a.day, personName: a.personName, reason: a.reason! }));
  const last = days[0][1];
  return {
    state,
    streak: run.length,
    noDays: bad.length,
    answeredDays: days.length,
    since: run.length ? run[run.length - 1][0] : null,
    lastDay: days[0][0],
    lastNo: no(last).length,
    lastYes: last.length - no(last).length,
    onlyPerson: who.size === 1 && others ? [...who.values()][0] : null,
    reasons,
    after,
  };
}

/** Önce karar isteyen, sonra uzun süren, sonra ağır soru. */
export function sortIssues<T extends SurveyIssue & { weight: number; text: string }>(items: T[]): T[] {
  return items.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.streak - a.streak || b.weight - a.weight || b.noDays - a.noDays || a.text.localeCompare(b.text, 'tr'));
}
