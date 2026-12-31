/** Misafirin sepeti otomatik bir kampanyanın alt sınırına yakınsa ne kadar eksik kaldığı ve ne kazanacağı. */
import { applyPromotions, type PromoContext, type PromoLine, type PromotionDef } from '../promotions';

export interface NextOffer {
  /** İndirimin başlaması için sepete eklenmesi gereken tutar. */
  missing: number;
  /** Şimdiki indirimin üstüne en az bu kadar. Eklenen ürün indirimi küçültebiliyorsa yazılmaz. */
  gain?: number;
}

/** Sepet büyüdükçe indirimi küçülmeyen etkiler. Ötekilerde ucuz bir ürün eklemek indirimi düşürebilir. */
const GROWS = ['PERCENT', 'AMOUNT', 'FIXED_PRICE'];

export function nextOffer(promos: PromotionDef[], lines: PromoLine[], ctx: PromoContext, /** Müşteriye gizlenen kampanyalar: hesaba girer, sınırı duyurulmaz. */ secret: ReadonlySet<string> = new Set()): NextOffer | null {
  const subtotal = lines.reduce((n, l) => n + l.gross, 0);
  const auto = promos.filter((p) => p.active && (p.applyMode ?? 'AUTO') === 'AUTO');
  const discount = (list: PromotionDef[]) => {
    const r = applyPromotions(list, lines, ctx);
    return [...r.lines.values()].reduce((n, l) => n + l.amount, r.ticket.amount);
  };
  // Sepetin iki katını isteyen teklif yol göstermez.
  const limits = [...new Set(auto.flatMap((p) => (!secret.has(p.id) && p.minSubtotal && p.minSubtotal > subtotal && p.minSubtotal <= subtotal * 2 ? [p.minSubtotal] : [])))].sort((a, b) => a - b);
  if (!limits.length) return null;
  const now = discount(promos);
  for (const limit of limits) {
    // Motor aynı kalır; yalnız bu tutarda aşılacak sınırlar kalkmış sayılır.
    const gain = discount(promos.map((p) => (p.minSubtotal && p.minSubtotal <= limit ? { ...p, minSubtotal: null } : p))) - now;
    if (gain > 0) return { missing: limit - subtotal, ...(auto.every((p) => GROWS.includes(p.effectType)) ? { gain } : {}) };
  }
  return null;
}
