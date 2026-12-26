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

/** Saati dolan ürünün adisyondaki adedi de artırılamaz. */
export async function assertSaleWindowOf(tx: Tx, ctx: { accountId: string; timezone: string }, menuItemId: string | null, at: Date) {
  const item = menuItemId && (await tx.posMenuItem.findFirst({ where: { accountId: ctx.accountId, id: menuItemId }, select: { id: true, name: true, saleWindow: true } }));
  if (item) assertSaleWindow(item, ctx.timezone, at);
}
