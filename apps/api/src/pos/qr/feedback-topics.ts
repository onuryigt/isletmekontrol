/**
 * Memnun kalmayan misafirlerin yazdıklarında tekrar eden konular. Yorumun sözcüklerine bakılır; övgü mü yergi mi
 * olduğu sözcükten değil, misafirin verdiği puandan anlaşılır, bu yüzden memnun kalanların yorumu hiç sayılmaz.
 */
import type { Prisma } from '@prisma/client';

import type { Tx } from '../../db/prisma.service';
import { foldTr } from '../../db/tr-search';

export const TOPICS = ['WAIT', 'COLD', 'TASTE', 'PRICE', 'PORTION', 'CLEAN', 'STAFF', 'WRONG', 'NOISE'] as const;
export type Topic = (typeof TOPICS)[number];
export interface FeedbackTopics { comments: number; topics: { key: Topic; count: number }[] }

/** Bir iki yorum tekrar sayılmaz. */
const MIN = 3;
export const UNHAPPY_STARS = 3;

/** Sade harfli, baştan sözcük sınırlı kalıplar: "geç geldi" aranır, "gece" ve "geçen" değil. */
const WORDS: Record<Topic, RegExp> = {
  WAIT: /\b(beklet|bekled(?!ig)|bekliyo|bekleme(?!d)|gecik|yavas|gec (gel|getir|cik|kal|servis)|cok gec\b|saat sonra|dakika sonra|wait(ed|ing)\b|slow\b|late\b)/,
  COLD: /(?<!\b(ortam|salon|mekan|iceri|icerisi|hava|klima|masa|teras) (cok )?)\b(soguk(?! (kahve|icecek|cay|su|meze|sandvic|bira))|sogumus|buz gibi|ilik gel|ilikti|cold\b(?! (drink|coffee|brew|beer)))/,
  TASTE: /\b(tadi|tatsiz|lezzet|tuzlu|tuzsuz|bayat|yanik|yanmis|cig\b|cigdi|kuruydu|agir yag|tasteless|salty|burnt|stale|bland)/,
  PRICE: /\b(pahali|fiyat|ucret|kazik|expensive|price|overpriced)/,
  PORTION: /\b(porsiyon|az geldi|doymad|portion)/,
  CLEAN: /\b(kirli(?!kaya)|pis\b|temiz|hijyen|sinek|bocek|sac cikti|kil cikti|dirty|hygien|filthy)/,
  STAFF: /\b(garson|personel|calisan(?!\w*saat)|servis|hizmet|ilgisiz|ilgilenme|kaba\b|kabaydi|saygisiz|guler yuz|waiter|waitress|staff|rude|service)/,
  WRONG: /\b(yanlis|eksik|unutul|unuttu|baska (urun|yemek|siparis)|wrong|missing|forgot)/,
  NOISE: /\b(gurultu|muzik|sesli|ses cok|noisy|loud|music)/,
};

export function topicsOf(comment: string | null | undefined): Topic[] {
  const text = foldTr(comment ?? '');
  return text ? TOPICS.filter((k) => WORDS[k].test(text)) : [];
}

interface Entry { stars: number | null; mood: string | null; recommend: boolean | null; comment: string | null }
/** Olumsuz görüş süzgecinden geniştir: üç yıldız da bir eksik olduğunu söyler. */
export const dissatisfied = (f: Entry) => (f.stars != null ? f.stars <= UNHAPPY_STARS : f.mood === 'BAD' || f.recommend === false);

type AnswersDb = Pick<Tx, 'posQrFeedbackAnswer'>;
/** Kendi formundaki yorum "soru: yanıt" diye saklanır; konu yalnız misafirin yanıtında aranır. */
export async function ownWords<T extends { id: string; formId: string | null; comment: string | null }>(tx: AnswersDb, where: Prisma.PosQrFeedbackWhereInput, rows: T[]): Promise<Map<string, T>> {
  const said = new Map<string, string[]>();
  if (rows.some((f) => f.formId)) for (const a of await tx.posQrFeedbackAnswer.findMany({ where: { textValue: { not: null }, feedback: where }, select: { feedbackId: true, textValue: true } })) said.set(a.feedbackId, [...(said.get(a.feedbackId) ?? []), a.textValue!]);
  return new Map(rows.map((f) => [f.id, said.has(f.id) ? { ...f, comment: said.get(f.id)!.join('\n') } : f]));
}

/** Üç yorumda geçen konu yoksa `null`. Bir yorum aynı konuda bir kez sayılır. */
export function feedbackTopics(rows: Entry[]): FeedbackTopics | null {
  const said = rows.filter((f) => f.comment?.trim() && dissatisfied(f)).map((f) => topicsOf(f.comment));
  const topics = TOPICS.map((key) => ({ key, count: said.filter((t) => t.includes(key)).length })).filter((t) => t.count >= MIN).sort((a, b) => b.count - a.count);
  return topics.length ? { comments: said.length, topics } : null;
}
