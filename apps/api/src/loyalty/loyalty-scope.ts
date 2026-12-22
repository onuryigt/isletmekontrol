/**
 * Sadakatte ürün seçimi (isletme-157/160): hangi ürün ve kategoriler damga ya
 * da puan kazandırır, hangileri ödül olabilir ya da üye indirimi alır.
 *
 * Seçim geçmişiyle saklanır. Adisyon, açıldığı anda geçerli olan seçimi
 * kullanır: kural değişince açık masanın hesabı değişmez, kesintide yapılan
 * satış sonradan gelince de o anın kuralıyla hesaplanır. Seçilen kategori alt
 * kategorilerini kapsar. Seçenek ve menü bileşeni ana ürünle değerlendirilir.
 */
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { categoryParents, viewAllows } from '../pos/qr/menu-rules';
import { earnFor, ProgramRules } from './loyalty';

export type ScopeSide = { itemIds: string[]; categoryIds: string[] };
export type LoyaltyScope = { earn: ScopeSide | null; reward: ScopeSide | null };
type Named = { id: string; name: string };
export type ScopeSideView = { all: boolean; items: Named[]; categories: Named[] };
/** ALL: her ürün; SELECTED: seçilenler; PRODUCT: ürün puanı listeleri. */
export type LoyaltyProducts = { mode: 'ALL' | 'SELECTED' | 'PRODUCT'; earn: ScopeSideView; reward: ScopeSideView };

const NONE: LoyaltyScope = { earn: null, reward: null };
const ALL: ScopeSideView = { all: true, items: [], categories: [] };
/** Boş seçim "bütün ürünler" demektir. */
const sideOf = (v: ScopeSide | null | undefined): ScopeSide | null =>
  v && (v.itemIds.length || v.categoryIds.length) ? { itemIds: [...v.itemIds].sort(), categoryIds: [...v.categoryIds].sort() } : null;

/** Verilen anda geçerli seçim. */
export async function scopeAt(tx: Tx, businessId: string, at = new Date()): Promise<LoyaltyScope> {
  const row = await tx.loyaltyScope.findFirst({ where: { businessId, validFrom: { lte: at } }, orderBy: [{ validFrom: 'desc' }, { createdAt: 'desc' }] });
  return row ? { earn: row.earn as ScopeSide | null, reward: row.reward as ScopeSide | null } : NONE;
}

/** Adisyonun başladığı an: kesintide açıldıysa cihazın saati, değilse sunucununki. */
export const ticketStart = (t: { openedAt: Date; clientOpenedAt?: Date | null; offline?: boolean }) => (t.offline ? (t.clientOpenedAt ?? t.openedAt) : t.openedAt);

/** Seçimi kaydeder. Gönderilmeyen taraf aynen kalır (eski ekran seçimi silmez); `null` ya da boş liste bütün ürünlerdir. */
export async function saveScope(
  tx: Tx,
  who: { accountId: string; businessId: string; membershipId: string | null; name: string },
  dto: { earnScope?: ScopeSide | null; rewardScope?: ScopeSide | null },
) {
  const { accountId, businessId } = who;
  const cur = await scopeAt(tx, businessId);
  const next: LoyaltyScope = {
    earn: dto.earnScope === undefined ? cur.earn : sideOf(dto.earnScope),
    reward: dto.rewardScope === undefined ? cur.reward : sideOf(dto.rewardScope),
  };
  const same = (a: ScopeSide | null, b: ScopeSide | null) => a === b || (!!a && !!b && a.itemIds.join() === b.itemIds.join() && a.categoryIds.join() === b.categoryIds.join());
  if (same(cur.earn, next.earn) && same(cur.reward, next.reward)) return next;
  // Yalnız gönderilen taraf denetlenir: öbür tarafta sonradan silinmiş ürün kalmışsa kayıt takılmaz.
  const sent = [dto.earnScope && next.earn, dto.rewardScope && next.reward].filter((s): s is ScopeSide => !!s);
  const itemIds = [...new Set(sent.flatMap((s) => s.itemIds))];
  const categoryIds = [...new Set(sent.flatMap((s) => s.categoryIds))];
  if (itemIds.length !== (await tx.posMenuItem.count({ where: { businessId, id: { in: itemIds } } }))) throw new BadRequestException('Seçilen ürün bu işletmede bulunamadı. Listeyi yenileyin.');
  if (categoryIds.length !== (await tx.posMenuCategory.count({ where: { businessId, id: { in: categoryIds } } }))) throw new BadRequestException('Seçilen kategori bu işletmede bulunamadı. Listeyi yenileyin.');
  const json = (v: ScopeSide | null) => v ?? Prisma.DbNull;
  await tx.loyaltyScope.create({ data: { accountId, businessId, validFrom: new Date(), earn: json(next.earn), reward: json(next.reward), createdById: who.membershipId, createdByName: who.name } });
  return next;
}

