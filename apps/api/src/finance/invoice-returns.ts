/**
 * Asıl faturadan iade: saf hesap. Veritabanına dokunmaz.
 *
 * İadenin tutarları yeniden fiyatlanmaz; asıl kalemin tutarlarının iade edilen
 * miktara düşen payıdır. Kalemin son parçası kalanın tamamını alır: parça parça
 * iadelerin toplamı asıl faturayla kuruşu kuruşuna tutar, onu hiç aşmaz.
 * Onaylanmamış iade de kalanı ayırır; yoksa iki taslak aynı malı geri gönderirdi.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { MAX_ROUNDING, roundDiv, VatBucket } from './ledger';

const PARTS = ['gross', 'discount', 'discountShare', 'otv', 'base', 'vat', 'withheld'] as const;
export type LineAmounts = Record<(typeof PARTS)[number], number>;
/** Karşı tarafa ödenen (iadede geri alınan) tutar: tevkif edilen KDV hariç. */
export const payableOf = (a: Pick<LineAmounts, 'base' | 'vat' | 'withheld'>) => a.base + a.vat - a.withheld;

export interface ReturnSource {
  shipping: number;
  shippingVat: number;
  shippingVatRate: number;
  rounding: number;
  grandTotal: number;
  lines: (LineAmounts & { id: string; quantity: number; vatRate: number; productName?: string; unit?: string })[];
}

/** Asıl faturaya bağlı, iptal edilmemiş ve silinmemiş bir iade. */
export interface TakenReturn {
  status: string;
  shipping: number;
  shippingVat: number;
  rounding: number;
  grandTotal: number;
  /** Elle girilip sonradan bağlandı: birim fiyatı asıl faturanınkinden farklı olabilir. */
  linked?: boolean;
  /** `difference`: fark faturasının kalemi; tutar düşer, mal geri gitmez. */
  lines: (LineAmounts & { lineId: string | null; quantity: number; difference?: boolean })[];
}

export type ReturnState = 'NONE' | 'PARTIAL' | 'FULL';

export interface RemainingLine {
  lineId: string;
  quantity: number;
  /** Onaylı iadelerle geri giden. */
  returnedQuantity: number;
  /** Onaylanmamış iadelerin ayırdığı. */
  pendingQuantity: number;
  remainingQuantity: number;
  remaining: LineAmounts;
  /** Fark faturalarıyla düşen tutar: kalan mal bu kadar ucuzlamış sayılır. */
  credited: LineAmounts;
}

export interface ReturnRemaining {
  state: ReturnState;
  returnedTotal: number;
  pendingTotal: number;
  remainingTotal: number;
  shipping: number;
  shippingVat: number;
  rounding: number;
  lines: RemainingLine[];
}

const milli = (q: number) => Math.round(q * 1000);
const amountsOf = (f: (k: (typeof PARTS)[number]) => number) => Object.fromEntries(PARTS.map((k) => [k, f(k)])) as LineAmounts;

export function returnState(source: ReturnSource, taken: readonly TakenReturn[]): ReturnRemaining {
  const lines = source.lines.map((l): RemainingLine => {
    let returned = 0;
    let pending = 0;
    const used = amountsOf(() => 0);
    const credited = amountsOf(() => 0);
    for (const t of taken)
      for (const x of t.lines) {
        if (x.lineId !== l.id) continue;
        if (x.difference) {
          for (const k of PARTS) (used[k] += x[k]), (credited[k] += x[k]);
          continue;
        }
        if (t.status === 'APPROVED') returned += milli(x.quantity);
        else pending += milli(x.quantity);
        // Ucuza bağlanmış iadenin fiyat farkı kalan mala eklenmez; yoksa kalan mal alındığından pahalıya dönerdi.
        for (const k of PARTS) used[k] += t.linked ? Math.max(x[k], roundDiv(BigInt(l[k]) * BigInt(milli(x.quantity)), BigInt(milli(l.quantity) || 1))) : x[k];
      }
    return {
      lineId: l.id,
      quantity: l.quantity,
      returnedQuantity: returned / 1000,
      pendingQuantity: pending / 1000,
      remainingQuantity: Math.max(0, milli(l.quantity) - returned - pending) / 1000,
      remaining: amountsOf((k) => Math.max(0, l[k] - used[k])),
      credited,
    };
  });
  const sum = (f: (t: TakenReturn) => number) => taken.reduce((a, t) => a + f(t), 0);
  const returnedTotal = sum((t) => (t.status === 'APPROVED' ? t.grandTotal : 0));
  const pendingTotal = sum((t) => (t.status === 'APPROVED' ? 0 : t.grandTotal));
  const shipping = Math.max(0, source.shipping - sum((t) => t.shipping));
  const shippingVat = Math.max(0, source.shippingVat - sum((t) => t.shippingVat));
  const rounding = Math.max(-MAX_ROUNDING, Math.min(MAX_ROUNDING, source.rounding - sum((t) => (t.linked ? Math.max(0, t.rounding) : t.rounding))));
  const left = lines.some((l) => l.remainingQuantity > 0) || shipping > 0;
  return {
    state: !left ? 'FULL' : taken.length ? 'PARTIAL' : 'NONE',
    returnedTotal,
    pendingTotal,
    // Kalanın tamamı iade edilirse çıkacak tutar.
    remainingTotal: left ? lines.reduce((a, l) => a + payableOf(l.remaining), shipping + shippingVat + rounding) : 0,
    shipping,
    shippingVat,
    rounding,
    lines,
  };
}

