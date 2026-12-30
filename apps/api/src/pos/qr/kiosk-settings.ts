/**
 * Kioska özel ayarlar. QR menü ayarından ayrı durur: QR ayarını kaydeden ekran
 * bunları silemez, kiosk ayarı da QR menüyü değiştirmez.
 */
import { isDeepStrictEqual } from 'node:util';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { CALL_NUMBER, CALL_NUMBER_MAX, callNumberClash } from '../call-number';
import { i18nOf, imageUrlOf } from '../catalog-extras';
import { footprint, nameKeys, readFixtures } from '../floor-admin.service';
import { saveSettings, settings, type BranchScope } from '../delivery/settings';
import { ancestors } from '../menu-tree';
import { readLayer } from '../settings';
import type { KioskSettings, KioskSettingsDto } from './kiosk-settings.dto';
import { type MenuView, viewWindow, windowOpen } from './menu-rules';
import type { VisibilityCategory } from './visibility';

const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

/** İşletmenin kendi sipariş türlerinden adı uyanı; liste değişmiş olabilir. */
export const staffTypeIn = (types: readonly string[], name?: string | null) => (name ? types.find((n) => n.toLocaleLowerCase('tr') === name.trim().toLocaleLowerCase('tr')) : undefined);
export const orderTypesOf = async (tx: Tx, businessId: string) => readLayer((await tx.posSettings.findUnique({ where: { businessId }, select: { settings: true } }))?.settings).orderTypes ?? [];
const menusOf = (tx: Tx, s: { accountId: string; branchId: string }) => tx.posQrMenuView.findMany({ where: { accountId: s.accountId, branchId: s.branchId, active: true, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });

/** Kioskun şu anki menüsü: seçilen görünümlerden saati uygun olan ilki; yoksa bütün menü. */
export async function kioskMenu(tx: Tx, s: { accountId: string; branchId: string }, kiosk: KioskSettings, now: Date, timezone: string): Promise<MenuView | null> {
  if (!kiosk.menuIds?.length) return null;
  const views: MenuView[] = await menusOf(tx, s);
  return kiosk.menuIds.flatMap((id) => views.filter((v) => v.id === id)).find((v) => windowOpen(viewWindow(v), now, timezone)) ?? null;
}

/** Ekranın seçtireceği menüler ve sipariş türleri. */
export async function kioskChoices(tx: Tx, s: BranchScope) {
  return { menus: (await menusOf(tx, s)).map(({ id, name }) => ({ id, name })), orderTypes: await orderTypesOf(tx, s.businessId) };
}

export async function readKiosk(tx: Tx, s: BranchScope) {
  const kiosk = (await settings(tx, s)).kiosk ?? {};
  // Silinen ya da arşivlenen kayıt geri verilmez ki ekran listeyi olduğu gibi kaydedebilsin.
  const { categories, items } = await references(tx, s, kiosk);
  const { menus, orderTypes } = await kioskChoices(tx, s);
  return {
    menuIds: (kiosk.menuIds ?? []).filter((id) => menus.some((m) => m.id === id)),
    staffOrderType: staffTypeIn(orderTypes, kiosk.staffOrderType) ?? null,
    outOfService: kiosk.outOfService ?? false, idleSeconds: kiosk.idleSeconds ?? null,
    callNumber: kiosk.callNumber ?? 'OFF', callNumberKind: kiosk.callNumberKind ?? 'MARKER',
    tablePlan: kiosk.tablePlan ?? false,
    askPlace: kiosk.askPlace ?? false,
    memberLogin: kiosk.memberLogin ?? 'OFF', memberSpend: kiosk.memberSpend ?? true,
    suggestions: kiosk.suggestions ?? true, priceSource: kiosk.priceSource ?? null, theme: kiosk.theme ?? null, color: kiosk.color ?? null,
    receiptFooter: kiosk.receiptFooter ?? null,
    categoryIds: (kiosk.categoryIds ?? []).filter((id) => categories.has(id)),
    home: (kiosk.home ?? []).filter((h) => (h.kind === 'CATEGORY' ? categories : items).has(h.id)),
  };
}

async function references(tx: Tx, s: BranchScope, k: Pick<KioskSettings, 'categoryIds' | 'home'>) {
  const pick = (kind: string) => (k.home ?? []).filter((h) => h.kind === kind).map((h) => h.id);
  const where = (ids: string[]) => ({ accountId: s.accountId, businessId: s.businessId, archivedAt: null, id: { in: ids } });
  const categoryIds = [...(k.categoryIds ?? []), ...pick('CATEGORY')], itemIds = pick('ITEM');
  const categories = categoryIds.length ? await tx.posMenuCategory.findMany({ where: where(categoryIds), select: { id: true } }) : [];
  const items = itemIds.length ? await tx.posMenuItem.findMany({ where: where(itemIds), select: { id: true } }) : [];
  return { categories: new Set(categories.map((c) => c.id)), items: new Set(items.map((i) => i.id)) };
}

export async function writeKiosk(tx: Tx, s: BranchScope, access: Access, dto: KioskSettingsDto) {
  const cfg = await settings(tx, s, true);
  const before = await readKiosk(tx, s);
  const known = await references(tx, s, { categoryIds: dto.categoryIds ?? [], home: dto.home ?? [] });
  if (dto.categoryIds?.some((id) => !known.categories.has(id)) || dto.home?.some((h) => !(h.kind === 'CATEGORY' ? known.categories : known.items).has(h.id))) {
    throw bad('POS_KIOSK_REFERENCE', 'Seçilen kategori ya da ürün bu işletmede yok.');
  }
  const choices = dto.menuIds?.length || dto.staffOrderType ? await kioskChoices(tx, s) : null;
  if (dto.menuIds?.some((id) => !choices!.menus.some((m) => m.id === id))) throw bad('POS_KIOSK_REFERENCE', tmsg('Seçilen menü bu şubede yok ya da kapalı.'));
  if (dto.staffOrderType) {
    const own = staffTypeIn(choices!.orderTypes, dto.staffOrderType);
    if (!own) throw bad('POS_ORDER_TYPE_INVALID', tmsg('Bu sipariş türü listede yok; ekranı yenileyip yeniden seçin.'));
    dto.staffOrderType = own;
  }
  const next: Record<string, unknown> = { ...cfg.kiosk };
  for (const [key, raw] of Object.entries(dto)) {
    const value = key === 'receiptFooter' && typeof raw === 'string' ? raw.trim() || null : raw;
    if (value === undefined) continue;
    if (value === null || (Array.isArray(value) && !value.length)) delete next[key];
    else next[key] = value;
  }
  cfg.kiosk = next as KioskSettings;
  await saveSettings(tx, s, cfg);
  const after = await readKiosk(tx, s);
  // Formun tamamını gönderen ekranda yalnız gerçekten değişen ayar denetim izine yazılır.
  const changed = Object.entries(after).filter(([key, value]) => !isDeepStrictEqual(value, before[key as keyof typeof before])).map(([key]) => key);
  if (changed.length) {
    await audit(tx, access, { action: 'pos.kiosk_settings', entityType: 'Branch', entityId: s.branchId, meta: { changed, outOfService: !!cfg.kiosk.outOfService } });
  }
  return after;
}

/** Fişin alt metni: kiosk siparişinde kioskun kendi metni varsa o, yoksa şubenin metni. */
export async function footerOf(tx: Tx, s: { accountId: string; branchId: string }, ticketId: string, branchFooter: string | null) {
  const own = (await settings(tx, s)).kiosk?.receiptFooter;
  if (!own) return branchFooter;
  const fromKiosk = await tx.posQrRequest.findFirst({ where: { accountId: s.accountId, ticketId, kiosk: true }, select: { id: true } });
  return fromKiosk ? own : branchFooter;
}

export function checkInService(kiosk: KioskSettings) {
  if (kiosk.outOfService) throw new ForbiddenException({ statusCode: 403, code: 'POS_KIOSK_OUT_OF_SERVICE', message: 'Kiosk şu an hizmet dışı. Siparişinizi kasadan verin.' });
}

const usesPlan = (kiosk: KioskSettings) => !!kiosk.tablePlan && kiosk.callNumberKind === 'TABLE' && !!kiosk.callNumber && kiosk.callNumber !== 'OFF';

/** Müşterinin masasını göstereceği salon planı: yalnız ad ve yer; masanın dolu olup olmadığı yazılmaz. */
export async function kioskPlan(tx: Tx, branchId: string, kiosk: KioskSettings) {
  if (!usesPlan(kiosk)) return undefined;
  const areas = await tx.posArea.findMany({
    where: { branchId, archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    include: { tables: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] } },
  });
  const plan = areas.filter((a) => a.tables.length).map((a) => ({
    name: a.name, cols: a.gridCols, rows: a.gridRows,
    places: readFixtures(a.fixtures).map((f) => ({ kind: f.kind, ...(f.label?.trim() ? { label: f.label.trim() } : {}), ...footprint(f) })),
    tables: a.tables.map((t) => ({ name: t.name, ...footprint(t), ...(t.shape === 'ROUND' ? { round: true } : {}) })),
  }));
  return plan.length ? plan : undefined;
}

