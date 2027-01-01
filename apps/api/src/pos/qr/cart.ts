import { BadRequestException } from '@nestjs/common';
import type { PosTicket } from '@prisma/client';
import { Access } from '../../access/access';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { effectivePrice } from '../catalog.service';
import { applyChannel } from '../delivery/channels';
import type { CartLineDto, MenuDto, RequestDto } from '../delivery/delivery.dto';
import { lineTotal, toMilli } from '../money';
import { loadMenuDefs } from '../option-defs';
import type { StaffCtx, TerminalCtx } from '../pos-auth.service';
import { priceTicket } from '../pricing';
import { erasedNotes, ticketPromoLines, ticketPromotions } from '../promo-ops';
import { applyPromotions } from '../promotions';
import { resolveSelection, SelectionError } from '../selection';
import { livePayments, opsPolicy } from '../ticket-ops';
import { nextOffer } from './next-offer';
import { categoryClosedText, hiddenByCategory, hiddenCategoryIds, itemHidden, loadVisibilityCategories, type MenuChannel } from './visibility';
import { priceSourceOf } from './price-source';
import { autoServiceCharge } from '../tickets.service';

export const unavailable = () => new BadRequestException('Ürün satışta değil veya tükendi.');

/** Eski tek kalemli istekleri de aynı doğrulamadan geçir. */
export function cartOf(input: RequestDto) {
  if (input.lines?.length && !input.line) return input.lines;
  if (input.line && !input.lines) return [input.line];
  throw new BadRequestException('Tek bir sepet gönderin.');
}
export function storedCart(selection: unknown): CartLineDto[] {
  return (Array.isArray(selection) ? selection : [selection]) as CartLineDto[];
}

/** Paneldeki terminalsiz kayıt gibi, personel atamadan yaz. Misafirin hiçbir personel yetkisi yok. */
export function guestActor(term: TerminalCtx, kiosk: boolean): StaffCtx {
  const absent = null as unknown as string;
  return {
    ...term, membershipId: absent, userId: absent, terminalId: kiosk ? term.terminalId : absent,
    staffName: kiosk ? 'Kiosk' : 'QR misafiri',
    access: new Access({ accountId: term.accountId, userId: absent, membershipId: absent, roleId: absent,
      isOwner: false, modules: [], permissions: [], unitBusinessIds: [], unitBranches: [] }),
  };
}

/** Sipariş şimdi değil bu anda verilecekmiş gibi bakılır. `stock: false`: o an başka gündür, bugünün tükendi işareti sayılmaz. */
export type OrderMoment = { at: Date; stock: boolean };

export async function validateCart(tx: Tx, ctx: TerminalCtx, qr: MenuDto, lines: CartLineDto[], channel: MenuChannel = 'QR', priceSource: string = priceSourceOf({ qr }, 'QR'), tableId: string | null = null, moment?: OrderMoment) {
  const { accountId, businessId, branchId } = ctx;
  const ids = [...new Set(lines.map(l => l.menuItemId))];
  const rows = await tx.posMenuItem.findMany({ where: { accountId, businessId, id: { in: ids }, active: true, archivedAt: null, openPrice: false }, select: { menuCategoryId: true } });
  if (rows.length !== ids.length || qr.products.some(p => itemHidden(p, channel) && ids.includes(p.itemId))) throw unavailable();
  // M22: kanalda kapalı kategorinin (ya da üst kategorisinin) ürünü sipariş edilemez.
  if (rows.some(r => r.menuCategoryId)) {
    const cats = await loadVisibilityCategories(tx, businessId);
    const hidden = hiddenCategoryIds(cats, channel);
    if (rows.some(r => hiddenByCategory(hidden, r.menuCategoryId))) throw unavailable();
    // M10: kategorisi saat aralığı dışında olan ürün sepete girmez.
    const now = moment?.at ?? new Date();
    for (const r of rows) {
      const closed = categoryClosedText(cats, r.menuCategoryId, now, ctx.timezone);
      if (closed) throw new BadRequestException(tmsg('Bu kategorideki ürünler yalnız şu saatlerde sipariş edilebilir: {saatler}.', { saatler: closed }));
    }
  }
  const defs = await loadMenuDefs(tx, businessId, branchId, ids, { returned: moment?.stock === false });
  await applyChannel(tx, branchId, priceSource, defs, { tableId });
  const at = moment?.at ?? new Date();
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
      return { id: 'sepet-' + i, menuItemId, categoryId: row.menuCategoryId, unitGross: Math.round(gross / quantity), quantity, gross, at, excluded: false, resolved };
    } catch (e) {
      if (e instanceof SelectionError) throw new BadRequestException(e.message);
      throw e;
    }
  });
}

