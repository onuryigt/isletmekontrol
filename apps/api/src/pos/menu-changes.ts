/**
 * Menü ve fiyat değişikliğini bildirim kuyruğuna yazar (`pos_menu_changes`).
 *
 * Değişiklik, ürünün bir şubedeki satış fiyatının önceki ve sonraki hâlidir;
 * `null` o şubede satışta olmadığını söyler. Böylece fiyat, yeni ürün, arşiv ve
 * satışa kapama aynı biçimde yazılır, kapalı olduğu şube etkilenmiş sayılmaz.
 * Kayıt işi yapan işlemin içindedir: iş geri alınırsa bildirim de oluşmaz.
 * Alıcıları ve metni `menu-change-notices.service.ts` kurar.
 */
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { effectivePrice } from './catalog.service';

type Scope = { accountId: string; businessId: string };

/** Değişikliği yapan ve değişikliğin hangi işe ait olduğu. */
export interface MenuActor {
  /** Üyelik; kendi yaptığı değişiklik ona bildirilmez. */
  id: string | null;
  name: string | null;
  reason?: string | null;
  /** Tek tek düzenleme: aynı kişinin art arda kayıtları tek bildirimde birleşir. Verilmezse işlemin bütünü bir toplu iştir. */
  single?: boolean;
  /** Bir işlem birden çok işi uyguluyorsa (zamanı gelen fiyatlar) işin adı. */
  batch?: string;
  scheduled?: boolean;
}

/** Ürün kartından ya da şube fiyatından tek tek yazan kişi; dış programın istekleri de biriktirilir. */
export const editor = (a: { membershipId: string | null }, name: string | null, reason?: string | null): MenuActor => ({ id: a.membershipId, name, reason, single: true });

export interface SaleState {
  price: number;
  active: boolean;
  archivedAt: Date | null;
  prices: { branchId: string; price: number | null; available: boolean }[];
}

/** Şubedeki satış fiyatı; ürün orada satılmıyorsa `null`. */
export function saleAt(item: SaleState | undefined, branchId: string): number | null {
  if (!item) return null;
  const e = effectivePrice(item, item.prices.find((p) => p.branchId === branchId));
  return e.available ? e.price : null;
}

/** [sıra, ürün, kanal, önceki, yeni] */
export type ChangeEntry = [number, string, string | null, number | null, number | null];

export class MenuChanges {
  private readonly works = new Map<string, { by: MenuActor; groups: Map<string, { branchIds: string[]; entries: ChangeEntry[] }> }>();
  private seq = 0;

  add(by: MenuActor, branchIds: string[], itemId: string, before: number | null, after: number | null, channel: string | null = null) {
    if (before === after || !branchIds.length) return;
    const key = by.batch ?? '';
    let work = this.works.get(key);
    if (!work) this.works.set(key, (work = { by, groups: new Map() }));
    // Varsayılan fiyat bütün şubeleri aynı değiştirir: şube başına ayrı liste tutulmaz.
    const sig = branchIds.length === 1 ? branchIds[0] : branchIds.join();
    let group = work.groups.get(sig);
    if (!group) work.groups.set(sig, (group = { branchIds, entries: [] }));
    group.entries.push([this.seq++, itemId, channel, before, after]);
  }

  async save(tx: Tx, { accountId, businessId }: Scope) {
    const rows = [...this.works.values()].flatMap(({ by, groups }) =>
      [...groups.values()].map((g) => ({
        batch: by.batch ?? (by.single ? `one:${by.id ?? by.name ?? ''}` : null), single: !!by.single, scheduled: !!by.scheduled,
        actor: by.id, name: by.name, reason: by.reason || null, branches: g.branchIds, changes: g.entries,
      })),
    );
    this.works.clear();
    if (!rows.length) return;
    // Adı verilmeyen toplu işin kimliği veritabanı işlemidir: aynı istekteki fiyat ve satış durumu tek bildirimde birleşir.
    await tx.$executeRaw`
      INSERT INTO pos_menu_changes (account_id, business_id, batch, single, scheduled, actor_id, actor_name, reason, branch_ids, changes)
      SELECT ${accountId}::uuid, ${businessId}::uuid, COALESCE(v.batch, 'tx:' || pg_current_xact_id()::text), v.single, v.scheduled, v.actor, v.name, v.reason, v.branches, v.changes
      FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(batch text, single boolean, scheduled boolean, actor uuid, name text, reason text, branches uuid[], changes jsonb)`;
  }
}

