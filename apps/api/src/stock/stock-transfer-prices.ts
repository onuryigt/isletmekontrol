/**
 * Transfer düzeltmesinde kayıtlı satır fiyatının korunması.
 *
 * Maliyeti görmeyen kişinin formunda fiyat kutusu boştur; boş fiyat kartın son
 * alış fiyatına döneceği için satırın kayıtlı fiyatı yeniden kullanılır. Eski
 * satır önce kimliğiyle bulunur. Kimlik yoksa aynı ürünün satırlarına bakılır:
 * hepsi aynı fiyattaysa o fiyat geçerlidir, fiyatlar farklıysa yalnız satırlar
 * aynen duruyorsa (sıra değişebilir) eşlenir. Gerisi tahmin olurdu; reddedilir.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';

import { tmsg } from '../i18n/msg';
import { convertUnitPrice, Dec, dec, UnitRef } from './stock';

export interface TransferLineInput {
  id?: string;
  productId: string;
  quantity: number;
  unitId: string;
  unitPrice?: number | null;
  discountBp?: number;
  /** Elle seçilen kaynak parti. */
  lotId?: string | null;
}

export interface StoredTransferLine {
  id: string;
  productId: string;
  quantity: Dec;
  unitId: string;
  unitPrice: number;
  exactUnitPrice: Dec | null;
  unpriced: boolean;
  discountBp: number;
}

/** Kayıtlı fiyat, satırın yeni birimiyle; null: fiyat bilinmiyor. */
export type PricedTransferLine = TransferLineInput & { stored?: Dec | null };

/** Çevrim artığını (999,999996) temizler; gerçek küsurat kalır. */
function snap(price: Dec): Dec {
  const whole = price.toDecimalPlaces(0);
  return whole.gte(1) && price.minus(whole).abs().lte(0.0005) ? whole : price;
}

const priceOf = (o: StoredTransferLine): Dec => o.exactUnitPrice ?? dec(o.unitPrice);

/** Transferin satırlarını yeni satırlarla eşler. Kimlik verilmişse bu transferin bir satırı olmalıdır. */
export function keepStoredPrices(lines: readonly TransferLineInput[], old: readonly StoredTransferLine[], units: ReadonlyMap<string, UnitRef>, opts: { seesCost: boolean; nameOf(productId: string): string }): PricedTransferLine[] {
  const oldOf = new Map(old.map((o) => [o.id, o]));
  const prevOf = new Map<TransferLineInput, StoredTransferLine>();
  const claimed = new Set<string>();
  const ids = new Set<string>();
  for (const l of lines) {
    if (!l.id) continue;
    if (ids.has(l.id)) throw new BadRequestException('Aynı transfer satırı iki kez gönderildi.');
    ids.add(l.id);
    const prev = oldOf.get(l.id);
    if (!prev) throw new ConflictException({ statusCode: 409, code: 'TRANSFER_LINES_CHANGED', message: 'Transferin satırları bu arada değişti. Sayfayı yenileyip yeniden deneyin.' });
    // Satırda ürün değiştiyse eski ürünün fiyatı yeni ürüne taşınmaz.
    if (prev.productId !== l.productId) continue;
    prevOf.set(l, prev);
    claimed.add(prev.id);
  }
  const pool = old.filter((o) => !claimed.has(o.id));

  if (opts.seesCost) {
    // Fiyatı gören ne yazdıysa o geçerlidir. Ekrandaki yuvarlanmış fiyatı değiştirmeden geri gönderdiyse asıl değer korunur.
    // Aynı görünen fiyatların asılları farklı olabilir: her kayıtlı satır bir kez kullanılır, miktarı da tutan önce eşlenir.
    const same = (o: StoredTransferLine, l: TransferLineInput) => o.productId === l.productId && o.unitId === l.unitId && o.unitPrice === l.unitPrice;
    const left = [...pool];
    const matchOf = new Map<TransferLineInput, StoredTransferLine>();
    for (const fits of [(o: StoredTransferLine, l: TransferLineInput) => same(o, l) && o.quantity.eq(l.quantity) && o.discountBp === (l.discountBp ?? 0), same])
      for (const l of lines) {
        if (prevOf.has(l) || matchOf.has(l)) continue;
        const i = left.findIndex((o) => fits(o, l));
        if (i >= 0) matchOf.set(l, left.splice(i, 1)[0]);
      }
    return lines.map((l) => {
      const o = prevOf.get(l) ?? matchOf.get(l);
      return o?.exactUnitPrice && same(o, l) ? { ...l, stored: o.exactUnitPrice } : l;
    });
  }

  const ratio = (unitId: string): Dec => dec(units.get(unitId)?.ratio ?? 1);
  // Kayıtlı fiyat 6 basamaklıdır: birim çevriminin bu yuvarlaması aynı fiyatı farklı göstermez.
  const samePrice = (a: StoredTransferLine, b: StoredTransferLine) => {
    if (a.unpriced || b.unpriced) return a.unpriced === b.unpriced;
    const factor = ratio(a.unitId).div(ratio(b.unitId));
    return priceOf(a).minus(priceOf(b).mul(factor)).abs().lte(factor.gt(1) ? factor.mul(0.000001) : 0.000001);
  };
  const key = (l: { quantity: Dec | number; unitId: string; discountBp?: number }) => `${dec(l.quantity).mul(ratio(l.unitId)).toString()}|${l.discountBp ?? 0}`;
  for (const productId of new Set(lines.map((l) => l.productId))) {
    const mine = lines.filter((l) => l.productId === productId && !prevOf.has(l));
    const rest = pool.filter((o) => o.productId === productId);
    if (!rest.length || !mine.some((l) => (l.unitPrice ?? null) === null)) continue;
    if (rest.every((o) => samePrice(rest[0], o)) && (rest.every((o) => o.discountBp === rest[0].discountBp) || mine.every((l) => l.discountBp !== undefined))) {
      for (const l of mine) prevOf.set(l, rest[0]);
      continue;
    }
    const left = [...rest];
    for (const l of mine) {
      const i = left.findIndex((o) => key(o) === key(l));
      if (i < 0) break;
      prevOf.set(l, left.splice(i, 1)[0]);
    }
    if (left.length || mine.some((l) => !prevOf.has(l)))
      throw new ConflictException({ statusCode: 409, code: 'TRANSFER_PRICE_AMBIGUOUS', message: tmsg('{ad}: bu transferde aynı ürünün farklı fiyatlı satırları var; hangisinin değiştiği anlaşılamadığı için kaydedilmedi. Düzeltmeyi maliyeti görebilen biri yapsın.', { ad: opts.nameOf(productId) }) });
  }

  return lines.map((l) => {
    const prev = prevOf.get(l);
    if (!prev || (l.unitPrice ?? null) !== null) return l;
    const from = units.get(prev.unitId);
    const to = units.get(l.unitId);
    // Olmayan ya da başka aileden birim satır hazırlanırken anlatımlı hatayla reddedilir.
    if (!from || !to || from.family !== to.family) return l;
    const stored = prev.unpriced ? null : prev.unitId === l.unitId ? priceOf(prev) : snap(convertUnitPrice(priceOf(prev), from, to));
    return { ...l, stored, discountBp: l.discountBp ?? prev.discountBp };
  });
}