/**
 * Eşik yalnız yeni sepetin sunucudaki net tutarına uygulanır. Ret sepetin hesabını ve
 * eksik kalan tutarı taşır; misafire fiyat gösterilmiyorsa (`show`) yalnız cümle gider.
 */
export function checkMinimum(price: { total: number }, minimum: number, show: boolean | undefined) {
  if (price.total >= minimum) return;
  throw new BadRequestException({ statusCode: 400, code: 'QR_MINIMUM', message: 'Sepet şubenin alt sınırının altında. Sepete ürün ekleyin.',
    ...(show ? { ...price, minimum, missing: minimum - price.total } : {}) });
}

/**
 * Ekrana yalnız yeni kalemlerin payı çıkar. Masadaki diğer kişilerin hesabını göstermeyiz.
 * `hint`: sepet bir kampanyanın alt sınırına yakınsa `nextOffer` da gelir. Eksik tutar masanın
 * toplamını ele vereceği için adisyonda başka kalem varken yazılmaz.
 */
export async function quote(tx: Tx, ctx: TerminalCtx, cart: Omit<Awaited<ReturnType<typeof validateCart>>[number], 'resolved'>[], ticket?: PosTicket, guestRef?: string | null, orderType: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY' = 'TAKEAWAY', hint = false, now = new Date()) {
  const { accountId, branchId, businessId, timezone } = ctx;
  const selectedIds = ticket?.selectedPromoIds ?? [];
  // Kartıyla giren misafirin siparişi adisyona onun adıyla yazılır; giriş yoksa adisyonun müşterisi geçerlidir.
  const customerRef = guestRef === undefined ? ticket?.customerRef : guestRef;
  const { rows: campaigns, promos, usage, customerUsage, hasCustomer, customerTypeId, memberId, lostCoupons } = await ticketPromotions(tx, ctx, selectedIds, { customerRef, ticketId: ticket?.id, frozen: guestRef === undefined ? erasedNotes(ticket?.customerErasedAt, ticket?.promoNotes) : null });
  const existing = ticket ? (await ticketPromoLines(tx, ticket.id)).promoLines : [];
  const frozen = ticket && livePayments({ payments: await tx.posTicketPayment.findMany({
    where: { accountId, ticketId: ticket.id }, select: { status: true },
  }) }).length > 0;
  const promoCtx = { now, timezone, orderType: ticket?.orderType ?? orderType, branchId, hasCustomer, customerTypeId, memberId, selectedIds, usage, customerUsage, lostCoupons };
  const promo = applyPromotions(frozen ? [] : promos, [...existing, ...cart], promoCtx);
  // Müşteriye gizlenen kampanya kasada geçerlidir ama duyurulmaz.
  const secret = new Set(campaigns.filter(c => c.appHidden).map(c => c.id));
  const near = hint && !frozen && !existing.length ? nextOffer(promos, cart, promoCtx, secret) : null;
  const rows = ticket ? await tx.posTicketLine.findMany({ where: { accountId, ticketId: ticket.id, removedAt: null } }) : [];
  const pricing = priceTicket([
    ...rows.map(r => ({ ...r, quantity: Number(r.quantity), promoAmount: frozen ? r.promoDiscount : promo.lines.get(r.id)?.amount })),
    ...cart.map(c => ({ id: c.id, parentLineId: null, unitPrice: c.gross, quantity: 1, taxRateBp: 0, promoAmount: promo.lines.get(c.id)?.amount })),
  ], { ...(ticket ?? autoServiceCharge(await opsPolicy(tx, businessId), orderType)), promoAmount: frozen ? ticket.promoDiscount : promo.ticket.amount });
  const lines = cart.map(c => pricing.tops.get(c.id)!);
  const sum = (key: 'gross' | 'promo' | 'net') => lines.reduce((n, l) => n + l[key], 0);
  const service = ticket ? 0 : pricing.serviceCharge;
  return { subtotal: sum('gross'), discount: sum('promo'), service, total: sum('net') + service, amounts: lines.map(l => l.net), ...(near ? { nextOffer: near } : {}) };
}