async function openBranches(tx: Tx, businessId: string) {
  return (await tx.branch.findMany({ where: { businessId, archivedAt: null }, select: { id: true } })).map((b) => b.id);
}

async function states(tx: Tx, { accountId }: Scope, ids: string[]): Promise<Map<string, SaleState>> {
  if (!ids.length) return new Map();
  const items = await tx.$queryRaw<{ id: string; price: number; active: boolean; archivedAt: Date | null }[]>`
    SELECT i.id::text AS id, i.price, i.active, i.archived_at AS "archivedAt" FROM ${idList(ids)} JOIN pos_menu_items i ON i.id = w.id WHERE i.account_id = ${accountId}::uuid`;
  const prices = await tx.$queryRaw<{ itemId: string; branchId: string; price: number | null; available: boolean }[]>`
    SELECT p.item_id::text AS "itemId", p.branch_id::text AS "branchId", p.price, p.available FROM ${idList(ids)} JOIN pos_menu_item_prices p ON p.item_id = w.id WHERE p.account_id = ${accountId}::uuid`;
  const out = new Map<string, SaleState>(items.map((i) => [i.id, { ...i, prices: [] }]));
  for (const p of prices) out.get(p.itemId)?.prices.push(p);
  return out;
}

/** Ürünlerin satış durumunu işten önce ve sonra okur, farkı kuyruğa yazar. Çağıran ürünleri kilitler (`lockItems`): araya giren başkasının değişikliği bu işin sayılmasın. */
export async function trackMenu<T>(tx: Tx, scope: Scope, by: MenuActor, ids: string[], work: () => Promise<T>): Promise<T> {
  const before = await states(tx, scope, ids);
  const result = await work();
  await diff(tx, scope, by, ids, before, await states(tx, scope, ids));
  return result;
}

/** Yeni açılan ürünler. `except`: sonucu ayrıca bildirilen şube. */
export async function noteNewItems(tx: Tx, scope: Scope, by: MenuActor, ids: string[], except?: string) {
  await diff(tx, scope, by, ids, new Map(), await states(tx, scope, ids), except);
}

async function diff(tx: Tx, scope: Scope, by: MenuActor, ids: string[], before: Map<string, SaleState>, after: Map<string, SaleState>, except?: string) {
  if (!ids.length) return;
  const branches = (await openBranches(tx, scope.businessId)).filter((b) => b !== except);
  const out = new MenuChanges();
  for (const id of new Set(ids)) {
    const [a, b] = [before.get(id), after.get(id)];
    const own = new Set([...(a?.prices ?? []), ...(b?.prices ?? [])].map((p) => p.branchId));
    const common = branches.filter((x) => !own.has(x));
    if (common.length) out.add(by, common, id, saleAt(a, common[0]), saleAt(b, common[0]));
    for (const x of branches) if (own.has(x)) out.add(by, [x], id, saleAt(a, x), saleAt(b, x));
  }
  await out.save(tx, scope);
}

/** Ürünün satış kanalı fiyatı (`pos_channel_prices`) değişirken fark kuyruğa yazılır; ürünün satılmadığı şube etkilenmez. */
export async function trackChannel<T>(tx: Tx, scope: Scope, by: MenuActor, itemId: string, branchIds: string[], channel: string, work: () => Promise<T>): Promise<T> {
  const read = async () => new Map((await tx.posChannelPrice.findMany({ where: { branchId: { in: branchIds }, channel, target: `item:${itemId}` }, select: { branchId: true, price: true } })).map((r) => [r.branchId, r.price]));
  const before = await read();
  const result = await work();
  const after = await read();
  const item = (await states(tx, scope, [itemId])).get(itemId);
  const out = new MenuChanges();
  for (const b of branchIds) {
    const base = saleAt(item, b);
    if (base !== null) out.add(by, [b], itemId, before.get(b) ?? base, after.get(b) ?? base, channel);
  }
  await out.save(tx, scope);
  return result;
}
