/** Müşterinin bu adisyonda kullanabileceği sadakat hakkı: kasiyer ödemeden önce görür, müşteri sormak zorunda kalmaz. */
import { useEffect, useState } from 'react';

import type { PosApi } from './posApi';

export interface Reward {
  /** Ödül ürünü; para puan, damga ve indirimde yoktur. */
  name?: string;
  /** Kuruş. */
  amount: number;
}

/** Bu alışverişin müşteriye kazandıracağı; kasiyer ödeme almadan söyleyebilir. */
export type NextReward =
  /** Kazanmak için adisyona eklenmesi gereken tutar (kuruş). */
  | { kind: 'MISSING'; type: 'POINTS' | 'STAMP'; amount: number }
  /** Alışverişten sonra hediyeye kalan damga; 0: hediyeyi kazanıyor. */
  | { kind: 'LEFT'; stamps: number };

export interface Hints { reward: Reward | null; next: NextReward | null }
const NONE: Hints = { reward: null, next: null };

interface Quote {
  earn?: { type?: string; missing?: number; left?: number } | null;
  remaining?: number;
  ticketId?: string;
  canPay?: boolean;
  suggestedAmount?: number;
  member?: { balance?: number } | null;
  rewards?: { name: string; amount: number; cost: number }[];
}

/** `GET /pos/tickets/:id/loyalty` yanıtından söylenecek hak. */
export function rewardOf(answer: unknown, ticketId: string): Reward | null {
  const q = answer && typeof answer === 'object' ? answer as Quote : null;
  if (!q || q.ticketId !== ticketId || q.canPay !== true) return null;
  if (q.rewards) {
    const first = q.rewards.find((r) => r.cost <= (q.member?.balance ?? 0));
    return first ? { name: first.name, amount: first.amount } : null;
  }
  return Number.isSafeInteger(q.suggestedAmount) && q.suggestedAmount! > 0 ? { amount: q.suggestedAmount! } : null;
}

/** Hediyeye bu kadar ya da daha az damga kalınca söylenir; uzak hedef kasiyeri oyalamasın. */
const NEAR_STAMPS = 2;

export function nextOf(answer: unknown, ticketId: string): NextReward | null {
  const q = answer && typeof answer === 'object' ? answer as Quote : null;
  const earn = q?.ticketId === ticketId ? q.earn : null;
  if (!earn || (earn.type !== 'POINTS' && earn.type !== 'STAMP')) return null;
  const { missing, left } = earn;
  // Yolun yarısı geçilmeden söylenmez: ilk ürün eklenirken kasiyeri oyalamasın.
  if (missing !== undefined) return Number.isSafeInteger(missing) && missing > 0 && missing <= (q!.remaining ?? 0) ? { kind: 'MISSING', type: earn.type, amount: missing } : null;
  return earn.type === 'STAMP' && Number.isSafeInteger(left) && left! >= 0 && left! <= NEAR_STAMPS ? { kind: 'LEFT', stamps: left! } : null;
}

/** Peş peşe eklenen ürünlerde her biri için ayrı istek gitmez. */
const SETTLE_MS = 600;

export function useReward(api: Pick<PosApi, 'loyaltyQuote'>, ticket: { id: string; customerLabel: string | null; version: number } | null,
  /** Bu kasada müşteri her yazıldığında artar. */ saved: number, settle = SETTLE_MS): Hints {
  const id = ticket?.id;
  const version = ticket?.version;
  const who = ticket ? `${ticket.id}|${ticket.customerLabel}|${saved}` : null;
  const [found, setFound] = useState<{ who: string; hints: Hints } | null>(null);
  useEffect(() => {
    if (!who || !id) return;
    let live = true;
    const say = (hints: Hints) => { if (live) setFound({ who, hints }); };
    const timer = setTimeout(() => { api.loyaltyQuote(id).then((q) => say({ reward: rewardOf(q, id), next: nextOf(q, id) }), () => say(NONE)); }, settle);
    return () => { live = false; clearTimeout(timer); };
  }, [api, who, id, version, settle]);
  return found && found.who === who ? found.hints : NONE;
}
