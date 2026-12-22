import { BadRequestException } from '@nestjs/common';
import type { PosTicket } from '@prisma/client';
import { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { effectivePrice } from '../catalog.service';
import { applyChannel } from '../delivery/channels';
import type { CartLineDto, KioskType, MenuDto, RequestDto } from '../delivery/delivery.dto';
import { lineTotal, toMilli } from '../money';
import { loadMenuDefs } from '../option-defs';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { priceTicket } from '../pricing';
import { ticketPromoLines, ticketPromotions } from '../promo-ops';
import { applyPromotions } from '../promotions';
import { resolveSelection, SelectionError } from '../selection';
import { livePayments, opsPolicy } from '../ticket-ops';
import { categoryClosedText, hiddenByCategory, hiddenCategoryIds, loadVisibilityCategories, type MenuChannel } from './visibility';
import { autoServiceCharge } from '../tickets.service';

export const unavailable = () => new BadRequestException('Ürün satışta değil veya tükendi.');

/** Eski tek kalemli istekleri de aynı doğrulamadan geçir. */
export function cartOf(input: RequestDto) {
  if (input.lines?.length && !input.line) return input.lines;
  if (input.line && !input.lines) return [input.line];
  throw new BadRequestException('Tek bir sepet gönderin.');
}
/** Kioskun sunduğu türler; ayar yapılmadıysa bugünkü gibi yalnız paket. */
export function kioskTypes(qr: MenuDto): KioskType[] {
  return qr.kioskOrderTypes?.length ? qr.kioskOrderTypes : ['TAKEAWAY'];
}
/** Müşterinin seçimi. Seçim göndermeyen eski sayfa paket sayılır; işletme tek tür sunuyorsa o tür geçerlidir. */
export function kioskType(qr: MenuDto, asked?: KioskType): KioskType {
  const offered = kioskTypes(qr);
  if (!asked) return offered.includes('TAKEAWAY') ? 'TAKEAWAY' : offered[0];
  if (!offered.includes(asked)) throw new BadRequestException({ statusCode: 400, code: 'POS_KIOSK_TYPE_CLOSED', message: 'Bu sipariş türü şu an sunulmuyor. Menüyü yenileyin.' });
  return asked;
}
export function storedCart(selection: unknown): CartLineDto[] {
  return (Array.isArray(selection) ? selection : [selection]) as CartLineDto[];
}

/** Paneldeki terminalsiz kayıt gibi, personel atamadan yaz. Misafirin hiçbir personel yetkisi yok. */
export function guestActor(term: TerminalCtx, kiosk: boolean): StaffCtx {
  const absent = null as unknown as string;
  return {
    ...term, unscoped: true, membershipId: absent, userId: absent, terminalId: kiosk ? term.terminalId : absent,
    staffName: kiosk ? 'Kiosk' : 'QR misafiri',
    access: new Access({ accountId: term.accountId, userId: absent, membershipId: absent, roleId: absent,
      isOwner: false, modules: [], permissions: [], unitBusinessIds: [], unitBranches: [] }),
  };
}

export async function validateCart(tx: Tx, ctx: TerminalCtx, qr: MenuDto, lines: CartLineDto[], channel: MenuChannel = 'QR') {
  const { accountId, businessId, branchId } = ctx;
  const ids = [...new Set(lines.map(l => l.menuItemId))];
  const rows = await tx.posMenuItem.findMany({ where: { accountId, businessId, id: { in: ids }, active: true, archivedAt: null, openPrice: false }, select: { menuCategoryId: true } });
  if (rows.length !== ids.length || qr.products.some(p => p.hidden && ids.includes(p.itemId))) throw unavailable();
  // M22: kanalda kapalı kategorinin (ya da üst kategorisinin) ürünü sipariş edilemez.
  if (rows.some(r => r.menuCategoryId)) {
    const cats = await loadVisibilityCategories(tx, businessId);
    const hidden = hiddenCategoryIds(cats, channel);
    if (rows.some(r => hiddenByCategory(hidden, r.menuCategoryId))) throw unavailable();
    // M10: kategorisi saat aralığı dışında olan ürün sepete girmez.
    const now = new Date();
    for (const r of rows) {
      const closed = categoryClosedText(cats, r.menuCategoryId, now, ctx.timezone);
      if (closed) throw new BadRequestException(tmsg('Bu kategorideki ürünler yalnız şu saatlerde sipariş edilebilir: {saatler}.', { saatler: closed }));
    }
  }
  const defs = await loadMenuDefs(tx, businessId, branchId, ids);
  await applyChannel(tx, branchId, 'QR_ORDER', defs);
  const at = new Date();
  const used = new Map<string, number>();
  return lines.map((line, i) => {
    const { menuItemId, quantity } = line;
    const item = defs.items.get(menuItemId), row = defs.rows.get(menuItemId);
    // Kasa ile aynı sayaç biriminde topla. Fiyat yuvarlaması her satıra özeldir.
    const n = (used.get(menuItemId) ?? 0) + toMilli(quantity);
    used.set(menuItemId, n);
    if (!item || !row || !effectivePrice(row, row.prices[0]).available || defs.soldOutItems.has(menuItemId) ||
        n > toMilli(defs.remaining.get(menuItemId) ?? Infinity)) throw unavailable();
    if (row.saleUnit !== 'KG' && !Number.isInteger(quantity)) {
      throw new BadRequestException('Kesirli miktar yalnız kilogramla satılan ürünlerde kullanılabilir.');
    }
    try {
      const resolved = resolveSelection(item, line);
      // Tartılı ürün ve ekleri adisyonda ayrı ayrı kuruşa yuvarlanır.
      const gross = row.saleUnit === 'KG'
        ? resolved.children.reduce((sum, c) => sum + lineTotal(c.unitPrice, c.unitQuantity * quantity), lineTotal(resolved.unitPrice, quantity))
        : resolved.unitTotal * quantity;
      return { id: 'sepet-' + i, menuItemId, categoryId: row.menuCategoryId, unitGross: Math.round(gross / quantity), quantity, gross, at, excluded: false };
    } catch (e) {
      if (e instanceof SelectionError) throw new BadRequestException(e.message);
      throw e;
    }
  });
}

/** Eşik yalnız yeni sepetin sunucudaki net tutarına uygulanır. */
export function checkMinimum(total: number, minimum: number) {
  if (total < minimum) throw new BadRequestException('Sepet şubenin alt sınırının altında. Sepete ürün ekleyin.');
}

/** Ekrana yalnız yeni kalemlerin payı çıkar. Masadaki diğer kişilerin hesabını göstermeyiz. */
export async function quote(tx: Tx, ctx: TerminalCtx, cart: Awaited<ReturnType<typeof validateCart>>, ticket?: PosTicket, orderType = 'TAKEAWAY') {
  const { accountId, branchId, businessId, timezone } = ctx;
  const selectedIds = ticket?.selectedPromoIds ?? [];
  const { promos, usage } = await ticketPromotions(tx, businessId, selectedIds);
  const existing = ticket ? (await ticketPromoLines(tx, ticket.id)).promoLines : [];
  const frozen = ticket && livePayments({ payments: await tx.posTicketPayment.findMany({
    where: { accountId, ticketId: ticket.id }, select: { status: true },
  }) }).length > 0;
  const promo = applyPromotions(frozen ? [] : promos, [...existing, ...cart], {
    now: new Date(), timezone, orderType: ticket?.orderType ?? orderType, branchId, hasCustomer: !!ticket?.customerRef, selectedIds, usage,
  });
  const rows = ticket ? await tx.posTicketLine.findMany({ where: { accountId, ticketId: ticket.id, removedAt: null } }) : [];
  const pricing = priceTicket([
    ...rows.map(r => ({ ...r, quantity: Number(r.quantity), promoAmount: frozen ? r.promoDiscount : promo.lines.get(r.id)?.amount })),
    ...cart.map(c => ({ id: c.id, parentLineId: null, unitPrice: c.gross, quantity: 1, taxRateBp: 0, promoAmount: promo.lines.get(c.id)?.amount })),
  ], { ...(ticket ?? autoServiceCharge(await opsPolicy(tx, businessId), orderType)), promoAmount: frozen ? ticket.promoDiscount : promo.ticket.amount });
  const lines = cart.map(c => pricing.tops.get(c.id)!);
  const sum = (key: 'gross' | 'promo' | 'net') => lines.reduce((n, l) => n + l[key], 0);
  const service = ticket ? 0 : pricing.serviceCharge;
  return { subtotal: sum('gross'), discount: sum('promo'), service, total: sum('net') + service, amounts: lines.map(l => l.net) };
}
