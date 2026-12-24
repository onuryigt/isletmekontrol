/**
 * Tek işlemde nakit sınırı (docs/pos-8.md "Nakit sınırı"). Sınır tek ödemeye değil
 * adisyonun bütün nakdine bakar: üçe bölünen nakit de aynı sınırdan geçer. Cari
 * tahsilatta aynı carinin o iş günündeki nakit tahsilatları toplanır.
 *
 * Sınıra eşit tutar geçer. Bağlantı yokken alınmış para reddedilmez, işaretlenir.
 */
import { UnprocessableEntityException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import type { Tx } from '../db/prisma.service';
import { tl } from '../finance/finance';
import { tmsg } from '../i18n/msg';

export const CASH_MODES = ['OFF', 'WARN', 'BLOCK'] as const;
export type CashMode = (typeof CASH_MODES)[number];
export interface SingleLimit { mode: 'WARN' | 'BLOCK'; limit: number }
export interface CashLimits { single: SingleLimit | null; till: number | null }
interface LimitRow { branchId: string | null; singleMode: string | null; singleLimit: number | null; tillLimit: number | null }

/** Şubede geçerli sınırlar. Şube satırında boş bırakılan alan işletmenin değerini kullanır. */
export function effectiveLimits(rows: LimitRow[], branchId: string): CashLimits {
  const own = rows.find((r) => r.branchId === branchId);
  const all = rows.find((r) => !r.branchId);
  const single = own?.singleMode ? own : all;
  const till = own?.tillLimit ?? all?.tillLimit;
  return {
    single: single?.singleLimit && (single.singleMode === 'WARN' || single.singleMode === 'BLOCK') ? { mode: single.singleMode, limit: single.singleLimit } : null,
    till: till || null,
  };
}

export async function cashLimits(tx: Tx, businessId: string, branchId: string): Promise<CashLimits> {
  return effectiveLimits(await tx.posCashLimit.findMany({ where: { businessId, OR: [{ branchId: null }, { branchId }] } }), branchId);
}

/** Adisyonda duran nakit. Silinen ve geri verilen ödeme sayılmaz. */
export const cashOf = (payments: { id: string; kind: string; amount: number }[], except?: string) =>
  payments.reduce((a, p) => a + (p.kind === 'CASH' && p.id !== except ? p.amount : 0), 0);

export interface CashTake {
  accountId: string;
  businessId: string;
  branchId: string;
  staffName: string;
  source: 'TICKET' | 'COLLECTION';
  /** Ödemenin ya da cari hareketin kimliği. */
  recordId: string;
  /** Adisyonun ya da carinin kimliği. */
  ownerId: string;
  /** Aynı işlemde daha önce alınan nakit. */
  before: number;
  amount: number;
  /** Para çoktan alınmış (bağlantı kesikken ya da kurye elinde): reddedilmez, işaretlenir. */
  taken?: 'OFFLINE' | 'COURIER';
}

/** Ekranın göstereceği sonuç; sınır aşılmadıysa null. */
export interface CashOver { mode: 'WARN' | 'BLOCK'; limit: number; cashTotal: number; over: number }

/** Nakit alınmadan hemen önce, adisyon ya da cari kilitliyken çağrılır. */
export async function takeCash(tx: Tx, c: CashTake): Promise<CashOver | null> {
  if (c.amount <= 0) return null;
  const { single } = await cashLimits(tx, c.businessId, c.branchId);
  const cashTotal = c.before + c.amount;
  if (!single || cashTotal <= single.limit) return null;
  const { mode, limit } = single;
  if (mode === 'BLOCK' && !c.taken) {
    const remaining = Math.max(0, limit - c.before);
    const values = { limit: tl(limit), before: tl(c.before), remaining: tl(remaining) };
    throw new UnprocessableEntityException({
      statusCode: 422,
      code: 'CASH_LIMIT_EXCEEDED',
      limit,
      cashTaken: c.before,
      cashTotal,
      cashRemaining: remaining,
      message: c.source === 'TICKET'
        ? tmsg('Bir adisyonda en çok {limit} nakit alınır. Alınan nakit {before}, en çok {remaining} daha alabilirsiniz. Kalanı başka yöntemle alın.', values)
        : tmsg('Bir cariden bir günde en çok {limit} nakit alınır. Bugün alınan nakit {before}, en çok {remaining} daha alabilirsiniz. Kalanı başka yöntemle alın.', values),
    });
  }
  const row = { mode, limitAmount: limit, cashTotal, amount: c.amount, offline: c.taken === 'OFFLINE', byName: c.staffName };
  // Yöntemi nakde ikinci kez çevrilen ödemenin tek kaydı olur.
  await tx.posCashLimitBreach.upsert({
    where: { recordId: c.recordId },
    create: { id: randomUUID(), accountId: c.accountId, businessId: c.businessId, branchId: c.branchId, source: c.source, recordId: c.recordId, ownerId: c.ownerId, ...row },
    update: row,
  });
  return { mode, limit, cashTotal, over: cashTotal - limit };
}
