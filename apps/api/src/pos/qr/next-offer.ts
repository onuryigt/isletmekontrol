/** Misafirin sepeti otomatik bir kampanyanın alt sınırına yakınsa ne kadar eksik kaldığı ve ne kazanacağı. */
import { activeAt, applyPromotions, conditionsOf, isPersonal, type PromoContext, type PromoLine, type PromotionDef } from '../promotions';

export interface NextOffer {
  /** İndirimin başlaması için sepete eklenmesi gereken tutar. */
  missing: number;
  /** Şimdiki indirimin üstüne en az bu kadar. Eklenen ürün indirimi küçültebiliyorsa yazılmaz. */
  gain?: number;
}

/** Sepet büyüdükçe indirimi küçülmeyen etkiler. Ötekilerde ucuz bir ürün eklemek indirimi düşürebilir. */
const GROWS = ['PERCENT', 'AMOUNT', 'FIXED_PRICE'];

/** Bu misafirin sepetinde uygulanabilecek mi. Kullanım hakkına bakılmaz: hakkı dolmuş kampanya yalnız fazladan temkin getirir. */
const possible = (p: PromotionDef, ctx: PromoContext) =>
  p.active && (p.applyMode ?? 'AUTO') === 'AUTO' && (!p.branchIds.length || p.branchIds.includes(ctx.branchId)) && (!p.orderTypes.length || p.orderTypes.includes(ctx.orderType))
  && activeAt(p, ctx.now, ctx.timezone) && ((!p.requireCustomer && !isPersonal(p)) || ctx.hasCustomer) && (!p.memberIds?.length || p.memberIds.includes(ctx.memberId ?? ''));

export function nextOffer(promos: PromotionDef[], lines: PromoLine[], ctx: PromoContext, /** Müşteriye gizlenen kampanyalar: hesaba girer, sınırı duyurulmaz. */ secret: ReadonlySet<string> = new Set()): NextOffer | null {
  const subtotal = lines.reduce((n, l) => n + l.gross, 0);
  const auto = promos.filter((p) => possible(p, ctx));
  const run = (list: PromotionDef[]) => {
    const r = applyPromotions(list, lines, ctx);
    return { amount: [...r.lines.values()].reduce((n, l) => n + l.amount, r.ticket.amount), applied: new Set(r.notes.filter((n) => n.applied).map((n) => n.promotionId)) };
  };
  /** Motor aynı kalır; yalnız bu tutarda aşılacak sınırlar kalkmış sayılır. */
  const at = (limit: number) => run(promos.map((p) => (p.minSubtotal && p.minSubtotal <= limit ? { ...p, minSubtotal: null } : p)));
  const above = [...new Set(auto.flatMap((p) => (p.minSubtotal && p.minSubtotal > subtotal ? [p.minSubtotal] : [])))].sort((a, b) => a - b);
  // Sepetin iki katını isteyen teklif yol göstermez.
  const limits = above.filter((limit) => limit <= subtotal * 2 && auto.some((p) => p.minSubtotal === limit && !secret.has(p.id)));
  if (!limits.length) return null;
  const now = run(promos).amount;
  for (const limit of limits) {
    const { amount, applied } = at(limit);
    const gain = amount - now;
    if (gain <= 0) continue;
    // Misafir eksikten fazlasını ekleyebilir: daha yüksek bir sınırın kampanyası bunun yerine geçip az verebilir.
    const later = above.filter((x) => x > limit).map((x) => at(x).amount - now);
    if (later.some((x) => x <= 0)) continue;
    const known = later.every((x) => x >= gain) && auto.every((p) => GROWS.includes(p.effectType)) && !auto.some((p) => !applied.has(p.id) && waits(p, lines));
    return { missing: limit - subtotal, ...(known ? { gain } : {}) };
  }
  return null;
}

/** Yeni bir ürün bu kampanyayı devreye sokup şimdiki kalemlerin indiriminin yerine geçebilir mi. */
function waits(p: PromotionDef, lines: PromoLine[]): boolean {
  if (p.triggerItemIds.length || p.triggerCategoryIds.length || conditionsOf(p).length) return true;
  const scoped = p.itemIds.length > 0 || p.categoryIds.length > 0;
  return p.scope === 'TICKET' && scoped && !lines.some((l) => p.itemIds.includes(l.menuItemId ?? '') || p.categoryIds.includes(l.categoryId ?? ''));
}