/** Kalandan fazlası istendi: arada başka biri iade etmiş olabilir. */
export function returnExceeds(line: { lineId: string; remainingQuantity: number }, name: string, unit: string): never {
  throw new ConflictException({
    statusCode: 409,
    code: 'RETURN_EXCEEDS',
    message: tmsg('{product} kaleminden en çok {remaining} {unit} iade edilebilir; daha fazlası iade edilmiş ya da iadesi açılmış.', { product: name, remaining: line.remainingQuantity.toLocaleString('tr-TR', { maximumFractionDigits: 3 }), unit }),
    lineId: line.lineId,
    remainingQuantity: line.remainingQuantity,
  });
}

/** İadenin satırları ve toplamları. `ALL`: kalan her şey (kargo ve yuvarlama dahil). `shipping`: iade edilen kargo, KDV hariç. */
export function planReturn(source: ReturnSource, state: ReturnRemaining, want: 'ALL' | readonly { lineId: string; quantity: number }[], shipping?: number) {
  if (state.state === 'FULL') throw new ConflictException({ statusCode: 409, code: 'RETURN_NOTHING_LEFT', message: 'Bu faturanın tamamı iade edilmiş ya da iadesi açılmış; iade edilecek bir şey kalmadı.' });
  const wanted = want === 'ALL' ? state.lines.filter((l) => l.remainingQuantity > 0).map((l) => ({ lineId: l.lineId, quantity: l.remainingQuantity })) : want;
  if (new Set(wanted.map((w) => w.lineId)).size !== wanted.length) throw new BadRequestException('Aynı kalem iadede iki kez yazılamaz.');
  const lines = wanted.map((w) => {
    const original = source.lines.find((l) => l.id === w.lineId);
    const left = state.lines.find((l) => l.lineId === w.lineId);
    if (!original || !left) throw new BadRequestException('İade edilen kalem bu faturada yok.');
    const [q, rest, all] = [milli(w.quantity), milli(left.remainingQuantity), milli(original.quantity)];
    if (q > rest) returnExceeds(left, original.productName ?? '', original.unit ?? '');
    const amounts = q === rest ? left.remaining : amountsOf((k) => Math.min(left.remaining[k], roundDiv(BigInt(Math.max(0, original[k] - left.credited[k])) * BigInt(q), BigInt(all))));
    return { lineId: w.lineId, quantity: q / 1000, last: q === rest, vatRate: original.vatRate, amounts, net: amounts.base + amounts.discountShare - amounts.otv, total: amounts.base + amounts.vat };
  });
  const cargo = shipping ?? (want === 'ALL' ? state.shipping : 0);
  if (cargo > state.shipping) throw new BadRequestException('İade edilen kargo, faturada kalan kargo tutarını aşamaz.');
  const shippingVat = cargo === state.shipping ? state.shippingVat : Math.min(state.shippingVat, roundDiv(BigInt(cargo) * BigInt(source.shippingVatRate), 100n));
  // Yuvarlama farkı parçalara bölünmez: faturada hiçbir şey kalmayan iadeye yazılır.
  const closes = cargo === state.shipping && state.lines.every((l) => l.remainingQuantity === 0 || lines.some((x) => x.lineId === l.lineId && x.last));
  const rounding = closes ? state.rounding : 0;
  return totalsOf(source, lines, cargo, shippingVat, rounding);
}

