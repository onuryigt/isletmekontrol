import type { DiscountType, Ticket, TicketChildLine, TicketCommand } from '../../../lib/pos';
import type { ViewLine } from '../ticketModel';

/** Kesintide kuyruğa yazılan para işlemi. `offlineAmount` yoksa komut çevrimiçidir, sonucunu sunucu söyler. */
export type MoneyCommand = Extract<TicketCommand, { type: 'TREAT' | 'VOID_LINE' | 'WASTE_LINE' | 'DISCOUNT'; lineIds?: undefined }> & { offlineAmount: number };

/** Tanımlı indirimin işlem anındaki kuralı. Yalnız bu cihazdaki görüntü içindir, sunucuya gitmez. */
export interface DiscountRule {
  type: DiscountType;
  value: number;
  maxAmount?: number | null;
  name: string | null;
}

const TYPES = ['TREAT', 'VOID_LINE', 'WASTE_LINE', 'DISCOUNT'];

/** Kesintide kuyruğa yazılabilen işlem türleri. */
export const isMoneyType = (type: string) => TYPES.includes(type);

export function isMoneyCommand(cmd: { type: string } | null | undefined): cmd is MoneyCommand {
  return !!cmd && TYPES.includes(cmd.type) && !('lineIds' in cmd && cmd.lineIds) &&
    'offlineAmount' in cmd && Number.isSafeInteger(cmd.offlineAmount) && (cmd.offlineAmount as number) >= 0;
}

const roundQty = (n: number) => Math.round(n * 1000) / 1000;
const copyChildren = (rows: readonly TicketChildLine[] | undefined, opId: string): TicketChildLine[] =>
  (rows ?? []).map(c => ({ ...c, id: `${c.id}:${opId}`, children: copyChildren(c.children, opId) }));

/** Komutun satırlara etkisi, sunucudaki gibi: bölünen parça yeni kimlik alır, kalan satır kimliğini korur.
 * Yerel bilgiyle kesin hesaplanamıyorsa null. */
export function applyMoneyCommand(base: Ticket, lines: readonly ViewLine[], cmd: MoneyCommand, opId: string,
  rule: DiscountRule | undefined, scale: (line: ViewLine, quantity: number) => ViewLine,
  mark: Pick<ViewLine, 'pending' | 'queued'>): { base: Ticket; lines: ViewLine[] } | null {
  const reason = cmd.reason ?? null;
  if (cmd.type === 'DISCOUNT') {
    const picked = cmd.discountId ? rule
      : cmd.discountType && cmd.discountValue ? { type: cmd.discountType, value: cmd.discountValue, maxAmount: null, name: null } : undefined;
    if (!picked || cmd.addDiscount) return null;
    // `maxAmount` hep yazılır: boş bırakılırsa tavan bilinmiyor sayılır.
    const discount = { type: picked.type, value: picked.value, maxAmount: picked.type === 'PERCENT' ? picked.maxAmount ?? null : null,
      name: picked.name, reason: reason ?? picked.name, byName: null, discountId: cmd.discountId ?? null, amount: cmd.offlineAmount };
    if (!cmd.lineId) return { base: { ...base, discount, discounts: undefined }, lines: [...lines] };
    const target = lines.find(l => l.id === cmd.lineId);
    if (!target || target.treat) return null;
    return { base, lines: lines.map(l => l === target ? { ...l, ...mark, discount } : l) };
  }
  const line = lines.find(l => l.id === cmd.lineId);
  const quantity = cmd.quantity ?? line?.quantity ?? 0;
  if (!line || !(quantity > 0) || quantity > line.quantity || (cmd.type === 'TREAT' && line.treat)) return null;
  const partial = quantity < line.quantity;
  // Tutar indirimi ve kampanya payı bölünürken kuruş dağıtımını yalnız sunucu bilir.
  if (partial && line.discount) return null;
  const rest = partial ? [{ ...scale(line, roundQty(line.quantity - quantity)), ...mark }] : [];
  if (cmd.type !== 'TREAT') return { base, lines: lines.flatMap(l => l === line ? rest : [l]) };
  const treated: ViewLine = {
    ...(partial ? { ...scale(line, quantity), id: `tmp-${opId}`, children: copyChildren(scale(line, quantity).children, opId), mergedAdds: undefined } : line),
    ...mark, treat: { reason, note: cmd.reasonNote ?? null, byName: null }, discount: null, promo: null,
  };
  return { base, lines: lines.flatMap(l => l === line ? [...rest, treated] : [l]) };
}