/**
 * Müşterinin girdiği işaretçi ya da masa numarası. Fiyat önizlemesinde numara
 * henüz girilmemiş olabilir; zorunluluk yalnız gönderimde aranır.
 */
export async function kioskCallNumber(tx: Tx, branchId: string, kiosk: KioskSettings, raw: string | undefined | null, preview: boolean): Promise<string | null> {
  const value = raw?.trim() || null;
  const mode = kiosk.callNumber ?? 'OFF';
  if (!value) {
    if (mode === 'REQUIRED' && !preview) throw bad('POS_KIOSK_CALL_NUMBER_REQUIRED', 'Numaranızı girin.');
    return null;
  }
  if (mode === 'OFF') throw bad('POS_KIOSK_CALL_NUMBER_OFF', 'Bu kioskta numara alınmıyor. Menüyü yenileyin.');
  if (usesPlan(kiosk)) {
    // Plandan seçilen masanın adı uzun ya da boşluklu olabilir; adisyona masadaki yazılışıyla geçer.
    const tables = await tx.posTable.findMany({ where: { branchId, archivedAt: null, area: { archivedAt: null } }, select: { name: true } });
    const same = (form: (s: string) => string) => tables.filter((t) => nameKeys(form(t.name)).some((k) => nameKeys(form(value)).includes(k)));
    const [table] = same((s) => s);
    if (table) return table.name;
    // "masa3" yazan "Masa 3"ü söyler; iki masaya birden uyuyorsa seçim yapılmaz.
    const loose = same((s) => s.replace(/\s+/g, ''));
    if (loose.length === 1) return loose[0].name;
    if (!CALL_NUMBER.test(value)) throw bad('POS_CALL_NUMBER_INVALID', 'Bu masa artık yok. Masanızı yeniden seçin.');
  }
  if (!CALL_NUMBER.test(value)) throw bad('POS_CALL_NUMBER_INVALID', tmsg('Zil numarası en çok 12 karakter; harf, rakam ve tire.'));
  if (kiosk.callNumberKind === 'TABLE') return value;
  if (await callNumberClash(tx, branchId, value, { lock: !preview })) {
    // Başka müşterinin adisyon numarası kioska yazılmaz.
    throw new ConflictException({ statusCode: 409, code: 'POS_CALL_NUMBER_TAKEN', message: 'Bu numara şu an başka bir siparişte. Numaranızı kontrol edin.' });
  }
  return value;
}

