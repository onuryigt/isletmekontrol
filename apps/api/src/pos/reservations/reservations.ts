/** Rezervasyon defterinin kuralları (docs/sozlesme/rezervasyon.md). */
import { createHash } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { normalizeMobile } from '../../sales/customer-ref';

export type ReservationStatus = 'REQUESTED' | 'BOOKED' | 'WAITING' | 'SEATED' | 'CANCELLED' | 'NO_SHOW';

export const DEFAULT_DURATION_MIN = 120;
/** Salon görünümünde masanın üstünde duran rezervasyon: saatine 3 saat kala başlar, 1 saat geçince kalkar. */
const SHOW_BEFORE_MS = 3 * 3_600_000, SHOW_AFTER_MS = 3_600_000;

/** Elle seçilebilen geçişler. Masaya oturtma ayrı uçtadır, çünkü adisyon açar. */
const NEXT: Record<ReservationStatus, readonly ReservationStatus[]> = {
  REQUESTED: ['BOOKED', 'CANCELLED'],
  BOOKED: ['CANCELLED', 'NO_SHOW'],
  WAITING: ['BOOKED', 'CANCELLED', 'NO_SHOW'],
  // Oturtma yanlışsa, adisyonu iptal edilmiş ya da boş kapanmışsa geri alınır.
  SEATED: ['BOOKED'],
  CANCELLED: ['BOOKED'],
  NO_SHOW: ['BOOKED'],
};
export const canChange = (from: string, to: ReservationStatus) => (NEXT[from as ReservationStatus] ?? []).includes(to);
/** Masayı tutan kayıtlar. */
export const HOLDS = ['REQUESTED', 'BOOKED'];
export const SEATABLE = ['REQUESTED', 'BOOKED', 'WAITING'];

/** Türk cep numarası ya da ülke koduyla yazılmış yabancı numara, yalnız rakam. */
export function guestPhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const mobile = normalizeMobile(raw);
  if (mobile) return mobile;
  const digits = raw.replace(/\D/g, '');
  if (/^(\+|00)[\d\s()-]+$/.test(raw) && !/^(00)?90/.test(digits)) {
    const abroad = digits.replace(/^00/, '');
    if (/^[1-9]\d{6,14}$/.test(abroad)) return abroad;
  }
  throw new BadRequestException({ statusCode: 400, code: 'POS_RESERVATION_PHONE', message: tmsg('Geçerli bir cep telefonu girin. Yabancı numarayı + ve ülke koduyla yazın.') });
}

/**
 * Oturtmada açılacak adisyonun istek kimliği. Kaydın sürümüne bağlıdır: iki terminal aynı anda
 * oturtsa da, yanıt yolda kaybolup tekrar denense de tek adisyon açılır.
 */
export function seatOperation(id: string, version: number): string {
  const h = createHash('sha256').update(`rezervasyon:${id}:${version}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Masa başına yaklaşan ilk rezervasyon. */
export async function upcomingByTable(tx: Tx, branchId: string, now: Date) {
  const rows = await tx.posReservation.findMany({
    where: { branchId, status: 'BOOKED', startsAt: { gte: new Date(now.getTime() - SHOW_AFTER_MS), lte: new Date(now.getTime() + SHOW_BEFORE_MS) } },
    orderBy: { startsAt: 'asc' }, select: { id: true, guestName: true, partySize: true, startsAt: true, tableIds: true },
  });
  const out = new Map<string, { id: string; guestName: string; partySize: number; startsAt: Date }>();
  for (const { tableIds, ...r } of rows) for (const id of tableIds) if (!out.has(id)) out.set(id, r);
  return out;
}