/** Menü ürünü seçime giriyor mu? Tanımsız ürün, seçim varken girmez. */
export async function scopeTest(tx: Tx, businessId: string, side: ScopeSide | null, itemIds: (string | null)[]): Promise<(itemId: string | null) => boolean> {
  if (!side) return () => true;
  const ids = [...new Set(itemIds.filter((x): x is string => !!x))];
  const items = await tx.posMenuItem.findMany({ where: { businessId, id: { in: ids } }, select: { id: true, menuCategoryId: true } });
  const parents = side.categoryIds.length ? await categoryParents(tx, businessId) : new Map<string, string | null>();
  const inside = new Set(items.filter((i) => viewAllows(side, i, parents)).map((i) => i.id));
  return (id) => !!id && inside.has(id);
}

/** Başka kasadan gelen satışta seçime giren tutar: satır, ürün anahtarıyla menüye eşleşirse sayılır. */
export async function saleEligible(tx: Tx, sale: { id: string; businessId: string; total: number }, side: ScopeSide): Promise<number> {
  const rows = await tx.saleItem.findMany({ where: { saleId: sale.id, treat: false }, select: { productKey: true, total: true } });
  const keys = [...new Set(rows.map((r) => r.productKey).filter((k): k is string => !!k))];
  const items = await tx.posMenuItem.findMany({ where: { businessId: sale.businessId, productKey: { in: keys } }, select: { id: true, productKey: true } });
  const idOf = new Map(items.map((i) => [i.productKey, i.id]));
  const inside = await scopeTest(tx, sale.businessId, side, items.map((i) => i.id));
  const sum = rows.reduce((a, r) => a + (inside(idOf.get(r.productKey ?? '') ?? null) ? r.total : 0), 0);
  return Math.max(0, Math.min(sale.total, sum));
}

// ---- Kapanan adisyonun kazanımı ----

/** Kapanıştaki kazandıran kalem: `cut` ödülle ya da ikramla karşılanan, `amount` kazandıran tutar. */
export type ScopedRow = { lineId: string; quantity: number; cut: number; amount: number };
export type ScopedRules = Pick<ProgramRules, 'type' | 'earnRateBp' | 'minSpend'>;

type EarnLine = { id: string; parentLineId: string | null; menuItemId: string | null; quantity: unknown };
type EarnPayment = { kind: string; status: string; allocation: unknown };

/** Seçilen kalemlerin ödenen tutarı. Ödül, ikram ve personel puanıyla karşılanan pay kazandırmaz. */
export function scopedRows(lines: EarnLine[], net: (lineId: string) => number, payments: EarnPayment[], inside: (itemId: string | null) => boolean): ScopedRow[] {
  const cuts = new Map<string, number>();
  for (const p of payments) {
    if (p.status !== 'SUCCESS' || !['STAFF_POINTS', 'LOYALTY', 'UNPAID'].includes(p.kind)) continue;
    for (const r of (p.allocation ?? []) as { lineId: string; amount: number }[]) cuts.set(r.lineId, (cuts.get(r.lineId) ?? 0) + r.amount);
  }
  return lines.flatMap((l) => {
    if (l.parentLineId || !inside(l.menuItemId)) return [];
    const all = Math.max(0, net(l.id));
    const cut = Math.min(all, cuts.get(l.id) ?? 0);
    return all > cut ? [{ lineId: l.id, quantity: Number(l.quantity), cut, amount: all - cut }] : [];
  });
}

