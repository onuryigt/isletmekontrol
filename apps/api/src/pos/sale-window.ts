/** Ürünün kasada satıldığı saatler. Aralık kuralı QR menüdekiyle aynıdır (qr/menu-rules.ts); kısıt ayrı tutulur. */
import { BadRequestException } from '@nestjs/common';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { type TimeWindow, windowOpen, windowText } from './qr/menu-rules';

export function assertSaleWindow(item: { id: string; name: string; saleWindow: unknown }, timezone: string, at: Date) {
  const w = item.saleWindow as TimeWindow | null;
  if (windowOpen(w, at, timezone)) return;
  throw new BadRequestException({ statusCode: 400, code: 'POS_ITEM_HOURS', menuItemId: item.id, saleWindow: w, message: tmsg('{name} yalnız şu saatlerde satılır: {saatler}.', { name: item.name, saatler: windowText(w!) }) });
}

/** Aynı denetim ürün kimlikleriyle: adedi artırılan kalem ve menünün içindeki ürünler. */
export async function assertSaleWindowOf(tx: Tx, ctx: { accountId: string; timezone: string }, menuItemIds: (string | null | undefined)[], at: Date) {
  const ids = [...new Set(menuItemIds.filter((id): id is string => !!id))];
  if (!ids.length) return;
  for (const item of await tx.posMenuItem.findMany({ where: { accountId: ctx.accountId, id: { in: ids } }, select: { id: true, name: true, saleWindow: true } })) assertSaleWindow(item, ctx.timezone, at);
}
