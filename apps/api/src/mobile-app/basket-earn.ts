/** Üyenin sepeti teslim alınıp ödenince ne kazandıracağı (docs/sozlesme/uygulama-kazanim.md). */
import type { LoyaltyMember } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { earnFor, type ProgramType, qualifies } from '../loyalty/loyalty';
import { pooled, programAt } from '../loyalty/loyalty-pool';
import { scopeAt, scopeTest } from '../loyalty/loyalty-scope';
import { withTier } from '../loyalty/loyalty-tiers';
import { productRules } from '../pos/loyalty-products';

export interface BasketEarn {
  type: 'POINTS' | 'STAMP';
  /** Kazanılacak puan (kuruş) ya da damga. */
  points: number;
  /** Damgada: bu siparişten sonra ödüle kalan damga; 0: ödül kazanıldı. */
  left?: number;
  /** En az harcamaya kalan tutar; bu kadar daha eklenmezse kazanılmaz. */
  missing?: number;
}

/** `total`: satışın yazacağı tutar, eve serviste teslimat ücretiyle. Kural, satış kancasının ve kapanışın kullandığıyla aynıdır. Söz verilemeyecek durumda null döner. */
export async function basketEarn(tx: Tx, member: LoyaltyMember, branchId: string, lines: { menuItemId: string; quantity: number; net: number }[], total: number, /** Kazandıran ürün seçiminin geçerli olduğu an; adisyonda açılışı. */ at?: Date): Promise<BasketEarn | null> {
  if (member.frozenAt || member.archivedAt || total <= 0) return null;
  const program = await programAt(tx, member.businessId, branchId);
  if (!program?.active || program.type === 'DISCOUNT') return null;
  const tiered = await withTier(tx, program, member.id);
  const rules = { ...tiered, type: tiered.type as ProgramType };
  const type = rules.type as BasketEarn['type'];
  const products = type === 'POINTS' ? await productRules(tx, member.businessId) : null;
  // Eklemek de kazandırmıyorsa (kademenin oranı sıfır) eksik tutar söylenmez.
  const short = (amount: number): BasketEarn | null => (earnFor(rules, rules.minSpend) > 0 ? { type, points: 0, missing: rules.minSpend - amount } : null);
  let points: number;
  if (products) {
    const rate = new Map(products.earn.map((r) => [r.itemId, r.points]));
    points = lines.reduce((a, l) => a + (l.net > 0 ? Math.floor(((rate.get(l.menuItemId) ?? 0) * Math.round(l.quantity * 1000)) / 1000) : 0), 0);
  } else {
    const { earn } = await scopeAt(tx, member.businessId, at);
    const inside = await scopeTest(tx, member.businessId, earn, lines.map((l) => l.menuItemId));
    const amount = earn ? Math.min(total, lines.reduce((a, l) => a + (inside(l.menuItemId) ? l.net : 0), 0)) : total;
    // Yalnız seçilen ürünler kazandırıyorsa eksik tutar söylenmez: başka ürün eklemek kazandırmaz.
    if (amount <= 0 || (earn && !qualifies(rules, amount))) return null;
    if (!qualifies(rules, amount)) return short(amount);
    points = earnFor(rules, amount);
  }
  if (!qualifies(rules, total)) return points > 0 ? { type, points: 0, missing: rules.minSpend - total } : null;
  if (points <= 0) return null;
  if (type === 'POINTS') return { type, points };
  const { balance } = await pooled(tx, member, program.programBranchId);
  // Eksi bakiye de sayılır: önce açık kapanır.
  const after = balance + points;
  const need = rules.stampThreshold;
  return { type, points, ...(need > 0 ? { left: after > 0 && after % need === 0 ? 0 : need - (after > 0 ? after % need : after) } : {}) };
}
