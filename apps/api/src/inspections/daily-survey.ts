/**
 * Günlük anket (üstünlük turu, u-personel): saf kurallar.
 *
 * Soru bankasındaki evet/hayır sorularından kurulan "günlük anket" formunu
 * personel vardiya başında doldurur: her soruya bir dokunuş, kişi başına form
 * ve gün için tek yanıt. Yönetici tarih başına "evet" yüzdesini, soru başına
 * en çok "hayır" alanı ve yanıt vermeyeni görür.
 */

export interface SurveyAnswer {
  questionId: string;
  text: string;
  yes: boolean;
}

export const MAX_SUMMARY_DAYS = 92;

/** Yüzde (bir ondalık); payda yoksa null. */
export function pct(yes: number, total: number): number | null {
  return total > 0 ? Math.round((yes / total) * 1000) / 10 : null;
}

/**
 * Yanıtları sorularla eşler: her etkin soru tam bir kez yanıtlanmalı, fazlası
 * kabul edilmez. Hata metni ya da eşleşmiş yanıt listesi döner.
 */
export function matchAnswers(questions: { id: string; text: string }[], answers: { questionId: string; yes: boolean }[]): SurveyAnswer[] | string {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  if (byId.size !== answers.length) return 'Aynı soru iki kez yanıtlanmış.';
  const known = new Set(questions.map((q) => q.id));
  if (answers.some((a) => !known.has(a.questionId))) return 'Ankette olmayan bir soru yanıtlanmış.';
  const missing = questions.filter((q) => !byId.has(q.id));
  if (missing.length) return `Bütün soruları yanıtlayın (${missing.length} soru boş).`;
  return questions.map((q) => ({ questionId: q.id, text: q.text, yes: byId.get(q.id)!.yes }));
}

/** Gün listesi (dahil): from..to, YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export interface SummaryRow {
  day: string;
  membershipId: string;
  personName: string;
  branchId: string;
  answers: SurveyAnswer[];
  yesCount: number;
  total: number;
}

/**
 * Tarih başına özet: yanıt sayısı ve evet yüzdesi (bütün yanıtların bütün
 * soruları); soru başına evet yüzdesi ve "hayır" sayısı (en çok hayır alan
 * önce); kişi başına dönem yüzdesi.
 */
export function summarize(days: string[], rows: SummaryRow[]) {
  const perDay = days.map((day) => {
    const list = rows.filter((r) => r.day === day);
    const yes = list.reduce((s, r) => s + r.yesCount, 0);
    const total = list.reduce((s, r) => s + r.total, 0);
    return { day, responses: list.length, yesPct: pct(yes, total), noCount: total - yes };
  });
  const q = new Map<string, { questionId: string; text: string; yes: number; no: number }>();
  for (const r of rows) {
    for (const a of r.answers) {
      const e = q.get(a.questionId) ?? { questionId: a.questionId, text: a.text, yes: 0, no: 0 };
      e.text = a.text;
      if (a.yes) e.yes++;
      else e.no++;
      q.set(a.questionId, e);
    }
  }
  const questions = [...q.values()].map((e) => ({ ...e, yesPct: pct(e.yes, e.yes + e.no) })).sort((a, b) => b.no - a.no || a.text.localeCompare(b.text, 'tr'));
  const p = new Map<string, { membershipId: string; personName: string; responses: number; yes: number; total: number }>();
  for (const r of rows) {
    const e = p.get(r.membershipId) ?? { membershipId: r.membershipId, personName: r.personName, responses: 0, yes: 0, total: 0 };
    e.responses++;
    e.yes += r.yesCount;
    e.total += r.total;
    p.set(r.membershipId, e);
  }
  const people = [...p.values()].map((e) => ({ membershipId: e.membershipId, personName: e.personName, responses: e.responses, yesPct: pct(e.yes, e.total) })).sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
  const yes = rows.reduce((s, r) => s + r.yesCount, 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  return { days: perDay, questions, people, totals: { responses: rows.length, yesPct: pct(yes, total) } };
}
