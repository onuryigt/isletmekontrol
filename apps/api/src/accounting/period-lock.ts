/**
 * Dönem kilidi: ay sonu maliyet kapanışı yapılmış aya fatura, gider ve stok
 * hareketi yazılamaz. Yazan servisler kaydı yazmadan önce bunu çağırır; kilit
 * aynı işlem (transaction) içinde okunur. Geri açma yalnız kapanış ekranından,
 * yetki ve gerekçeyle yapılır.
 */
import { ConflictException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { periodLabel } from './accounting';
import { tmsg } from '../i18n/msg';

const dbDay = (day: string) => new Date(`${day}T00:00:00.000Z`);

/** Günü kapsayan geçerli kapanış (yoksa null). */
export async function closedPeriodOn(tx: Tx, businessId: string, day: string) {
  return tx.accountingPeriod.findFirst({
    where: { businessId, status: 'CLOSED', periodStart: { lte: dbDay(day) }, periodEnd: { gte: dbDay(day) } },
    select: { id: true, period: true },
  });
}

/** Gün kapanmış bir dönemdeyse 409 verir. Birden çok gün verilebilir (eski ve yeni tarih). */
export async function assertPeriodOpen(tx: Tx, businessId: string, ...days: (string | null | undefined)[]) {
  for (const day of new Set(days.filter((d): d is string => !!d))) {
    const closed = await closedPeriodOn(tx, businessId, day);
    if (closed) {
      throw new ConflictException(
        tmsg('{period} dönemi maliyet kapanışıyla kilitli: bu tarihe kayıt girilemez ya da değiştirilemez. Gerekirse Muhasebe kapanışı ekranından dönemi yetkiyle geri açın.', { period: periodLabel(closed.period) }),
      );
    }
  }
}

/** Stok defteri için: tarihleri ve işletmeleri toplu denetler (tek sorgu). */
export async function assertStockPeriodsOpen(tx: Tx, items: { businessId: string; businessDate: Date }[]) {
  if (!items.length) return;
  const businessIds = [...new Set(items.map((i) => i.businessId))];
  const min = new Date(Math.min(...items.map((i) => i.businessDate.getTime())));
  const closed = await tx.accountingPeriod.findMany({
    where: { businessId: { in: businessIds }, status: 'CLOSED', periodEnd: { gte: min } },
    select: { businessId: true, period: true, periodStart: true, periodEnd: true },
  });
  if (!closed.length) return;
  for (const i of items) {
    const hit = closed.find((c) => c.businessId === i.businessId && c.periodStart <= i.businessDate && c.periodEnd >= i.businessDate);
    if (hit) {
      throw new ConflictException(tmsg('{period} dönemi maliyet kapanışıyla kilitli: bu tarihe stok hareketi yazılamaz. Gerekirse Muhasebe kapanışı ekranından dönemi yetkiyle geri açın.', { period: periodLabel(hit.period) }));
    }
  }
}
