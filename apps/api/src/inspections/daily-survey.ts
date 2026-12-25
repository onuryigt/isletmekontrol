/**
 * Günlük anket (üstünlük turu, u-personel): saf kurallar.
 *
 * Soru bankasındaki evet/hayır sorularından kurulan "günlük anket" formunu
 * personel vardiya başında doldurur: her soruya bir dokunuş, kişi başına form
 * ve gün için tek yanıt. Yönetici tarih başına "evet" yüzdesini, soru başına
 * en çok "hayır" alanı ve yanıt vermeyeni görür.
 */
import { tmsg } from '../i18n/msg';

export interface SurveyAnswer {
  questionId: string;
  text: string;
  yes: boolean;
  /**
   * Sorunun gönderim anındaki puan ağırlığı (kapatma turu, P19). Eski
   * yanıtlarda yok; özet o zaman sorunun bugünkü ağırlığını, o da yoksa 1'i
   * kullanır.
   */
  weight?: number;
  /** Kişinin yazdığı gerekçe; yazmadıysa alan yoktur. */
  reason?: string;
}

/** Geçerli ağırlık: 1-100 arası tam sayı; değilse 1. */
export function weightOf(w: unknown): number {
  return typeof w === 'number' && Number.isFinite(w) && w >= 1 ? Math.min(100, Math.round(w)) : 1;
}

/** Ağırlığı olmayan yanıtlara sorunun bugünkü ağırlığını yazar. */
export function withWeights(answers: SurveyAnswer[], current: Map<string, number>): SurveyAnswer[] {
  return answers.map((a) => ({ ...a, weight: weightOf(a.weight ?? current.get(a.questionId)) }));
}

/** Ağırlıklı evet toplamı ve ağırlık toplamı. */
function weighted(answers: SurveyAnswer[]) {
  let yes = 0;
  let total = 0;
  for (const a of answers) {
    const w = weightOf(a.weight);
    total += w;
    if (a.yes) yes += w;
  }
  return { yes, total };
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
export function matchAnswers(questions: { id: string; text: string; weight?: number }[], answers: { questionId: string; yes: boolean; reason?: string | null }[]): SurveyAnswer[] | string {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  if (byId.size !== answers.length) return tmsg('Aynı soru iki kez yanıtlanmış.');
  const known = new Set(questions.map((q) => q.id));
  if (answers.some((a) => !known.has(a.questionId))) return tmsg('Ankette olmayan bir soru yanıtlanmış.');
  const missing = questions.filter((q) => !byId.has(q.id));
  if (missing.length) return tmsg('Bütün soruları yanıtlayın ({sayi} soru boş).', { sayi: missing.length });
  return questions.map((q) => {
    const a = byId.get(q.id)!;
    return { questionId: q.id, text: q.text, yes: a.yes, ...(q.weight !== undefined ? { weight: weightOf(q.weight) } : {}), ...(a.reason ? { reason: a.reason } : {}) };
  });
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
 * önce); kişi başına dönem yüzdesi. Her yüzde iki biçimde verilir: düz
 * (`yesPct`, her soru eşit) ve soru ağırlığıyla (`weightedYesPct`); soru
 * satırında dönemdeki ağırlık (`weight`) görünür.
 */
export function summarize(days: string[], rows: SummaryRow[]) {
  const perDay = days.map((day) => {
    const list = rows.filter((r) => r.day === day);
    const yes = list.reduce((s, r) => s + r.yesCount, 0);
    const total = list.reduce((s, r) => s + r.total, 0);
    const w = weighted(list.flatMap((r) => r.answers));
    return { day, responses: list.length, yesPct: pct(yes, total), weightedYesPct: pct(w.yes, w.total), noCount: total - yes };
  });
  const q = new Map<string, { questionId: string; text: string; weight: number; yes: number; no: number; reasonCount: number }>();
  for (const r of rows) {
    for (const a of r.answers) {
      const e = q.get(a.questionId) ?? { questionId: a.questionId, text: a.text, weight: weightOf(a.weight), yes: 0, no: 0, reasonCount: 0 };
      e.text = a.text;
      if (a.yes) e.yes++;
      else e.no++;
      if (a.reason) e.reasonCount++;
      q.set(a.questionId, e);
    }
  }
  // Satırlar yeniden eskiye gelir: ağırlık ilk görülen (en yeni) yanıttandır.
  const questions = [...q.values()].map((e) => ({ ...e, yesPct: pct(e.yes, e.yes + e.no) })).sort((a, b) => b.no - a.no || a.text.localeCompare(b.text, 'tr'));
  const p = new Map<string, { membershipId: string; personName: string; responses: number; yes: number; total: number; answers: SurveyAnswer[] }>();
  for (const r of rows) {
    const e = p.get(r.membershipId) ?? { membershipId: r.membershipId, personName: r.personName, responses: 0, yes: 0, total: 0, answers: [] };
    e.responses++;
    e.yes += r.yesCount;
    e.total += r.total;
    e.answers.push(...r.answers);
    p.set(r.membershipId, e);
  }
  const people = [...p.values()]
    .map((e) => {
      const w = weighted(e.answers);
      return { membershipId: e.membershipId, personName: e.personName, responses: e.responses, yesPct: pct(e.yes, e.total), weightedYesPct: pct(w.yes, w.total) };
    })
    .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
  const yes = rows.reduce((s, r) => s + r.yesCount, 0);
  const total = rows.reduce((s, r) => s + r.total, 0);
  const w = weighted(rows.flatMap((r) => r.answers));
  return { days: perDay, questions, people, totals: { responses: rows.length, yesPct: pct(yes, total), weightedYesPct: pct(w.yes, w.total) } };
}
