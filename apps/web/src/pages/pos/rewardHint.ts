/** Müşterinin bu adisyonda kullanabileceği sadakat hakkı: kasiyer ödemeden önce görür, müşteri sormak zorunda kalmaz. */
import { useEffect, useState } from 'react';

import type { PosApi } from './posApi';

export interface Reward {
  /** Ödül ürünü; para puan, damga ve indirimde yoktur. */
  name?: string;
  /** Kuruş. */
  amount: number;
}

interface Quote {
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

/** Peş peşe eklenen ürünlerde her biri için ayrı istek gitmez. */
const SETTLE_MS = 600;

export function useReward(api: Pick<PosApi, 'loyaltyQuote'>, ticket: { id: string; customerLabel: string | null; version: number } | null,
  /** Bu kasada müşteri her yazıldığında artar. */ saved: number, settle = SETTLE_MS): Reward | null {
  const id = ticket?.id;
  const version = ticket?.version;
  const who = ticket ? `${ticket.id}|${ticket.customerLabel}|${saved}` : null;
  const [found, setFound] = useState<{ who: string; reward: Reward | null } | null>(null);
  useEffect(() => {
    if (!who || !id) return;
    let live = true;
    const say = (reward: Reward | null) => { if (live) setFound({ who, reward }); };
    const timer = setTimeout(() => { api.loyaltyQuote(id).then((q) => say(rewardOf(q, id)), () => say(null)); }, settle);
    return () => { live = false; clearTimeout(timer); };
  }, [api, who, id, version, settle]);
  return found && found.who === who ? found.reward : null;
}