/** Kiosk siparişinin türü. Fiyat önizlemesinde seçim henüz yapılmamış olabilir; o zaman paket sayılır. */
export function kioskOrderType(kiosk: KioskSettings, place: 'HERE' | 'TAKEAWAY' | 'STAFF' | undefined, preview: boolean, staffType?: string): 'DINE_IN' | 'TAKEAWAY' {
  if (place === 'STAFF' && !(kiosk.askPlace && staffType)) throw bad('POS_KIOSK_STAFF_OFF', tmsg('Bu kioskta personel siparişi kapalı. Menüyü yenileyin.'));
  if (place && !kiosk.askPlace) throw bad('POS_KIOSK_PLACE_OFF', 'Bu kioskta yer seçimi kapalı. Menüyü yenileyin.');
  if (!place && kiosk.askPlace && !preview) throw bad('POS_KIOSK_PLACE_REQUIRED', 'Burada mı yiyeceğinizi, paket mi alacağınızı seçin.');
  return place === 'HERE' ? 'DINE_IN' : 'TAKEAWAY';
}

type HomeEntry = { kind: 'ITEM'; id: string } | { kind: 'CATEGORY'; id: string; name: string; names?: Record<string, string>; path: string[]; imageUrl: string | null };
type MenuItem = { id: string; soldOut: boolean; availableAt?: string };

