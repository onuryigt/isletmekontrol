/**
 * Ürün talebi satırlarının toplanması (saf hesap): aynı ürün farklı birimle
 * istenmişse birleştirmede ve sevkte tek satır olur.
 */
import { Dec, dec, roundQty, ZERO } from './stock';
import type { UnitRow } from './stock-common';

type Units = ReadonlyMap<string, Pick<UnitRow, 'family' | 'ratio'>>;

/**
 * Aynı ürünün miktarlarını tek birimde toplar: 500 g + 1 kg = 1,5 kg. Birim,
 * satırlarda geçen en büyük birimdir; toplam o birimde yuvarlanacaksa bir
 * küçüğü denenir. Hiçbirinde tam yazılamıyorsa boş döner.
 */
export function sumInOneUnit(parts: readonly { unitId: string; quantity: Dec }[], units: Units): { unitId: string; quantity: Dec } | null {
  const ids = [...new Set(parts.map((p) => p.unitId))];
  if (ids.length === 1) return { unitId: ids[0], quantity: parts.reduce((s, p) => s.plus(p.quantity), ZERO) };
  const own = ids.map((id) => ({ id, unit: units.get(id) }));
  if (own.some((u) => !u.unit || u.unit.family !== own[0].unit!.family)) return null;
  const inBase = parts.reduce((s, p) => s.plus(p.quantity.mul(dec(units.get(p.unitId)!.ratio))), ZERO);
  for (const { id, unit } of own.sort((a, b) => dec(b.unit!.ratio).cmp(dec(a.unit!.ratio)))) {
    const total = roundQty(inBase.div(dec(unit!.ratio)));
    if (total.mul(dec(unit!.ratio)).eq(inBase)) return { unitId: id, quantity: total };
  }
  return null;
}

/** Aynı ürünün (ve elle seçilen partinin) miktarları tek satırda toplanır; birimleri tek birime tam çevrilemiyorsa birim başına satır kalır. */
export function combineLines(parts: readonly { productId: string; unitId: string; quantity: Dec; lotId?: string | null; note?: string | null }[], units: Units) {
  const groups = new Map<string, { productId: string; unitId: string; quantity: Dec; lotId?: string | null; note?: string | null }[]>();
  for (const p of parts) groups.set(`${p.productId}:${p.lotId ?? ''}`, [...(groups.get(`${p.productId}:${p.lotId ?? ''}`) ?? []), p]);
  return [...groups.values()].flatMap((group) => {
    const line = (sum: { unitId: string; quantity: Dec }, of: typeof group) => ({ productId: group[0].productId, lotId: group[0].lotId ?? null, ...sum, notes: of.map((p) => p.note).filter((n): n is string => !!n) });
    const one = sumInOneUnit(group, units);
    if (one) return [line(one, group)];
    return [...new Set(group.map((p) => p.unitId))].map((unitId) => {
      const same = group.filter((p) => p.unitId === unitId);
      return line(sumInOneUnit(same, units)!, same);
    });
  });
}
