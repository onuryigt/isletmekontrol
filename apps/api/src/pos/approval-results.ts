/** Onay kurallarının sonucu: kural kaç kez sordu, kaçı geri çevrildi, kasa ne kadar bekledi; hepsi onaylanan küçük tutarlar için eşik önerisi. */
import type { Tx } from '../db/prisma.service';
import { median, storedActionsOf } from './approvals';
import { APPROVAL_ACTIONS } from './ops-policy';

/** Öneri için en az soru ve eşiğin kaldıracağı en az pay. */
const MIN_ASKS = 20, SHARE = 0.5;
/** İsteklerin bundan büyük payı tek kişidense öneri yok: çok istek açan kişi tam da denetlenmesi gerekendir. İki kasiyerli yerde biri hep yarıyı geçer, o yüzden üçte iki. */
const ONE_PERSON = 2 / 3;
/** Parası müşteriye dönen ya da silinen işlemde eşik yükseltmek önerilmez. */
const NO_ADVICE = new Set(['REFUND', 'PAYMENT_DELETE', 'PAYMENT_EDIT', 'REOPEN']);
/** Önerilen eşikler (kuruş). */
const STEPS = [25, 50, 75, 100, 150, 200, 250, 300, 400, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000].map((x) => x * 100);

export interface Ask {
  action: string; amount: number; outcome: 'APPROVED' | 'REFUSED' | 'UNANSWERED';
  /** Yalnız tutar kuralı yüzünden soruldu; eşik yükselirse sorulmaz. */
  ruleOnly: boolean;
  /** Uzaktan soruldu: geri çevrilen istek de kayıtlıdır. Kasada PIN girmeyen müdürün "hayır"ı hiçbir yere yazılmaz. */
  remote: boolean;
  by: string | null;
  /** Şubesi düzenlenen kuralı kullanıyor ve kural o günden beri değişmedi. */
  tunable: boolean;
  ms: number | null;
}
export interface AskResult {
  action: string; count: number; approved: number; refused: number; unanswered: number; medianSeconds: number | null;
  /** `threshold` olsaydı sorulmayacak istek sayısı ve toplamı; hepsi onaylanmıştı. */
  suggest: { threshold: number; count: number; amount: number } | null;
}

/** Saf hesap. `thresholds`: açık kuralların düzenlenen kapsamdaki eşiği. */
export function askResults(asks: Ask[], thresholds: Record<string, number | undefined>): AskResult[] {
  return APPROVAL_ACTIONS.flatMap((action) => {
    const mine = asks.filter((a) => a.action === action);
    if (!mine.length) return [];
    const n = (o: Ask['outcome']) => mine.filter((a) => a.outcome === o).length;
    const ms = median(mine.flatMap((a) => (a.ms === null ? [] : [a.ms])));
    return [{ action, count: mine.length, approved: n('APPROVED'), refused: n('REFUSED'), unanswered: n('UNANSWERED'), medianSeconds: ms === null ? null : Math.round(ms / 1000), suggest: suggest(action, mine, thresholds[action]) }];
  });
}

function suggest(action: string, mine: Ask[], current: number | undefined): AskResult['suggest'] {
  if (current === undefined || NO_ADVICE.has(action)) return null;
  const asks = mine.filter((a) => a.remote && a.tunable && a.ruleOnly && a.amount >= current);
  if (asks.length < MIN_ASKS) return null;
  const people = new Map<string | null, number>();
  for (const a of asks) people.set(a.by, (people.get(a.by) ?? 0) + 1);
  if (Math.max(...people.values()) > ONE_PERSON * asks.length) return null;
  const below = (t: number) => asks.filter((a) => a.amount < t);
  const threshold = STEPS.find((t) => t > current && below(t).length >= SHARE * asks.length);
  // Başka nedenle sorulup geri çevrilen küçük istek de o tutarda denetimin işe yaradığını gösterir.
  if (!threshold || mine.some((a) => a.outcome !== 'APPROVED' && a.amount < threshold && a.amount >= current)) return null;
  const gone = below(threshold);
  return { threshold, count: gone.length, amount: gone.reduce((s, a) => s + a.amount, 0) };
}

/** Şubelerde `from`'dan beri sorulan onaylar. Onaylananlar onay kaydından, ötekiler uzaktan taleplerden gelir; PIN girilmeden vazgeçilen istek kaydedilmez. */
export async function asksSince(tx: Tx, businessId: string, branchIds: string[], from: Date, tunable: (action: string, branchId: string, at: Date) => boolean): Promise<Ask[]> {
  const ruleAction = new Map(APPROVAL_ACTIONS.flatMap((a) => storedActionsOf(a).map((x) => [x, a] as const)));
  const branchId = { in: branchIds }, createdAt = { gte: from };
  const [done, open] = await Promise.all([
    tx.posApproval.findMany({ where: { businessId, branchId, createdAt, status: 'APPROVED' }, select: { action: true, amount: true, reasons: true, branchId: true, decisionMs: true, method: true, createdAt: true, requestedAt: true, requestedByMembershipId: true } }),
    tx.posApprovalRequest.findMany({ where: { branchId, createdAt, decision: { in: ['REJECTED', 'EXPIRED'] } }, select: { action: true, amount: true, decision: true, snapshot: true, branchId: true, requesterId: true, createdAt: true, decidedAt: true } }),
  ]);
  const ask = (r: { action: string; amount: number; branchId: string }, at: Date, remote: boolean, by: string | null, reasons: unknown, outcome: Ask['outcome'], ms: number | null): Ask[] => {
    const action = ruleAction.get(r.action);
    return action ? [{ action, amount: r.amount, outcome, ruleOnly: Array.isArray(reasons) && reasons.length === 1 && reasons[0] === 'RULE', remote, by, tunable: tunable(action, r.branchId, at), ms }] : [];
  };
  return [
    ...done.flatMap((r) => ask(r, r.requestedAt ?? r.createdAt, r.method === 'REMOTE', r.requestedByMembershipId, r.reasons, 'APPROVED', r.decisionMs)),
    ...open.flatMap((r) => ask(r, r.createdAt, true, r.requesterId, (r.snapshot as { reasons?: unknown } | null)?.reasons, r.decision === 'REJECTED' ? 'REFUSED' : 'UNANSWERED', r.decision === 'REJECTED' && r.decidedAt ? r.decidedAt.getTime() - r.createdAt.getTime() : null)),
  ];
}