/** Kioska özel sıra: ürünün kendisi ya da üst kategorilerinden en yakını listede hangi sıradaysa. */
export function kioskOrder(kiosk: KioskSettings, cats: readonly VisibilityCategory[]) {
  const rank = new Map((kiosk.categoryIds ?? []).map((id, i) => [id, i]));
  return (categoryId: string | null) => {
    if (!categoryId || !rank.size) return rank.size;
    const chain = [categoryId, ...ancestors(cats, categoryId).map((c) => c.id).reverse()];
    const hit = chain.find((id) => rank.has(id));
    return hit ? rank.get(hit)! : rank.size;
  };
}

/** Kioskta açık olan üye girişi yolları; hiçbiri yoksa undefined. */
export function memberLoginOf(kiosk: KioskSettings, smsEnabled: boolean) {
  const mode = kiosk.memberLogin ?? 'OFF';
  const card = mode === 'CARD' || mode === 'BOTH', sms = smsEnabled && (mode === 'SMS' || mode === 'BOTH');
  // Harcama telefonla doğrulanan üyeye açıktır; SMS yoksa kioskta harcama da yoktur.
  return card || sms ? { card, sms, spend: sms && kiosk.memberSpend !== false } : undefined;
}

/** Kiosk ekranına giden ayar; hiçbiri doldurulmamışsa undefined (yanıt bugünküyle aynı kalır). */
export function kioskView(kiosk: KioskSettings, cats: readonly VisibilityCategory[], items: readonly MenuItem[], categoryOf: (itemId: string) => string | null, memberLogin?: ReturnType<typeof memberLoginOf>, staffType?: string, plan?: Awaited<ReturnType<typeof kioskPlan>>) {
  const open = items.filter((i) => !i.soldOut && !i.availableAt);
  const openIds = new Set(open.map((i) => i.id));
  // Satışa açık ürünü olan kategoriler (üst kategoriler dahil).
  const filled = new Set<string>();
  for (const c of new Set(open.map((i) => categoryOf(i.id)))) if (c) for (const id of [c, ...ancestors(cats, c).map((a) => a.id)]) filled.add(id);
  const home = (kiosk.home ?? []).flatMap((h): HomeEntry[] => {
    if (h.kind === 'ITEM') return openIds.has(h.id) ? [{ kind: 'ITEM', id: h.id }] : [];
    const cat = cats.find((c) => c.id === h.id);
    if (!cat || cat.archivedAt || !filled.has(cat.id)) return [];
    const names = i18nOf(cat.nameI18n);
    return [{ kind: 'CATEGORY', id: cat.id, name: cat.name, ...(Object.keys(names).length ? { names } : {}), path: [...ancestors(cats, cat.id).map((c) => c.name), cat.name], imageUrl: imageUrlOf(cat.imageKey ?? null) }];
  });
  const view = {
    ...(kiosk.outOfService ? { outOfService: true } : {}),
    ...(kiosk.idleSeconds ? { idleSeconds: kiosk.idleSeconds } : {}),
    ...(kiosk.callNumber && kiosk.callNumber !== 'OFF' ? { callNumber: { required: kiosk.callNumber === 'REQUIRED', kind: kiosk.callNumberKind ?? 'MARKER', maxLength: CALL_NUMBER_MAX, ...(plan ? { plan } : {}) } } : {}),
    ...(kiosk.askPlace ? { askPlace: true, ...(staffType ? { staffOrder: true } : {}) } : {}),
    ...(home.length ? { home } : {}),
    ...(memberLogin ? { memberLogin } : {}),
  };
  return Object.keys(view).length ? view : undefined;
}