/** İade edilen adetlerle geri alınacak toplam kazanım. Aynı kalemde önce ödül olan pay döner. */
export function scopedReturn(rules: ScopedRules, rows: ScopedRow[], points: number, quantities: Map<string, number>): number {
  const total = rows.reduce((a, r) => a + r.amount, 0);
  if (points <= 0 || total <= 0) return 0;
  const back = rows.reduce((a, r) => {
    const part = r.quantity > 0 ? Math.min(1, (quantities.get(r.lineId) ?? 0) / r.quantity) : 0;
    return a + Math.max(0, Math.round((r.amount + r.cut) * part) - r.cut);
  }, 0);
  // Damga, kalan alışveriş hâlâ damga kazandırıyorsa durur.
  if (rules.type === 'STAMP') return earnFor({ ...rules, stampThreshold: 0, discountRateBp: 0, discountCap: null, discountFrequency: '' }, total - back) ? 0 : points;
  return Math.round(points * (Math.min(back, total) / total));
}

// ---- Okuma ----

/** Ürün puanı kullanılıyorsa seçim yerine onun listeleri geçerlidir. */
async function productLists(tx: Tx, businessId: string, type: string): Promise<LoyaltyScope | null> {
  if (type !== 'POINTS') return null;
  const policy = await tx.posOpsPolicy.findUnique({ where: { businessId }, select: { loyaltyRules: true } });
  const rules = policy?.loyaltyRules as { productMode?: boolean; earn?: { itemId: string }[]; rewards?: { itemId: string }[] } | null;
  if (!rules?.productMode) return null;
  const side = (list?: { itemId: string }[]) => ({ itemIds: (list ?? []).map((r) => r.itemId), categoryIds: [] });
  return { earn: side(rules.earn), reward: side(rules.rewards) };
}

/** Şu an geçerli kural: üyeye, QR menüye ve panele gösterilir. */
export async function currentScope(tx: Tx, businessId: string, type: string, at = new Date()): Promise<LoyaltyScope & { mode: LoyaltyProducts['mode'] }> {
  const lists = await productLists(tx, businessId, type);
  if (lists) return { ...lists, mode: 'PRODUCT' };
  const scope = await scopeAt(tx, businessId, at);
  return { ...scope, mode: scope.earn || scope.reward ? 'SELECTED' : 'ALL' };
}

/** Seçimin adlarıyla görünümü (arşivdeki ve silinen ürün listelenmez). */
export async function loyaltyProducts(tx: Tx, businessId: string, type: string): Promise<LoyaltyProducts> {
  const { mode, earn, reward } = await currentScope(tx, businessId, type);
  const sides = [earn, reward].filter((s): s is ScopeSide => !!s);
  if (!sides.length) return { mode, earn: ALL, reward: ALL };
  const where = (ids: string[]) => ({ where: { businessId, archivedAt: null, id: { in: ids } }, select: { id: true, name: true }, orderBy: { name: 'asc' as const } });
  const items = await tx.posMenuItem.findMany(where(sides.flatMap((s) => s.itemIds)));
  const categories = await tx.posMenuCategory.findMany(where(sides.flatMap((s) => s.categoryIds)));
  const view = (s: ScopeSide | null): ScopeSideView => (s ? { all: false, items: items.filter((i) => s.itemIds.includes(i.id)), categories: categories.filter((c) => s.categoryIds.includes(c.id)) } : ALL);
  return { mode, earn: view(earn), reward: view(reward) };
}

/** Seçim dışındaki ürüne ödül verilmez (422). */
export const REWARD_NONE = tmsg('Adisyonda sadakat ödülü olarak verilebilecek ürün yok.');
