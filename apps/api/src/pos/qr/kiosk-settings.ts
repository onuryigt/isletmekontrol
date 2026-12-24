/**
 * Kioska özel ayarlar. QR menü ayarından ayrı durur: QR ayarını kaydeden ekran
 * bunları silemez, kiosk ayarı da QR menüyü değiştirmez.
 */
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import { i18nOf, imageUrlOf } from '../catalog-extras';
import { saveSettings, settings, type BranchScope } from '../delivery/settings';
import { ancestors } from '../menu-tree';
import type { KioskSettings, KioskSettingsDto } from './kiosk-settings.dto';
import type { VisibilityCategory } from './visibility';

export const CALL_NUMBER_MAX = 12;
const CALL_NUMBER = /^[0-9A-Za-zÇĞİÖŞÜçğıöşü-]{1,12}$/;
const bad = (code: string, message: string) => new BadRequestException({ statusCode: 400, code, message });

export async function readKiosk(tx: Tx, s: BranchScope) {
  const kiosk = (await settings(tx, s)).kiosk ?? {};
  // Silinen ya da arşivlenen kayıt geri verilmez ki ekran listeyi olduğu gibi kaydedebilsin.
  const { categories, items } = await references(tx, s, kiosk);
  return {
    outOfService: kiosk.outOfService ?? false, idleSeconds: kiosk.idleSeconds ?? null,
    callNumber: kiosk.callNumber ?? 'OFF', callNumberKind: kiosk.callNumberKind ?? 'MARKER',
    suggestions: kiosk.suggestions ?? true, theme: kiosk.theme ?? null, color: kiosk.color ?? null,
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
  const before = cfg.kiosk ?? {};
  const known = await references(tx, s, { categoryIds: dto.categoryIds ?? [], home: dto.home ?? [] });
  if (dto.categoryIds?.some((id) => !known.categories.has(id)) || dto.home?.some((h) => !(h.kind === 'CATEGORY' ? known.categories : known.items).has(h.id))) {
    throw bad('POS_KIOSK_REFERENCE', 'Seçilen kategori ya da ürün bu işletmede yok.');
  }
  const next: Record<string, unknown> = { ...before };
  const changed: string[] = [];
  for (const [key, value] of Object.entries(dto)) {
    if (value === undefined) continue;
    const old = JSON.stringify(next[key]);
    if (value === null || (Array.isArray(value) && !value.length)) delete next[key];
    else next[key] = value;
    if (JSON.stringify(next[key]) !== old) changed.push(key);
  }
  cfg.kiosk = next as KioskSettings;
  await saveSettings(tx, s, cfg);
  if (changed.length) {
    await audit(tx, access, { action: 'pos.kiosk_settings', entityType: 'Branch', entityId: s.branchId, meta: { changed, outOfService: !!cfg.kiosk.outOfService } });
  }
  return readKiosk(tx, s);
}

export function checkInService(kiosk: KioskSettings) {
  if (kiosk.outOfService) throw new ForbiddenException({ statusCode: 403, code: 'POS_KIOSK_OUT_OF_SERVICE', message: 'Kiosk şu an hizmet dışı. Siparişinizi kasadan verin.' });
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
  if (!CALL_NUMBER.test(value)) throw bad('POS_CALL_NUMBER_INVALID', tmsg('Zil numarası en çok 12 karakter; harf, rakam ve tire.'));
  if (kiosk.callNumberKind === 'TABLE') return value;
  // İki kiosk aynı işaretçiyi aynı anda alamasın.
  if (!preview) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-call-number:' + branchId},0))`;
  if (await tx.posTicket.findFirst({ where: { branchId, status: 'OPEN', callNumber: value }, select: { id: true } })) {
    // Başka müşterinin adisyon numarası kioska yazılmaz.
    throw new ConflictException({ statusCode: 409, code: 'POS_CALL_NUMBER_TAKEN', message: 'Bu numara şu an başka bir siparişte. Numaranızı kontrol edin.' });
  }
  return value;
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

/** Kiosk ekranına giden ayar; hiçbiri doldurulmamışsa undefined (yanıt bugünküyle aynı kalır). */
export function kioskView(kiosk: KioskSettings, cats: readonly VisibilityCategory[], items: readonly MenuItem[], categoryOf: (itemId: string) => string | null) {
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
    ...(kiosk.callNumber && kiosk.callNumber !== 'OFF' ? { callNumber: { required: kiosk.callNumber === 'REQUIRED', kind: kiosk.callNumberKind ?? 'MARKER', maxLength: CALL_NUMBER_MAX } } : {}),
    ...(home.length ? { home } : {}),
  };
  return Object.keys(view).length ? view : undefined;
}
