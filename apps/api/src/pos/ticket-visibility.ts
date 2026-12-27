/**
 * Başkasının adisyonunu görme (POS_VIEW_ALL_TICKETS). İzni olmayan personel satış ekranında yalnız kendi
 * adisyonlarını görür: garsonu kendisi olan; garson yoksa kendisinin açtığı. Sahipsiz adisyon (misafirin telefonundan
 * gelen sipariş) ve paket adisyonu herkese açıktır.
 *
 * Kural yalnız kasadan gelen canlı isteklere uygulanır. Kesintide yapılmış işlemler (`/pos/replay` ve `offline: true`)
 * alınmış parayı kaybetmesin diye denetlenmez.
 */
import { ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import type { StaffCtx } from './pos-auth.service';

type Viewer = Pick<StaffCtx, 'access' | 'branchId' | 'businessId' | 'membershipId'> & { terminalId?: string | null };
type Owned = { waiterMembershipId: string | null; openedByMembershipId: string | null; channel?: string | null };

export const OWNER_FIELDS = { waiterMembershipId: true, openedByMembershipId: true, channel: true } as const;

/** Panel (terminalsiz bağlam) kendi yetkileriyle çalışır. */
export const seesAllTickets = (ctx: Viewer) => !ctx.terminalId || ctx.access.coversBranch('POS_VIEW_ALL_TICKETS', { id: ctx.branchId, businessId: ctx.businessId });

/** Adisyonun sahibi; boşsa adisyon herkese açıktır. Yanıtlara `ownerMembershipId` olarak çıkar, kasa kesintide aynı kuralı uygular. */
export function ticketOwner(t: Owned): string | null {
  if (t.channel && t.channel !== 'QR_ORDER') return null;
  return t.waiterMembershipId ?? t.openedByMembershipId;
}

export function seesTicket(ctx: Viewer, t: Owned): boolean {
  const owner = ticketOwner(t);
  return !owner || owner === ctx.membershipId || seesAllTickets(ctx);
}

/** `seesTicket` ile aynı kural, sorgu koşulu olarak. */
export function visibleTickets(ctx: Viewer): Prisma.PosTicketWhereInput {
  if (seesAllTickets(ctx)) return {};
  const me = ctx.membershipId;
  return { OR: [
    { waiterMembershipId: me },
    { waiterMembershipId: null, OR: [{ openedByMembershipId: me }, { openedByMembershipId: null }] },
    { channel: { not: 'QR_ORDER' } }, // Boş kanal bu koşula girmez (SQL'de boş değer karşılaştırılmaz).
  ] };
}

/** Şubede olup kişiye kapalı adisyon varsa durdurur; bulunmayan adisyonun hatasını asıl uç verir. */
export async function assertTicketsVisible(tx: Tx, ctx: Viewer, ids: (string | null | undefined)[]): Promise<void> {
  const wanted = ids.filter((id): id is string => !!id);
  if (!wanted.length || seesAllTickets(ctx)) return;
  const rows = await tx.posTicket.findMany({ where: { id: { in: wanted }, branchId: ctx.branchId }, select: OWNER_FIELDS });
  if (rows.some((t) => !seesTicket(ctx, t))) {
    throw new ForbiddenException({ statusCode: 403, code: 'POS_TICKET_NOT_YOURS', message: tmsg('Bu adisyon başka bir personelin; yalnız kendi adisyonlarınızı açabilirsiniz.') });
  }
}

/** Dolu masa uyarısındaki adisyonlar: kişiye kapalı olanın tutarı ve müşterisi çıkar. */
export function publicTickets<T extends Owned & { id: string; number: number; total: number; customerName?: string | null }>(ctx: Viewer, rows: T[]) {
  return rows.map(({ waiterMembershipId, openedByMembershipId, channel, ...t }) =>
    seesTicket(ctx, { waiterMembershipId, openedByMembershipId, channel }) ? t : { id: t.id, number: t.number, hidden: true });
}
