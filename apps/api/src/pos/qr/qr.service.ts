import { marketPaused } from '../../modules/market-runtime';
import { branchWeekNow } from '../../settings/holiday-calendar';
import { syncFeedbackComplaint } from '../complaints/complaints';
import { formFeedback, guestForm, sameFeedback, writeAnswers } from './feedback-forms';
import { sharesOf } from './call-shares';
import { digitalReceipt, guestBill } from './digital-receipt';
import { kitchenReady } from './ready-in';
import { receiptStatus } from './receipt-tracking';
import { isDeepStrictEqual } from 'node:util';
import { randomUUID } from 'node:crypto';
import { runKitchenHook } from '../kitchen/kitchen-hook';
import { appTipOptions, mobileTipOptions } from './mobile-tips';
import { terminalSettings } from '../profiles.service';
import { ticketPromotions } from '../promo-ops';
import { cartOf, checkMinimum, guestActor, quote, storedCart, unavailable, validateCart, type OrderMoment } from './cart';
import { BadRequestException, ConflictException, HttpException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { effectiveAccountState } from '../../billing/account-state';
import { PrismaService, Tx } from '../../db/prisma.service';
import { branchBlocks, branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { i18nOf, imageUrlOf } from '../catalog-extras';
import { categoryClosedText, categoryNames, categoryNameTranslations, hiddenByCategory, hiddenCategoryIds, loadVisibilityCategories } from './visibility';
import { effectivePrice } from '../catalog.service';
import { basketEarn } from '../../mobile-app/basket-earn';
import { busyAt, busyNow, checkNotStopped } from '../delivery/busy';
import { applyChannel } from '../delivery/channels';
import { BillDto, CallDto, CartLineDto, FeedbackDto, TrackDto, GuestDto, RequestDto, VisitDto } from '../delivery/delivery.dto';
import { DeliveryDrivers, Scope } from '../delivery/drivers';
import { json, settings } from '../delivery/settings';
import { inBranchOrder } from '../branch-order/branch-order';
import { loadMenuDefs } from '../option-defs';
import { sha256, StaffCtx, TerminalCtx } from '../pos-auth.service';
import { applyPromotions } from '../promotions';
import { visibleGroups, visibleSlots, type CatalogGroup } from '../selection';
import { pricedGroups } from '../package-groups';
import { PosTicketsService } from '../tickets.service';
import { menuToken, readBusiness, checkLocation, kitchenOpen, MenuScope, readToken, ticketToken, ticketTokenOf, validTicketToken } from './menu';
import { separatePrice } from '../packages/packages';
import { categoryParents, checkOrderRules, guestNameOf, tableView, viewWindow, windowOpen, windowText, withGuestName, type MenuView } from './menu-rules';
import { guestTranslations } from './guest-i18n';
import { resolveSlug } from './menu-slug';
import { activeSlides } from '../printing/slides.service';
import { guestWifi } from './wifi';
import { signalFeedback } from './feedback-seen';
import { NotificationsService } from '../../notifications/notifications.service';
import { alertUnhappyGuest } from './unhappy-guest';
import { checkInService, kioskCallNumber, kioskPlan, kioskMenu, kioskOrder, kioskOrderType, kioskView, memberLoginOf, orderTypesOf, staffTypeIn } from './kiosk-settings';
import { soldToday } from './sales-counter';
import { currentLogin, type KioskLogin, memberPayment, memberResult, quoteSpend, spend, useLogin } from './kiosk-members';
import { SMS_SENDER, type SmsSender } from '../../phone/sms';
import type { MenuContentDto } from '../delivery/delivery.dto';
import { withContent } from './menu-draft';
import { guestTags, loadItemTags } from './item-tags';
import { contentOf, rankIn } from './channel-content';
import { applyAppDiscounts } from './app-discount';
import { currencyCode } from '../../sales/currency';
import { priceSourceOf, type PriceSource } from './price-source';
import { orderOffers } from './offer-stats';
import { cartSuggestions, guestItemState, loadSuggestions, SUGGESTION_LIMIT } from './suggestions';
import { programAt } from '../../loyalty/loyalty-pool';
import { currentScope, scopeTest } from '../../loyalty/loyalty-scope';

/** Müşteriye seslenilen numara; kioskta işaretçi girildiyse adisyonun kendi numarası da döner. */
const numbers = (t: { number: number; callNumber: string | null }, kiosk: boolean) => ({
  number: t.callNumber || String(t.number), ...(kiosk && t.callNumber ? { orderNumber: String(t.number) } : {}),
});
const closed = () => new ForbiddenException('Bu masada açık adisyon gerekli.');
const kioskKey = (term: TerminalCtx, session: string) => ['kiosk', term.accountId, term.branchId, term.terminalId, session].join(':');
/** Deneme olarak yazılan sipariş: sonuç alınır, işlem geri alınır. */
class Rehearsal<T> extends Error { constructor(readonly value: T) { super('Deneme siparişi geri alındı.'); } }
/** Personel kilidi veya mali kilit yanıtındaki adisyon bilgisi halka açık uca taşınmaz. */
const refused = (e: unknown): never => {
  if (e instanceof HttpException) throw new ConflictException('Sipariş şu an eklenemiyor. Menüyü yenileyin veya görevliye danışın.');
  throw e;
};
const scopeOf = (token: string, term?: TerminalCtx): MenuScope => term
  ? { accountId: term.accountId, branchId: term.branchId, tableId: null } : readToken(token);
const sessionOf = (token: string, session: string, term?: TerminalCtx) => sha256(term ? kioskKey(term, session) : token + ':' + session);
/** Masada bir adisyon açık ve çağrı onların hepsinden eski. */
async function callOutlived(tx: Tx, branchId: string, call: { tableId: string | null; createdAt: Date }) {
  const first = await tx.posTicket.findFirst({ where: { branchId, tableId: call.tableId, status: 'OPEN' }, orderBy: { openedAt: 'asc' }, select: { openedAt: true } });
  return !!first && first.openedAt > call.createdAt;
}
/** Bir hesap çağrısında en çok bu kadar misafirin payı durur. */
const SHARE_LIMIT = 30;
export async function serviceCall(tx: Tx, s: Scope, tableId: string, kind: string, drivers: DeliveryDrivers, wish: { payBy?: string; people?: number; share?: number; /** Misafirin özeti. */ by?: string } = {}) {
  const { accountId, branchId } = s;
  const table = await tx.posTable.findFirst({ where: { branchId, id: tableId, archivedAt: null, area: { archivedAt: null } } });
  if (!table) throw new NotFoundException('Masa bulunamadı.');
  const existing = await tx.posServiceCall.findFirst({ where: { branchId, tableId, kind, answeredAt: null } });
  const detail = kind === 'BILL' && (wish.payBy || wish.people) ? { payBy: wish.payBy ?? null, people: wish.people ?? null } : null;
  if (wish.share && !(kind === 'BILL' && wish.payBy && wish.by)) throw new BadRequestException('Payınızı nasıl ödeyeceğinizi seçin.');
  /** Misafirin son isteği yazar; payını söylemeden isteyen tutarsız kalır. */
  const shares = (old: unknown) => {
    const rest = sharesOf(old).filter((x) => x.by !== wish.by);
    return json([...rest, ...(wish.by && wish.payBy ? [{ by: wish.by, payBy: wish.payBy, ...(wish.share ? { amount: wish.share } : {}), ...(wish.people ? { people: wish.people } : {}) }] : [])].slice(-SHARE_LIMIT));
  };
  if (existing) {
    // Önceki misafirden yanıtlanmadan kalan çağrı yeni misafirin çağrısı olur: süresi baştan başlar, eski seçim silinir.
    if (await callOutlived(tx, branchId, existing)) {
      await tx.posServiceCall.update({ where: { id: existing.id }, data: { createdAt: new Date(), payBy: null, people: null, shares: shares(null), ...detail } });
      await drivers.notify(tx, s, kind, existing.id, true);
      return { id: existing.id };
    }
    // Fikrini değiştiren misafirin son seçimi yazar; ayrıntısız istek öncekini silmez.
    if (detail) await tx.posServiceCall.update({ where: { id: existing.id }, data: { ...detail, shares: shares(existing.shares) } });
    return { id: existing.id };
  }
  const call = await tx.posServiceCall.create({ data: { accountId, branchId, tableId, kind, ...detail, ...(detail ? { shares: shares(null) } : {}) } });
  await drivers.notify(tx, s, kind, call.id, true);
  return { id: call.id };
}

/** Kapanan hesabın "ödendi" yazısı bu süre boyunca görünür. */
const SETTLED_MS = 12 * 3600_000;
/** QR menünün üstünde en çok bu kadar afiş döner. */
const BANNER_LIMIT = 5;

@Injectable()
export class QrService {
  constructor(private db: PrismaService, private drivers: DeliveryDrivers, private tickets: PosTicketsService, private notifications: NotificationsService,
    @Optional() @Inject(SMS_SENDER) private sms?: SmsSender) { }

  receiptStatus(token: unknown) { return receiptStatus(this.db, token); }
  digitalReceipt(token: unknown) { return digitalReceipt(this.db, token); }

  /** Menünün yayında olduğunu ve şubenin açık olduğunu doğrular; gel-al siparişi de buradan geçer. */
  async context(tx: Tx, s: MenuScope, term?: TerminalCtx, preview?: MenuContentDto) {
    const { accountId, branchId, tableId } = s;
    if ((!term && await marketPaused(tx, accountId, branchId, 'QR_MENU')) || !await branchModuleEnabled(tx, accountId, branchId, 'QR')) throw new ForbiddenException('Menü yayında değil.');
    const account = await tx.account.findUnique({ where: { id: accountId } });
    const modules = await loadModuleState(tx, accountId);
    const branch = await tx.branch.findFirst({ where: { accountId, id: branchId, archivedAt: null, business: { archivedAt: null } }, include: { business: { select: { timezone: true, currency: true, name: true } } } });
    const cfg = await settings(tx, s);
    const { qr: live, kiosk = {}, app = {}, salesCounter, branch: { minimum } } = cfg;
    // Ön izlemede taslak içerik, menü henüz yayında değilken de görünür.
    const qr = preview ? { ...withContent(live, preview), published: true } : live;
    if (term && (!qr.kiosk || (await terminalSettings(tx, term.terminalId)).role !== 'KIOSK')) {
      throw new ForbiddenException('Kiosk bu şubede veya terminalde etkin değil.');
    }
    if (!account || !branch || (!term && !qr.published) || !modules.active.includes('QR') || !modules.active.includes('SALES') ||
      !['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account, new Date()).status)) throw new ForbiddenException('Menü yayında değil.');
    const table = tableId ? await tx.posTable.findFirst({ where: { id: tableId, branchId, archivedAt: null, area: { archivedAt: null } } }) : null;
    if (tableId && !table) throw closed();
    const timezone = branch.timezone ?? branch.business.timezone;
    // u-merkez F4: resmi tatil ve şube istisnası bugünün saatine uygulanır.
    const now = new Date();
    const { week } = await branchWeekNow(tx, { id: branchId, businessId: branch.businessId }, timezone, now);
    const open = kitchenOpen(now, timezone, qr.start, qr.end, week);
    return { qr, kiosk, app, salesCounter, branch, timezone, table, open, minimum, modules, busy: preview ? null : busyNow(cfg, now), busyAt: (at: Date) => busyAt(cfg, at) };
  }

  /** Kiosk oturumu: kiosk etkin, menü oturumu geçerli. */
  async kioskSession(tx: Tx, term: TerminalCtx, dto: { session: string; ticketToken: string }) {
    const { kiosk } = await this.context(tx, scopeOf('', term), term);
    if (!validTicketToken(kioskKey(term, dto.session), dto.ticketToken)) throw new ForbiddenException('Oturum değişti. Menüyü yenileyin.');
    return { kiosk, session: { term, sessionHash: sessionOf('', dto.session, term) } };
  }

  private businessMenu(token: string) {
    const { accountId, businessId } = readBusiness(token);
    return this.db.run({ accountId }, async tx => {
      const published = await tx.posDeliverySettings.findMany({
        where: { accountId, branch: { accountId, businessId, archivedAt: null, business: { archivedAt: null } },
          settings: { path: ['qr', 'published'], equals: true } },
        select: { branchId: true, branch: { select: { name: true } } }, orderBy: { branch: { name: 'asc' } },
      });
      const disabled = new Set((await branchBlocks(tx, accountId)).filter(b => b.blocked.includes('QR')).map(b => b.branchId));
      const paused = await tx.$queryRaw<{ branchId: string }[]>`SELECT branch_id AS "branchId" FROM market_installations
        WHERE account_id=${accountId}::uuid AND integration_key='QR_MENU' AND NOT enabled`;
      for (const row of paused) disabled.add(row.branchId);
      const rows = published.filter(b => !disabled.has(b.branchId));
      if (!rows.length) throw new ForbiddenException('Menü yayında değil.');
      const { branch } = await this.context(tx, { accountId, branchId: rows[0].branchId, tableId: null });
      return { name: branch.business.name, branches: rows.map(r => ({
        name: r.branch.name, token: menuToken({ accountId, branchId: r.branchId, tableId: null }),
      })) };
    });
  }

  /** qr2: özel menü adresi. Masa bağlamı yoktur; sipariş verilemez, yalnız menü gösterilir. */
  async slugMenu(slug: string) {
    const target = await this.db.run({}, tx => resolveSlug(tx, slug));
    if ('redirect' in target) return target;
    const scope = { accountId: target.accountId, branchId: target.branchId, tableId: null };
    const token = menuToken(scope);
    return { ...await this.menu(token, undefined, target.viewId), token, slug };
  }

  menu(token: string, term?: TerminalCtx, forcedView?: string | null, app: false | 'PICKUP' | 'DELIVERY' = false, preview?: MenuContentDto, moment?: OrderMoment) {
    if (!term && token?.startsWith('business:')) return this.businessMenu(token);
    const s = scopeOf(token, term);
    return this.db.run(s, async tx => {
      const { qr, kiosk: kioskCfg, app: appCfg, salesCounter, branch, timezone, table, open: inHours, minimum: threshold, modules, busy } = await this.context(tx, s, term, preview);
      const open = inHours && !busy?.stop;
      // Misafir yoğunluğu görür; ne zaman biteceği yazılmaz, süre uzatılabilir.
      const rush = busy ? { busy: { extra: busy.extra, stop: busy.stop } } : {};
      const noImages = app && !!appCfg.hideImages;
      const surface = term ? 'KIOSK' : app ? 'APP' : 'QR';
      const minimum = qr.showRequestPrice ? threshold : undefined;
      const { businessId } = branch;
      const rows = await inBranchOrder(tx, s.branchId, await tx.posMenuItem.findMany({
        where: { businessId, active: true, archivedAt: null, openPrice: false },
        include: { menuCategory: { select: { name: true, nameI18n: true } } }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }]
      }));
      const defs = await loadMenuDefs(tx, businessId, s.branchId, null, { returned: moment?.stock === false });
      await applyChannel(tx, s.branchId, priceSourceOf({ qr, kiosk: kioskCfg, app: appCfg }, surface), defs, { tableId: s.tableId });
      // Uygulama indirimi gel-al içindir; eve servis menüsünde uygulanmaz.
      const appOff = app === 'PICKUP' ? await applyAppDiscounts(tx, s.branchId, defs) : null;
      // M22: kanalda kapalı kategori (ve bütün alt kategorileri) listelenmez. M11: ürün kategori yoluyla gruplanır.
      const cats = await loadVisibilityCategories(tx, businessId);
      const hiddenCats = hiddenCategoryIds(cats, surface);
      const live = new Set(cats.filter((c) => !c.archivedAt).map((c) => c.id));
      const { promos, usage } = await ticketPromotions(tx, { accountId: s.accountId, businessId, branchId: s.branchId }, []);
      const now = moment?.at ?? new Date();
      // qr2: görünüm (masa/bölüm bağlı ya da özel adresten gelen) ve ürün saatleri.
      let view: MenuView | null = null, viewClosed = false;
      if (forcedView) {
        view = await tx.posQrMenuView.findFirst({ where: { id: forcedView, accountId: s.accountId, branchId: s.branchId, active: true, archivedAt: null } });
        if (!view) throw new ForbiddenException('Menü yayında değil.');
        viewClosed = !windowOpen(viewWindow(view), now, timezone);
      } else view = term ? await kioskMenu(tx, s, kioskCfg, now, timezone) : await tableView(tx, s, table, now, timezone);
      const parents = view ? await categoryParents(tx, businessId) : new Map<string, string | null>();
      const i18n = await guestTranslations(tx, defs.items.values(), rows);
      // Misafir yalnız seçim metnini görür. Stok anahtarları ve maliyetler çıkmaz.
      const groups = (values: CatalogGroup[], price: number) => pricedGroups(visibleGroups(values), price).map(({ hidden: _hidden, ownLimits: _own, ...g }) => ({
        ...g, options: g.options.map(o => ({
          id: o.id, name: o.name, names: i18n.options.get(o.id), priceDelta: qr.showRequestPrice ? o.priceDelta : 0, active: o.active, isDefault: o.isDefault, ...(o.imageUrl && !noImages ? { imageUrl: o.imageUrl } : {}),
        }))
      }));
      const ticket = table && await tx.posTicket.findFirst({ where: { branchId: s.branchId, tableId: table.id, status: 'OPEN' }, orderBy: { openedAt: 'desc' }, select: { id: true } });
      // Aynı masada birden çok hesap varsa yeni açılan sayfa hangisinin misafiri olduğunu bilemez.
      const billShared = !!table && !!qr.showBill && await tx.posTicket.count({ where: { branchId: s.branchId, tableId: table.id, status: 'OPEN' } }) > 1;
      const categoryOrder = kioskOrder(kioskCfg, cats);
      // Kategori bilgisi ürün başına değil kategori başına bir kez hesaplanır.
      const placeOf = new Map([...new Set(rows.map((r) => r.menuCategoryId))].map((id) => {
        const categoryId = id && live.has(id) ? id : null;
        return [id, {
          hidden: hiddenByCategory(hiddenCats, id), closed: categoryClosedText(cats, id, now, timezone),
          order: term ? categoryOrder(categoryId) : 0,
          path: categoryNames(cats, categoryId), names: categoryNameTranslations(cats, categoryId, i18nOf),
        }] as const;
      }));
      const metaOf = new Map(qr.products.map((p) => [p.itemId, p]));
      // Üye hangi ürünün damga ya da puan kazandırdığını, hangisinin ödül olduğunu menüde görür.
      const rules = modules.active.includes('LOYALTY') ? await programAt(tx, businessId, s.branchId) : null;
      const program = rules?.active ? rules : null;
      const scope = program ? await currentScope(tx, businessId, program.type) : null;
      const itemIds = rows.map(r => r.id);
      const earns = await scopeTest(tx, businessId, scope?.earn ?? null, itemIds), rewarded = await scopeTest(tx, businessId, scope?.reward ?? null, itemIds);
      const componentName = (id: string, own: string) => {
        const { name, names } = contentOf(metaOf.get(id), surface);
        return name ? { name, names: names ?? undefined } : { name: own, names: i18n.items.get(id) };
      };
      const items = rows.flatMap(row => {
        const def = defs.items.get(row.id);
        const meta = metaOf.get(row.id);
        const place = placeOf.get(row.menuCategoryId)!;
        const state = guestItemState({ row, defs, meta, channel: surface, place, view, parents, now, timezone });
        if (!def || !state) return [];
        const availableAt = viewClosed && view ? windowText(viewWindow(view)) : state.availableAt;
        const gross = def.price;
        const promo = applyPromotions(promos, [{ id: row.id, menuItemId: row.id, categoryId: row.menuCategoryId, quantity: 1, unitGross: gross, gross, at: now, excluded: false }],
          { branchId: s.branchId, hasCustomer: false, now, timezone, usage, orderType: app === 'DELIVERY' ? 'DELIVERY' : term || app ? 'TAKEAWAY' : 'DINE_IN' });
        const discount = (promo.lines.get(row.id)?.amount ?? 0) + promo.ticket.amount;
        // M31: şube QR ayarındaki ürün bilgisi doluysa o, boşsa katalogdaki açıklama, alerjen ve kalori.
        const ownText = meta?.description?.trim();
        const ownAllergens = meta?.allergens?.trim();
        const catalogText = i18nOf(row.descriptionI18n);
        const content = contentOf(meta, surface);
        const prep = meta?.prepMinutes ?? row.prepMinutes;
        return [{
          id: row.id, saleUnit: row.saleUnit, name: content.name ?? row.name, names: content.name ? content.names : row.nameI18n, category: row.menuCategory?.name,
          ...(program ? { loyalty: { earn: program.type !== 'DISCOUNT' && earns(row.id), reward: rewarded(row.id) } } : {}),
          categoryNames: row.menuCategory?.nameI18n ?? undefined, ...(availableAt ? { availableAt } : {}),
          // M11: kökten yaprağa kategori yolu (derin ağaçta misafir menüsü bununla gruplar).
          categoryPath: place.path,
          // Yol adlarının çevirileri: misafir kendi dilinde üst kategori adıyla da arayabilsin.
          ...(place.names.some((n) => Object.keys(n).length) ? { categoryPathNames: place.names } : {}),
          // M40: kioskta kiosk görseli (varsa), yoksa ürün görseli.
          imageUrl: noImages ? null : content.imageUrl ?? imageUrlOf(term ? (row.kioskImageKey ?? row.imageKey) : row.imageKey),
          ...(meta?.wideImageUrl && !noImages ? { wideImageUrl: meta.wideImageUrl } : {}),
          tag: meta?.tag, rank: rankIn(meta, surface, row.sortOrder),
          description: ownText || row.description?.trim() || undefined,
          ...(!ownText && Object.keys(catalogText).length ? { descriptions: catalogText } : {}),
          allergens: ownAllergens || undefined,
          ...(!ownAllergens && row.allergens.length ? { allergenCodes: row.allergens } : {}),
          calories: meta?.calories ?? row.calories ?? undefined,
          prepMinutes: prep == null ? undefined : prep + (busy?.extra ?? 0),
          soldOut: defs.soldOutItems.has(row.id), price: qr.showRequestPrice ? gross - discount : null, discount: qr.showRequestPrice ? discount + (appOff?.get(row.id) ?? 0) : 0,
          groups: groups(def.groups, def.price), slots: visibleSlots(def.slots).map(slot => ({
            ...slot, components: slot.components.map(c => ({
              menuItemId: c.menuItemId, ...componentName(c.menuItemId, c.name), isDefault: c.isDefault, priceDelta: qr.showRequestPrice ? c.priceDelta : 0, groups: groups(c.groups, c.listPrice),
            }))
          }))
        }];
      }).sort((a, b) => a.rank - b.rank);
      // Paket: içindekiler tek tek alınsa ne tutardı. Misafirin bu menüde gördüğü fiyatlarla hesaplanır.
      const priced = new Map(items.map((i) => [i.id, i]));
      for (const p of qr.showRequestPrice && items.length ? await tx.posItemPackage.findMany({ where: { businessId, archivedAt: null, menuItemId: { in: [...priced.keys()] } } }) : []) {
        const pack = priced.get(p.menuItemId)!;
        const separately = separatePrice(p, pack.price, (id) => (priced.get(id)?.saleUnit === 'KG' ? null : priced.get(id)?.price));
        if (separately) Object.assign(pack, { separately });
      }
      const categoryOf = new Map(rows.map((r) => [r.id, r.menuCategoryId]));
      if (term && kioskCfg.categoryIds?.length) items.sort((a, b) => placeOf.get(categoryOf.get(a.id)!)!.order - placeOf.get(categoryOf.get(b.id)!)!.order);
      // Yalnız bu menüde olan ve şu an satılan ürün önerilir. Önerisi olmayan ürünün yanıtı değişmez.
      if ((term ? kioskCfg.suggestions : qr.suggestions) !== false) {
        const sellable = new Set(items.filter((i) => !i.soldOut && !i.availableAt).map((i) => i.id));
        const links = await loadSuggestions(tx, businessId);
        for (const i of items) {
          const open = (links.get(i.id) ?? []).filter((id) => sellable.has(id)).slice(0, SUGGESTION_LIMIT);
          if (open.length) Object.assign(i, { suggestions: open });
        }
      }
      const sold = await soldToday(tx, { ...s, timezone }, salesCounter, surface, items.filter((i) => i.saleUnit === 'PIECE').map((i) => i.id), (id) => categoryOf.get(id) ?? null, cats);
      for (const i of items) if (sold.has(i.id)) Object.assign(i, { soldToday: sold.get(i.id) });
      // Ürünü olmayan etiket listelenmez; etiket kullanılmıyorsa yanıt değişmez.
      const { tags: allTags, links: tagsOf } = await loadItemTags(tx, businessId);
      for (const i of items) if (tagsOf.has(i.id)) Object.assign(i, { tagIds: tagsOf.get(i.id) });
      const usedTags = guestTags(allTags, new Set(items.flatMap((i) => tagsOf.get(i.id) ?? [])));
      const tags = usedTags.length ? { tags: usedTags } : {};
      const { products, slides, kiosk, suggestions: _suggestions, priceSource: _priceSource, foreignPrices, ...style } = qr;
      // u-sadakat-qr 53: sahip açtıysa şubenin kayıtlı Wi-Fi ağları karekoduyla.
      const wifi = qr.wifiQr ? await guestWifi((await tx.posBranchInfo.findUnique({ where: { branchId: s.branchId }, select: { wifi: true } }))?.wifi) : [];
      const loyalty = program && scope ? { loyalty: { type: program.type, name: program.name, mode: scope.mode } } : {};
      if (term) {
        const session = randomUUID();
        // k-cihaz: panelden yönetilen kiosk slaytları (görsel, video, canlı fiyatlı ürün kartı; tükenen ürünün kartı düşer).
        // Slayttaki ad, görsel ve fiyat menüdekiyle aynıdır.
        const shown = new Map(items.map((i) => [i.id, { name: i.name, ...(i.price != null ? { price: i.price } : {}), ...(i.imageUrl ? { imageUrl: i.imageUrl } : {}) }]));
        const kioskSlides = (await activeSlides(tx, businessId, s.branchId, now, 'KIOSK')).map(({ id, kind, title, url, mime, durationSec, product }) => ({ id, kind, title, url, mime, durationSec, product: product && { ...product, ...shown.get(product.id) } }));
        const kioskSettings = kioskView(kioskCfg, cats, items, (id) => categoryOf.get(id) ?? null,
          program ? memberLoginOf(kioskCfg, !!this.sms?.enabled) : undefined,
          kioskCfg.staffOrderType ? staffTypeIn(await orderTypesOf(tx, businessId), kioskCfg.staffOrderType) : undefined,
          await kioskPlan(tx, s.branchId, kioskCfg));
        const look = { ...(kioskCfg.theme ? { theme: kioskCfg.theme } : {}), ...(kioskCfg.color ? { color: kioskCfg.color } : {}) };
        return { name: branch.name, ...rush, ...loyalty, ...tags, minimum, offerStats: true, open: open && !kioskCfg.outOfService, session, ticketToken: ticketToken(kioskKey(term, session)), currency: term.currency,
          ...(kioskSettings ? { kioskSettings } : {}),
          style: { ...style, ...look, kiosk: true, slides, gps: false, orders: true, direct: true, calls: false }, kioskSlides, items, wifiNetworks: wifi };
      }
      if (noImages) Object.assign(style, { logo: '', cover: '' });
      // Üstteki afişler. Ürün afişi yalnız bu menüde olan ve şu an satılan üründe görünür; adı ve fiyatı menüdekidir.
      const onSale = new Set(items.filter((i) => !i.soldOut && !i.availableAt).map((i) => i.id));
      const banners = app ? [] : (await activeSlides(tx, businessId, s.branchId, now, 'QR')).filter((b) => !b.menuItemId || onSale.has(b.menuItemId)).slice(0, BANNER_LIMIT)
        .map((b) => ({ id: b.id, title: b.title, ...(b.url ? { url: b.url } : {}), ...(b.menuItemId ? { itemId: b.menuItemId } : {}) }));
      // Yalnız gösterim: sipariş, ödeme ve kayıt işletmenin biriminde kalır.
      const currencies = foreignPrices && !app && qr.showRequestPrice
        ? (await tx.posCurrencyRate.findMany({ where: { businessId, active: true, code: { not: currencyCode(branch.business.currency) } }, orderBy: { code: 'asc' } })).map((r) => ({ code: r.code, rate: Number(r.rate) })) : [];
      return { name: branch.name, menuId: view?.id ?? null, ...rush, ...loyalty, ...tags, minimum, table: table?.name, ticketToken: ticket ? ticketToken(ticket.id) : null, feedbackTicket: true, offerStats: true, open, currency: branch.business.currency, ...(currencies.length ? { currencies } : {}), style: { ...style, ...(billShared ? { billShared } : {}), ...(table && qr.showBill ? { billShares: true } : {}), ...(!term && qr.suggestions !== false ? { suggest: true } : {}) }, ...(banners.length ? { banners } : {}), items, wifiNetworks: wifi };
    }, { timeoutMs: 15_000 });
  }

  guest(token: string, kind: 'visit' | 'call', input: GuestDto) {
    const s = readToken(token);
    const { accountId, branchId, tableId } = s;
    return this.db.run(s, async tx => {
      const { qr, branch, table, timezone } = await this.context(tx, s);
      const sessionHash = sha256(token + ':' + input.session);
      if (kind !== 'visit') {
        if (!tableId) throw closed();
        if (qr.gps) checkLocation(branch, input);
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-table:' + tableId},0))`;
        if (!qr.calls) throw new ForbiddenException('Çağrılar kapalı.');
        return { ...await serviceCall(tx, s, tableId, (input as CallDto).kind, this.drivers, { ...(input as CallDto), by: (input as CallDto).guest ? sha256(token + ':' + (input as CallDto).guest) : sessionHash }), watch: true };
      }
      const itemId = (input as VisitDto).itemId;
      if (itemId) {
        const item = await tx.posMenuItem.findFirst({ where: { businessId: branch.businessId, id: itemId, archivedAt: null, active: true, openPrice: false }, include: { prices: { where: { branchId } } } });
        if (!item || !effectivePrice(item, item.prices[0]).available || qr.products.some(p => p.itemId === itemId && p.hidden)) throw unavailable();
        if (item.menuCategoryId && hiddenByCategory(hiddenCategoryIds(await loadVisibilityCategories(tx, branch.businessId), 'QR'), item.menuCategoryId)) throw unavailable();
      }
      if (kind === 'visit') {
        // Açılış anında birden çok adisyonu olan masa da yalnız bir kez sayılır.
        let occupancyBp = null;
        if (!itemId) {
          const scope = { branchId, archivedAt: null, area: { archivedAt: null } };
          const total = await tx.posTable.count({ where: scope });
          const used = await tx.posTable.count({ where: { ...scope, tickets: { some: { status: 'OPEN' } } } });
          if (total) occupancyBp = Math.round(10000 * used / total);
        }
        // Eski sayfa menüyü göndermez: masada o an geçerli görünüm yazılır. Özel adresin menüsü sunucuda bilinemez, boş kalır.
        const asked = (input as VisitDto).menuId;
        const menuId = asked === undefined && table ? (await tableView(tx, s, table, new Date(), timezone))?.id ?? null : asked;
        const menuKnown = menuId === null || !!menuId && !!await tx.posQrMenuView.count({ where: { id: menuId, accountId, branchId } });
        await tx.posQrVisit.create({ data: { accountId, branchId, itemId, sessionHash, occupancyBp, menuId: menuKnown ? menuId : null, menuKnown, tableId: table?.id ?? null } });
        return { ok: true };
      }
    });
  }

  /** Masadaki adisyonun misafire görünen hâli. Belge, sayfa açıkken oturan yeni misafirin hesabını göstermez. */
  /** Yalnız kendi masasının çağrısı; kimin gördüğü söylenmez. */
  callState(token: string, id: string) {
    const s = readToken(token);
    const { accountId, branchId, tableId } = s;
    return this.db.run(s, async tx => {
      await this.context(tx, s);
      const call = tableId ? await tx.posServiceCall.findFirst({ where: { accountId, branchId, tableId, id }, select: { answeredAt: true } }) : null;
      if (!call) throw new NotFoundException('Açık çağrı bulunamadı.');
      return { seen: !!call.answeredAt };
    });
  }

  bill(token: string, dto: BillDto) {
    const s = readToken(token);
    const { accountId, branchId, tableId } = s;
    return this.db.run(s, async tx => {
      const { qr, branch } = await this.context(tx, s);
      if (!tableId) throw closed();
      if (!qr.showBill) throw new ForbiddenException('Hesap menüde gösterilmiyor.');
      if (qr.gps) checkLocation(branch, dto);
      const mine = (t: { id: string }) => ticketTokenOf(t.id, dto.ticketToken);
      const open = await tx.posTicket.findMany({ where: { accountId, branchId, tableId, status: 'OPEN' }, select: { id: true } });
      const ticket = open.find(mine);
      if (!ticket) {
        // Hesabı kapanan misafirin sayfasında yalnız ödendiği yazar; ürün ve tutar artık açılmaz.
        const paid = await tx.posTicket.findMany({ where: { accountId, branchId, tableId, status: 'PAID', closedAt: { gte: new Date(Date.now() - SETTLED_MS) } }, orderBy: { closedAt: 'desc' }, take: 50, select: { id: true } });
        if (paid.some(mine)) return { settled: true };
        if (!open.length) throw closed();
        throw new ForbiddenException('Oturum değişti. Menüyü yenileyin.');
      }
      return guestBill(tx, { accountId, branchId, businessId: branch.businessId }, ticket.id);
    });
  }

  feedback(token: string, dto: FeedbackDto) {
    const s = readToken(token);
    const { accountId, branchId } = s;
    const comment = dto.comment?.trim() || null;
    if (!dto.formId && !dto.stars && !dto.mood && dto.recommend == null && !comment) throw new BadRequestException('En az bir yanıt verin.');
    return this.db.run(s, async tx => {
      const { branch } = await this.context(tx, s);
      const key = { accountId, branchId, sessionHash: sessionOf(token, dto.session) };
      // qr2: özel form yanıtları etkin forma göre doğrulanır; yoksa sabit form aynen saklanır.
      const custom = dto.formId ? await formFeedback(tx, s, dto.formId, dto.answers) : null;
      const data = custom?.data ?? { comment, stars: dto.stars ?? null, mood: dto.mood ?? null, recommend: dto.recommend ?? null, formId: null };
      // Yanıtını değiştiren misafirin görüşü yeniden görülmemiş sayılır; aynı isteğin tekrarı işareti kaldırmaz.
      const old = await tx.posQrFeedback.findUnique({ where: { accountId_branchId_sessionHash: key }, include: { answers: true } });
      const same = !!old && sameFeedback(old, data, custom?.answers ?? []);
      const update = same ? data : { ...data, changedAt: new Date(), seenAt: null, seenById: null, seenByName: null };
      const row = await tx.posQrFeedback.upsert({ where: { accountId_branchId_sessionHash: key }, create: { ...key, ...data, tableId: s.tableId ?? null }, update });
      await writeAnswers(tx, s, row.id, custom?.answers ?? []);
      // Yorumlu olumsuz görüş beklemeden şikâyet kaydına dönüşür.
      await syncFeedbackComplaint(tx, { accountId, branchId }, row.id);
      if (!same) await signalFeedback(tx, this.notifications, { accountId, branchId, businessId: branch.businessId });
      if (!same) await alertUnhappyGuest(tx, this.notifications, { accountId, branchId, businessId: branch.businessId, tableId: s.tableId ?? null }, { ticketToken: dto.ticketToken, sessionHash: key.sessionHash }, old, row);
      return { ok: true };
    });
  }

  // qr2: misafir menüsünün etkin geri bildirim formu (yoksa null; sabit form gösterilir).
  feedbackForm(token: string) {
    const s = readToken(token);
    return this.db.run(s, async tx => { await this.context(tx, s); return { form: await guestForm(tx, s) }; });
  }

  async submit(token: string, dto: RequestDto, preview: boolean, term?: TerminalCtx) {
    try {
      return await this.place(token, dto, preview, term);
    } catch (e) {
      if (e instanceof Rehearsal) return e.value;
      throw e;
    }
  }

  private place(token: string, dto: RequestDto, preview: boolean, term?: TerminalCtx) {
    const s = scopeOf(token, term);
    const { accountId, branchId, tableId } = s;
    let lines = cartOf(dto);
    const sessionHash = sessionOf(token, dto.session, term);
    return this.db.run(s, async tx => {
      const { qr, kiosk, branch, timezone, open, minimum, table, busy } = await this.context(tx, s, term);
      if (!term && dto.callNumber) throw new BadRequestException('Numara yalnız kioskta girilir.');
      if (!term && dto.place) throw new BadRequestException('Yer seçimi yalnız kioskta yapılır.');
      const wantsSpend = dto.loyaltyAmount !== undefined || dto.loyaltyLine !== undefined;
      if (!term && (dto.member || wantsSpend)) throw new BadRequestException('Üye girişi yalnız kioskta yapılır.');
      if (wantsSpend && !dto.member) throw new BadRequestException('Puan kullanmak için önce üye girişi yapın.');
      if (!term && !tableId) throw closed();
      if (!term && qr.gps) checkLocation(branch, dto);
      if (!open || (!term && !qr.orders)) throw new ForbiddenException('Mutfak siparişe kapalı.');
      const lock = term ? 'pos-kiosk:' + term.terminalId : 'pos-table:' + tableId;
      if (!preview) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock},0))`;
      const ticket = tableId ? await tx.posTicket.findFirst({ where: { accountId, branchId, tableId, status: 'OPEN' }, orderBy: { openedAt: 'desc' } }) : undefined;
      if (!term && !ticket) throw closed();
      const ctx = guestActor(term ?? {
        accountId, branchId, businessId: branch.businessId, branchName: branch.name, businessName: branch.business.name,
        currency: branch.business.currency, timezone, terminalId: '', terminalName: 'QR menü',
      }, !!term);
      // qr2: ad zorunluluğu (yalnız gönderimde; fiyat önizlemesi adsız da çalışır). Ad satır notuna yazılır.
      const guestName = preview ? null : guestNameOf(qr, dto.guestName);
      lines = withGuestName(lines, guestName);
      const key = { accountId, branchId, sessionHash, requestId: dto.requestId };
      if (!preview) {
        const prev = await tx.posQrRequest.findFirst({
          where: { accountId, branchId, sessionHash, ...(term ? { kiosk: true } : { ticketId: ticket?.id, requestId: dto.requestId }) },
          include: { ticket: { select: { number: true, callNumber: true } } },
        });
        if (prev) {
          if (prev.requestId !== dto.requestId) throw new ConflictException('Yeni sipariş için oturumu yenileyin.');
          if (!isDeepStrictEqual(storedCart(prev.selection), json(lines))) throw new ConflictException('Bu istek başka bir sepet için kullanıldı.');
          return { id: prev.id, status: prev.status, ...numbers(prev.ticket, !!term), ...(term && dto.member && qr.showRequestPrice ? { loyalty: await memberResult(tx, prev.ticketId) } : {}) };
        }
      }
      // Yinelenen istek yukarıda yanıtlandı: hizmet dışına alma, verilmiş siparişin sonucunu gizlemez.
      if (term) checkInService(kiosk);
      checkNotStopped(busy);
      const view = term ? await kioskMenu(tx, s, kiosk, new Date(), timezone) : await tableView(tx, s, table, new Date(), timezone);
      await checkOrderRules(tx, { businessId: branch.businessId, timezone }, qr, lines, view, term ? 'KIOSK' : 'QR');
      const priceSource = priceSourceOf({ qr, kiosk }, term ? 'KIOSK' : 'QR');
      const cart = await validateCart(tx, ctx, qr, lines, term ? 'KIOSK' : 'QR', priceSource, tableId);
      if (!validTicketToken(term ? kioskKey(term, dto.session) : ticket!.id, dto.ticketToken)) {
        throw new ForbiddenException('Oturum değişti. Menüyü yenileyin.');
      }
      const login = term && dto.member ? await currentLogin(tx, { term, sessionHash }) : null;
      const staffType = term && dto.place === 'STAFF' ? staffTypeIn(await orderTypesOf(tx, branch.businessId), kiosk.staffOrderType) : undefined;
      const orderType = term ? kioskOrderType(kiosk, dto.place, preview, staffType) : 'DINE_IN';
      const suggest = (term ? kiosk.suggestions : qr.suggestions) !== false;
      const price = minimum || (preview && qr.showRequestPrice) ? await quote(tx, ctx, cart, ticket ?? undefined, login ? login.ref : undefined, orderType, preview && suggest) : null;
      if (price) checkMinimum(price, minimum, qr.showRequestPrice);
      const callNumber = term ? await kioskCallNumber(tx, branchId, kiosk, dto.callNumber, preview) : null;
      if (preview) {
        const suggested = !suggest ? [] : await cartSuggestions(tx, { accountId, businessId: branch.businessId, branchId, timezone }, qr, term ? 'KIOSK' : 'QR', view, lines);
        const extra = suggested.length ? { suggestions: suggested } : {};
        if (!qr.showRequestPrice || !price) return { total: null, ...extra };
        if (login) {
          // Üyenin kampanyası, puanı ve kalanı siparişin kendi motorundan okunur; yazılanlar geri alınır.
          const order = await this.write(tx, ctx, lines, priceSource, undefined, callNumber, login, 'NEVER', orderType, staffType).catch(refused);
          // Puanla ödenen siparişin kazancı ödemeye göre değişir; o durumda söz verilmez.
          const earn = dto.loyaltyAmount ? null : await basketEarn(tx, login.member, branchId, lines.map((l, i) => ({ menuItemId: l.menuItemId, quantity: l.quantity, net: price.amounts[i] })), order.total);
          const loyalty = await quoteSpend(tx, ctx, this.tickets, order, login, kiosk, dto);
          throw new Rehearsal({ ...price, total: order.total, ...extra, ...(earn ? { earn } : {}), loyalty });
        }
        if (term || !price.total) return { ...price, ...extra };
        return { ...price, ...await mobileTipOptions(tx, ctx, price.total), ...await appTipOptions(tx, ctx, price.total), ...extra };
      }
      const data = { ...key, guestName, itemId: lines[0].menuItemId, selection: json(lines.length === 1 ? lines[0] : lines), ...(suggest ? await orderOffers(tx, branch.businessId, dto.offers, lines) : {}) };
      if (!term && !qr.direct) {
        const request = await tx.posQrRequest.create({ data: { ...data, ticketId: ticket!.id } });
        await this.drivers.notify(tx, s, 'QR_ORDER', request.id);
        return { id: request.id, status: request.status, number: ticket!.callNumber || String(ticket!.number) };
      }
      const order = await this.write(tx, ctx, lines, priceSource, ticket?.id, callNumber, login, login && dto.loyaltyAmount ? 'LATER' : 'NOW', orderType, staffType).catch(refused);
      const request = await tx.posQrRequest.create({ data: {
        ...data, kiosk: !!term, ticketId: order.id, status: 'APPROVED', decidedAt: new Date(), lineId: order.lineIds[0], lineIds: order.lineIds,
      } }).catch(refused);
      if (login) {
        await useLogin(tx, login);
        // Fiyat gizliyse kullanılacak tutar da gösterilmemiştir; puan kasada kullanılır.
        if (dto.loyaltyAmount && !qr.showRequestPrice) throw new ConflictException({ statusCode: 409, code: 'POS_KIOSK_LOYALTY_CHANGED', message: 'Kullanılabilir puan ya da tutar değişti. Hesabı yenileyin.' });
        if (dto.loyaltyAmount) await spend(tx, ctx, this.tickets, order, login, kiosk, dto, dto.loyaltyAmount);
      }
      return { id: request.id, status: request.status, ...numbers({ callNumber: ticket?.callNumber ?? callNumber, number: order.number }, !!term), ...(login && qr.showRequestPrice ? { loyalty: await memberResult(tx, order.id) } : {}) };
    }, { timeoutMs: 30000 });
  }

  /** `mirror`: bkz. `orderLines`. `NEVER` kiosk hesabı için denenir ve geri alınır; mutfağa gönderilmez. */
  private async write(tx: Tx, ctx: StaffCtx, lines: CartLineDto[], priceSource: PriceSource, ticketId?: string, callNumber: string | null = null, login: KioskLogin | null = null, mirror: 'NOW' | 'LATER' | 'NEVER' = 'NOW', orderType: 'DINE_IN' | 'TAKEAWAY' = ticketId ? 'DINE_IN' : 'TAKEAWAY', typeName?: string) {
    const order = await this.tickets.orderLines(tx, ctx, orderType, 'QR_ORDER', lines, login?.ref ?? null, ticketId, { callNumber, customerLabel: login?.label, mirror, priceChannel: priceSource, typeName, typePrice: false });
    if (!ticketId) await tx.posTicketLine.updateMany({
      where: { accountId: ctx.accountId, ticketId: order.id, sentAt: null }, data: { sentAt: new Date() },
    });
    if (mirror === 'NEVER') return order;
    // POS-6'nın kayda geçmiş satırları yönlendiren kancası. Masadaki başka taslaklara dokunma.
    await runKitchenHook({ tx, ctx, ticketId: order.id, type: 'UNLOCK', payload: { lineIds: order.lineIds } });
    if (!ticketId && !await tx.posKitchenItem.count({ where: { accountId: ctx.accountId, branchId: ctx.branchId, ticketId: order.id } })) {
      throw new ConflictException('Kiosk için mutfak gönderimi kapalı.');
    }
    return order;
  }

  async decide(tx: Tx, ctx: StaffCtx, id: string, approve: boolean) {
    const { accountId, branchId } = ctx;
    const where = { id, accountId, branchId, kiosk: false };
    const row = await tx.posQrRequest.findFirst({ where });
    if (!row) throw new NotFoundException('İstek bulunamadı.');
    const status = approve ? 'APPROVED' : 'REJECTED';
    const hit = await tx.posQrRequest.updateMany({ where: { ...where, status: 'PENDING' }, data: { status, decidedAt: new Date() } });
    if (!hit.count) throw new ConflictException('Bu istek daha önce yanıtlandı.');
    if (approve) {
      const lines = storedCart(row.selection);
      const { qr, branch } = await settings(tx, ctx);
      const at = await tx.posTicket.findFirst({ where: { id: row.ticketId, accountId, branchId }, select: { tableId: true } });
      const cart = await validateCart(tx, ctx, qr, lines, 'QR', undefined, at?.tableId);
      if (branch.minimum) {
        const current = await tx.posTicket.findFirst({ where: { id: row.ticketId, accountId, branchId, status: 'OPEN' } });
        if (!current) throw closed();
        checkMinimum(await quote(tx, ctx, cart, current), branch.minimum, true);
      }
      const ticket = await this.write(tx, ctx, lines, priceSourceOf({ qr }, 'QR'), row.ticketId);
      await tx.posQrRequest.update({ where, data: { lineId: ticket.lineIds[0], lineIds: ticket.lineIds } });
      await this.drivers.kitchen.send({ accountId, branchId, id, ticketId: row.ticketId, lineIds: ticket.lineIds, print: false });
    }
    return { id, status };
  }

  track(token: string, dto: TrackDto, term?: TerminalCtx) {
    const s = scopeOf(token, term);
    const { accountId, branchId } = s;
    return this.db.run(s, async tx => {
      const { qr, busyAt } = await this.context(tx, s, term);
      const sessionHash = sessionOf(token, dto.session, term);
      const row = await tx.posQrRequest.findFirst({
        where: { accountId, branchId, id: dto.id, sessionHash, kiosk: !!term },
        include: { ticket: { select: { id: true, status: true, number: true, callNumber: true, refundedTotal: true } } },
      });
      if (!row) throw new NotFoundException('Sipariş bulunamadı.');
      const ids = row.lineIds.length ? row.lineIds : row.lineId ? [row.lineId] : [];
      const items = await tx.posKitchenItem.findMany({ where: {
        accountId, branchId, ticketId: row.ticketId, OR: [{ lineId: { in: ids } }, { parentLineId: { in: ids } }],
      }, select: { status: true, sentAt: true, menuItemId: true } });
      const status = ['CANCELLED', 'MERGED'].includes(row.ticket.status) || (row.status === 'PENDING' && row.ticket.status !== 'OPEN')
        ? 'CLOSED' : row.status === 'APPROVED' ? kitchenState(items.map(i => i.status)) : row.status;
      const payment = term && qr.showRequestPrice ? await memberPayment(tx, { term, sessionHash }, row.ticket) : undefined;
      const ready = status === 'QUEUED' || status === 'PREPARING' ? await kitchenReady(tx, items, qr.products, busyAt) : {};
      return { status, ...ready, number: row.ticket.callNumber || String(row.ticket.number), ...(payment !== undefined ? { payment } : {}) };
    });
  }
}

export function kitchenState(statuses: string[]) {
  if (!statuses.length) return 'APPROVED';
  const live = statuses.filter(s => s !== 'VOIDED');
  if (!live.length) return 'CLOSED';
  if (live.every(s => s === 'SERVED')) return 'SERVED';
  if (live.every(s => s === 'READY' || s === 'SERVED')) return 'READY';
  return live.every(s => s === 'SENT' || s === 'HELD') ? 'QUEUED' : 'PREPARING';
}
