/**
 * Kardo üstünlük turu (sevkiyat): teslim sayımının hesabı (veritabanına
 * dokunmaz; birim testli).
 *
 * Gönderilen miktar q (girilen birimle), sayılan r, hasarlı d (d ≤ r):
 *   hedefe giren = hedef miktarı × (r − d) / q
 *   eksik        = max(q − r, 0)   → kaynağa geri alınabilir ya da yolda kayıp
 *   fazla        = max(r − q, 0)   → kaynaktan ek çıkış
 * Oranlar stok birimine ve hedef kartın birimine aynı katsayıyla taşınır.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma, type StockTransfer } from '@prisma/client';

import { Dec, dec, ZERO } from './stock';
import type { DifferenceReason, ReceiveTransferDto, ShortageAction } from './stock-shipping.dto';
import { tmsg } from '../i18n/msg';

export const REASON_LABEL: Record<DifferenceReason, string> = {
  SHORT: 'Eksik geldi',
  OVER: 'Fazla geldi',
  DAMAGED: 'Hasarlı',
  WRONG_ITEM: 'Yanlış ürün',
  OTHER: 'Diğer',
};

export const SHORTAGE_LABEL = { RETURN_TO_SOURCE: 'Kaynağa geri alındı', WRITE_OFF: 'Yolda kayıp' } as const;
/** Teslim alanın önerisi. */
export const PROPOSAL_LABEL: Record<ShortageAction, string> = { ...SHORTAGE_LABEL, NEXT_SHIPMENT: 'Sonraki sevkiyata bırakıldı' };

type ShipmentState = Pick<StockTransfer, 'status' | 'plannedAt' | 'receivedAt'>;

/** Planlanan zamanı geçmiş, hâlâ teslim alınmamış sevkiyat. */
export const isLate = (t: ShipmentState, now = new Date()): boolean => !!t.plannedAt && t.plannedAt < now && (t.status === 'PREPARING' || t.status === 'IN_TRANSIT');

/** Teslim farkının kararı: gönderenin kararına bırakılmayan farkta boş. */
export function decisionOf(t: Pick<StockTransfer, 'status' | 'hasDifference' | 'sourceDecides' | 'differenceDecidedAt'>): 'PENDING' | 'DECIDED' | null {
  if (t.status !== 'RECEIVED' || !t.hasDifference || !t.sourceDecides) return null;
  return t.differenceDecidedAt ? 'DECIDED' : 'PENDING';
}

/** Gönderenin kararını bekleyen transferler. */
export const PENDING_DECISION = { status: 'RECEIVED', hasDifference: true, sourceDecides: true, differenceDecidedAt: null } as const;

interface SentLine {
  id: string;
  quantity: Dec;
  baseQuantity: Dec;
  targetQuantity: Dec;
  product: { name: string };
}

export interface CountedLine {
  received: Dec;
  damaged: Dec;
  short: Dec;
  /** Eksik, kaynak kartın stok birimiyle. */
  shortBase: Dec;
  /** Fazla, kaynak kartın stok birimiyle. */
  overBase: Dec;
  /** Hedef depoya girecek miktar (hedef kartın stok birimiyle). */
  targetIn: Dec;
  differs: boolean;
  reason: DifferenceReason | null;
  note: string | null;
  /** Satır için sayım girildi (kayda yazılır). */
  recorded: boolean;
}

const q4 = (d: Dec) => d.toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);

export function countReceipt(lines: readonly SentLine[], dto: Pick<ReceiveTransferDto, 'lines'>): CountedLine[] {
  const given = new Map<string, NonNullable<ReceiveTransferDto['lines']>[number]>();
  for (const g of dto.lines ?? []) {
    if (!lines.some((l) => l.id === g.lineId)) throw new BadRequestException('Teslim satırı bu transfere ait değil.');
    if (given.has(g.lineId)) throw new BadRequestException('Aynı satır iki kez girildi.');
    given.set(g.lineId, g);
  }
  return lines.map((l) => {
    const g = given.get(l.id);
    const sent = l.quantity;
    const received = g ? dec(g.receivedQuantity) : sent;
    const damaged = g?.damagedQuantity ? dec(g.damagedQuantity) : ZERO;
    if (damaged.gt(received)) throw new BadRequestException(tmsg('{ad}: hasarlı miktar gelen miktardan çok olamaz.', { ad: l.product.name }));
    const accepted = received.minus(damaged);
    const short = Prisma.Decimal.max(sent.minus(received), ZERO);
    const over = Prisma.Decimal.max(received.minus(sent), ZERO);
    const ratio = (x: Dec) => (sent.isZero() ? ZERO : x.div(sent));
    const differs = !received.eq(sent) || damaged.gt(0);
    const inferred: DifferenceReason | null = !differs ? null : damaged.gt(0) && short.isZero() && over.isZero() ? 'DAMAGED' : short.gt(0) ? 'SHORT' : over.gt(0) ? 'OVER' : 'DAMAGED';
    return {
      received,
      damaged,
      short,
      shortBase: q4(l.baseQuantity.mul(ratio(short))),
      overBase: q4(l.baseQuantity.mul(ratio(over))),
      targetIn: q4(l.targetQuantity.mul(ratio(accepted))),
      differs,
      reason: differs ? (g?.reason ?? inferred) : null,
      note: g?.note?.trim() || null,
      recorded: !!g,
    };
  });
}

/** Farkın değeri (kuruş): eksik (kayıp sayıldıysa) ve hasarlı kısım, kaynak birim maliyetiyle. Kaybın fiyatı bilinmiyorsa boş. */
export function lossValue(line: { quantity: Dec; baseQuantity: Dec; baseCost: Dec | null; receivedQuantity: Dec | null; damagedQuantity: Dec | null; unpriced?: boolean }, shortageAction: string | null): number | null {
  if (line.quantity.isZero()) return 0;
  const received = line.receivedQuantity ?? line.quantity;
  const short = Prisma.Decimal.max(line.quantity.minus(received), ZERO);
  const lost = (shortageAction === 'WRITE_OFF' ? short : ZERO).plus(line.damagedQuantity ?? ZERO);
  if (line.unpriced && !lost.isZero()) return null;
  if (!line.baseCost) return 0;
  return Math.round(Number(line.baseQuantity.mul(lost.div(line.quantity)).mul(line.baseCost)));
}
