/**
 * Kasa ekranının "yalnız kendi adisyonları" görünümü. Kasa modülünün hesabı
 * tam kalır (gün sonu engelleri değişmez); burada yalnız kişiye giden yanıt daraltılır.
 */
import { ForbiddenException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { keepVisible, seesAll, seesTotals, visibleWhere } from './ticket-scope';
import type { StaffCtx } from './pos-auth.service';

type Amounts = { count: number; amount: number };
interface DrawerState {
  session: { opening: number } | null;
  suggested: number | null;
  expenses: unknown[];
  timeline: unknown[];
  unmatched: { id: string }[];
  fiscalZ?: unknown;
  control: { open: { id: string }[]; offline: { queues: unknown[]; payments: Amounts; unmatched: Amounts; diffs: { count: number; kept: number; refunded: number } } };
}

/** Kişi yalnız kendi açık adisyonlarını görür; toplam yetkisi yoksa devir, gider ve çevrimdışı tutarlar da gitmez. */
export async function drawerStateFor<T extends DrawerState>(tx: Tx, ctx: StaffCtx, s: T) {
  if (seesAll(ctx)) return s;
  const open = await keepVisible(tx, ctx, s.control.open, (t) => t.id);
  const unmatched = await keepVisible(tx, ctx, s.unmatched, (t) => t.id);
  const own = { ...s, limited: true as const, unmatched, control: { ...s.control, open } };
  if (seesTotals(ctx)) return own;
  const none = { count: 0, amount: 0 };
  return {
    ...own, session: s.session && { ...s.session, opening: null }, suggested: null, expenses: [], timeline: [], fiscalZ: undefined,
    control: { ...own.control, offline: { queues: [], payments: none, unmatched: none, diffs: { count: 0, kept: 0, refunded: 0 } } },
  };
}

/** Kasa raporu yetkisi olan sınırlı kişi toplamları görür; tek tek açık adisyon ve ödeme satırı yalnız kendisininkidir. */
export async function drawerReportFor<T extends { open: { id: string }[]; payments: { ticket: { number: number } }[] }>(tx: Tx, ctx: StaffCtx, r: T): Promise<T> {
  if (seesAll(ctx)) return r;
  const numbers = [...new Set(r.payments.map((p) => p.ticket.number))];
  const rows = numbers.length ? await tx.posTicket.findMany({ where: { branchId: ctx.branchId, number: { in: numbers }, AND: [visibleWhere(ctx)] }, select: { number: true } }) : [];
  const mine = new Set(rows.map((t) => t.number));
  return { ...r, open: await keepVisible(tx, ctx, r.open, (t) => t.id), payments: r.payments.filter((p) => mine.has(p.ticket.number)) };
}

/** Gün sonu beklenen nakdi ve şube cirosunu gösterir; toplam yetkisi olmayan alamaz. Kilitten önce çağrılır. */
export function assertDayEnd(ctx: StaffCtx): void {
  if (!seesTotals(ctx)) {
    throw new ForbiddenException({ statusCode: 403, code: 'POS_TOTALS_NOT_ALLOWED', message: 'Gün sonunu almak için kasa raporlarını görme yetkisi gerekir.' });
  }
}