interface PlannedLine { lineId: string; quantity: number; vatRate: number; amounts: LineAmounts; net: number; total: number }

function totalsOf<L extends PlannedLine>(source: ReturnSource, lines: L[], cargo: number, shippingVat: number, rounding: number) {
  const buckets = new Map<number, VatBucket>();
  const add = (rate: number, base: number, vat: number) => {
    const b = buckets.get(rate) ?? { rate, base: 0, vat: 0 };
    buckets.set(rate, { rate, base: b.base + base, vat: b.vat + vat });
  };
  for (const l of lines) add(l.vatRate, l.amounts.base, l.amounts.vat);
  if (cargo > 0) add(source.shippingVatRate, cargo, shippingVat);
  const sum = (f: (l: (typeof lines)[number]) => number) => lines.reduce((a, l) => a + f(l), 0);
  const vatTotal = sum((l) => l.amounts.vat) + shippingVat;
  const withheldVat = sum((l) => l.amounts.withheld);
  return {
    lines,
    subtotal: sum((l) => l.net),
    lineDiscountTotal: sum((l) => l.amounts.discount),
    discount: sum((l) => l.amounts.discountShare),
    otvTotal: sum((l) => l.amounts.otv),
    shipping: cargo,
    shippingVat,
    vatTotal,
    rounding,
    withheldVat,
    grandTotal: sum((l) => l.amounts.base) + cargo + vatTotal - withheldVat + rounding,
    vatBreakdown: [...buckets.values()].sort((a, b) => b.rate - a.rate),
  };
}

/**
 * Fark faturasının satırları: mal kalır, tutar düşer. `lines` ödenecek (KDV dahil, tevkifat düşülmüş) tutarlardır; `amount` faturanın
 * tamamından istenir ve kalemlere kalan tutarları oranında dağıtılır.
 */
export function planDifference(source: ReturnSource, state: ReturnRemaining, want: { lines: readonly { lineId: string; amount: number }[] } | { amount: number }) {
  const leftOf = (l: RemainingLine) => payableOf(l.remaining);
  const whole = 'amount' in want && want.amount === state.remainingTotal;
  let wanted = 'lines' in want ? want.lines : [];
  if ('amount' in want) {
    const all = state.lines.reduce((a, l) => a + leftOf(l), 0);
    if (!whole && want.amount > all) differenceExceeds(all);
    let seen = 0;
    let given = 0;
    wanted = state.lines.map((l) => {
      seen += leftOf(l);
      const upTo = whole ? seen : roundDiv(BigInt(want.amount) * BigInt(seen), BigInt(all || 1));
      const amount = upTo - given;
      given = upTo;
      return { lineId: l.lineId, amount };
    }).filter((l) => l.amount > 0);
  }
  if (new Set(wanted.map((w) => w.lineId)).size !== wanted.length) throw new BadRequestException('Aynı kalem iki kez yazılamaz.');
  const lines = wanted.map((w) => {
    const original = source.lines.find((l) => l.id === w.lineId);
    const left = state.lines.find((l) => l.lineId === w.lineId);
    if (!original || !left) throw new BadRequestException('Seçilen kalem bu faturada yok.');
    const max = leftOf(left);
    if (w.amount > max) differenceExceeds(max, original.productName);
    const share = (k: (typeof PARTS)[number]) => (w.amount === max ? left.remaining[k] : roundDiv(BigInt(left.remaining[k]) * BigInt(w.amount), BigInt(max)));
    const amounts = { ...amountsOf(share), vat: w.amount - share('base') + share('withheld') };
    return { lineId: w.lineId, quantity: 1, vatRate: original.vatRate, amounts, net: amounts.base + amounts.discountShare - amounts.otv, total: amounts.base + amounts.vat };
  });
  return whole ? totalsOf(source, lines, state.shipping, state.shippingVat, state.rounding) : totalsOf(source, lines, 0, 0, 0);
}

function differenceExceeds(max: number, product?: string): never {
  const amount = (max / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  throw new BadRequestException({
    statusCode: 400,
    code: 'DIFFERENCE_EXCEEDS',
    message: product ? tmsg('{product} kaleminde kalan tutar {amount} TL; daha fazlası istenemez.', { product, amount }) : tmsg('Faturada kalan tutar {amount} TL; daha fazlası istenemez.', { amount }),
    remaining: max,
  });
}
