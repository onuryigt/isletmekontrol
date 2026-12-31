/**
 * Fiyatların toplu yazılması.
 *
 * Bir istek binlerce ürünün fiyatını değiştirebilir (Excel ile fiyat, sürüm
 * yayını, zamanı gelen ileri tarihli fiyatlar, geri alma). Ürün başına ayrı
 * sorgu işlem sınırını aşar; bu yüzden değişiklikler önce bellekte sırayla
 * uygulanır, `flush` hepsini birkaç sorguda yazar. Sıra önemlidir: aynı ürünün
 * önce yazılan şube fiyatı, sonra gelen varsayılan fiyatın geçmiş kaydını
 * etkiler.
 *
 * Ham SQL'e otomatik hesap filtresi eklenmez; koşullar hesabı kendileri yazar
 * (satır düzeyi güvenlik ikinci kilittir).
 */
import { NotFoundException } from '@nestjs/common';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { effectivePrice } from './catalog.service';
import { byItem } from './catalog-rows';
import { type MenuActor, MenuChanges, saleAt } from './menu-changes';
import { priceChangeId } from './price-change-id';
import { recordPriceChanges } from './sales-bridge';

export interface PriceActor {
  accountId: string;
  businessId: string;
  changedById: string | null;
  changedByName: string | null;
}

type Scope = { accountId: string; businessId: string };
export type BranchPrice = { branchId: string; price: number | null; available: boolean; taxRateBp?: number | null };
export type PricedItem = { id: string; name: string; code: string | null; price: number; active: boolean; archivedAt: Date | null; prices: BranchPrice[] };
type Change = Parameters<typeof recordPriceChanges>[2][number];

/** Fiyat değişikliğinin nedeni, anı ve kayıt kimliğini tekil kılan eki. */
export interface PriceNote {
  reason: string | null;
  at: Date;
  tag: string;
  /** Bildirimde işin adı ve türü; verilmezse yazımın bütünü tek toplu iştir. */
  work?: Partial<MenuActor>;
}

/** Kanal fiyatı hedefi (ürün): `pos_channel_prices.target`. */
export const itemTarget = (itemId: string) => `item:${itemId}`;

/** Okunduktan sonra silinmiş ürün: hiçbir şey yazılmadan işlem geri alınır. */
const allWritten = (count: number, expected: number) => {
  if (count !== expected) throw new NotFoundException('Kayıt bulunamadı.');
};

/**
 * Fiyatı yazılacak ürünleri işlem bitene kadar kilitler; okumadan önce çağrılır.
 * Okunan fiyata göre hesaplanan yazım, arada kaydedilen fiyatı ya da satış
 * durumunu ezmez. Kilit sırası kimliğe göredir: iki toplu yazım birbirini
 * kilitlemez. Satış kaydı bu kilidi beklemez. Fiyat sürümü kilidi de gerekiyorsa
 * o önce alınır (`lockVersions`).
 */
export async function lockItems(tx: Tx, accountId: string, ids: string[]) {
  await tx.$executeRaw`
    SELECT i.id FROM ${idList(ids)} JOIN pos_menu_items i ON i.id = w.id WHERE i.account_id = ${accountId}::uuid
    ORDER BY i.id FOR NO KEY UPDATE OF i`;
}

/** Yazılacak ürünler, kilitli ve bütün şube fiyatlarıyla (`include` binlerce üründe sorguyu taşırır, bkz. catalog-rows). */
export async function pricedItems(tx: Tx, { accountId, businessId }: Scope, ids: string[]) {
  const where = [...new Set(ids)];
  await lockItems(tx, accountId, where);
  const items = await tx.posMenuItem.findMany({ where: { id: { in: where }, businessId } });
  const pricesOf = byItem(await tx.posMenuItemPrice.findMany({ where: { itemId: { in: where } }, select: { itemId: true, branchId: true, price: true, available: true, taxRateBp: true } }));
  return new Map(items.map((i) => [i.id, { ...i, prices: pricesOf(i.id) as BranchPrice[] }]));
}

export async function saveTaxRates(tx: Tx, s: Scope, rows: { id: string; rate: number }[], name: string | null) {
  if (!rows.length) return;
  const n = await tx.$executeRaw`
    UPDATE pos_menu_items i SET tax_rate_bp = v.rate, updated_by_name = ${name}, updated_at = ${new Date()}::timestamp
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(id uuid, rate int)
    WHERE i.id = v.id AND i.account_id = ${s.accountId}::uuid AND i.business_id = ${s.businessId}::uuid`;
  allWritten(n, rows.length);
}

/**
 * Şube fiyatlarını ekler ya da günceller. `keepAvailable`: var olan kaydın
 * satış durumuna dokunulmaz, değer yalnız yeni kayda yazılır.
 */
export async function saveBranchPrices(tx: Tx, accountId: string, rows: { item: string; branch: string; price: number | null; available: boolean; name: string | null }[], keepAvailable: boolean) {
  if (!rows.length) return;
  const now = new Date();
  await tx.$executeRaw`
    INSERT INTO pos_menu_item_prices AS p (id, account_id, item_id, branch_id, price, available, updated_by_name, created_at, updated_at)
    SELECT gen_random_uuid(), ${accountId}::uuid, v.item, v.branch, v.price, v.available, v.name, ${now}::timestamp, ${now}::timestamp
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(item uuid, branch uuid, price int, available boolean, name text)
    ON CONFLICT (item_id, branch_id) DO UPDATE SET price = EXCLUDED.price,
      available = CASE WHEN ${keepAvailable} THEN p.available ELSE EXCLUDED.available END,
      updated_by_name = EXCLUDED.updated_by_name, updated_at = EXCLUDED.updated_at`;
}

/** Şubelerin KDV oranını yazar (null: ürünün oranı); fiyata ve satış durumuna dokunmaz. */
export async function saveBranchTaxes(tx: Tx, accountId: string, rows: { item: string; branch: string; rate: number | null }[], name: string | null) {
  if (!rows.length) return;
  const now = new Date();
  await tx.$executeRaw`
    INSERT INTO pos_menu_item_prices AS p (id, account_id, item_id, branch_id, tax_rate_bp, updated_by_name, created_at, updated_at)
    SELECT gen_random_uuid(), ${accountId}::uuid, v.item, v.branch, v.rate, ${name}, ${now}::timestamp, ${now}::timestamp
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS v(item uuid, branch uuid, rate int)
    ON CONFLICT (item_id, branch_id) DO UPDATE SET tax_rate_bp = EXCLUDED.tax_rate_bp,
      updated_by_name = EXCLUDED.updated_by_name, updated_at = EXCLUDED.updated_at`;
}

export class PriceWriter {
  private readonly items = new Map<string, PricedItem>();
  private readonly channelPrices = new Map<string, number>();
  private defaults = new Map<string, { id: string; price: number; name: string | null }>();
  private branches = new Map<string, Parameters<typeof saveBranchPrices>[2][number]>();
  private restored = new Map<string, Parameters<typeof saveBranchPrices>[2][number]>();
  private channels = new Map<string, { branch: string; channel: string; target: string; price: number }>();
  private changes: Change[] = [];
  private readonly menu = new MenuChanges();

  private constructor(
    private readonly tx: Tx,
    private readonly scope: Scope,
    /** İşletmenin açık şubeleri. */
    private readonly openBranches: string[],
  ) {}

  /** `channels`: kanal fiyatı değişecek ürünler; şu anki kanal fiyatları okunur. */
  static async open(tx: Tx, scope: Scope, channels: { itemId: string; branchId: string }[] = []) {
    const branches = await tx.branch.findMany({ where: { businessId: scope.businessId, archivedAt: null }, select: { id: true } });
    const w = new PriceWriter(tx, scope, branches.map((b) => b.id));
    if (channels.length) {
      const rows = await tx.posChannelPrice.findMany({
        where: { branchId: { in: [...new Set(channels.map((c) => c.branchId))] }, target: { in: [...new Set(channels.map((c) => itemTarget(c.itemId)))] } },
        select: { branchId: true, channel: true, target: true, price: true },
      });
      for (const r of rows) w.channelPrices.set(`${r.branchId}:${r.channel}:${r.target}`, r.price);
    }
    return w;
  }

  /** Ürünün bu yazımdaki son hâli; çağıranın nesnesi değişmez. */
  private state(item: PricedItem): PricedItem {
    let s = this.items.get(item.id);
    if (!s) this.items.set(item.id, (s = { ...item, prices: item.prices.map((p) => ({ ...p })) }));
    return s;
  }

  /** Kapsamdaki şu anki fiyat: kanal fiyatı, yoksa şubenin, yoksa ürünün fiyatı. */
  current(item: PricedItem, branchId: string | null, channel: string | null): number {
    const s = this.state(item);
    if (!branchId) return s.price;
    const own = channel ? this.channelPrices.get(`${branchId}:${channel}:${itemTarget(item.id)}`) : undefined;
    return own ?? effectivePrice(s, s.prices.find((p) => p.branchId === branchId)).price;
  }

  private readonly menuActor = (a: PriceActor, n: PriceNote): MenuActor => ({ id: a.changedById, name: a.changedByName, reason: n.reason, ...n.work });

  private note(a: PriceActor, item: PricedItem, branchId: string, oldPrice: number, newPrice: number, n: PriceNote, own = false) {
    this.changes.push({ branchId, externalId: priceChangeId(item.id, branchId, n.tag, own), productName: item.name, productCode: item.code, category: null, oldPrice, newPrice, reason: n.reason, changedById: a.changedById, changedByName: a.changedByName, changedAt: n.at });
  }

  /**
   * Varsayılan fiyatı değiştirir; kendi fiyatı olmayan şubelerde geçerli fiyat
   * değiştiği için o şubelere fiyat değişikliği yazılır. Fiyat değiştiyse `true`.
   */
  setDefault(a: PriceActor, item: PricedItem, price: number, n: PriceNote): boolean {
    const s = this.state(item);
    if (s.price === price) return false;
    const own = new Set(s.prices.filter((p) => p.price !== null).map((p) => p.branchId));
    for (const b of this.openBranches) if (!own.has(b)) this.note(a, s, b, s.price, price, n);
    const shut = new Set(s.prices.filter((p) => p.price !== null || !p.available).map((p) => p.branchId));
    if (s.active && !s.archivedAt) this.menu.add(this.menuActor(a, n), this.openBranches.filter((b) => !shut.has(b)), s.id, s.price, price);
    this.defaults.set(s.id, { id: s.id, price, name: a.changedByName || this.defaults.get(s.id)?.name || null });
    s.price = price;
    return true;
  }

  /** Bir şubenin fiyatını değiştirir (satış durumu korunur). Geçerli fiyat değiştiyse `true`. */
  setBranch(a: PriceActor, item: PricedItem, branchId: string, price: number, n: PriceNote): boolean {
    const s = this.state(item);
    const prev = s.prices.find((p) => p.branchId === branchId);
    const before = effectivePrice(s, prev).price;
    const available = prev?.available ?? true;
    this.branches.set(`${s.id}:${branchId}`, { item: s.id, branch: branchId, price, available, name: a.changedByName });
    if (prev) prev.price = price;
    else s.prices.push({ branchId, price, available });
    if (before === price) return false;
    this.note(a, s, branchId, before, price, n, true);
    if (s.active && !s.archivedAt && available) this.menu.add(this.menuActor(a, n), [branchId], s.id, before, price);
    return true;
  }

  /** Şubenin fiyatını (null: ana fiyat geçerli) ve satış durumunu birlikte yazar; boş kalan kaydı silmek çağıranın işidir. */
  restoreBranch(a: PriceActor, item: PricedItem, branchId: string, next: { price: number | null; available: boolean }, n: PriceNote) {
    const s = this.state(item);
    const prev = s.prices.find((p) => p.branchId === branchId);
    const before = effectivePrice(s, prev).price;
    const sold = saleAt(s, branchId);
    if (prev) Object.assign(prev, next);
    else s.prices.push({ branchId, ...next });
    this.restored.set(`${s.id}:${branchId}`, { item: s.id, branch: branchId, ...next, name: a.changedByName });
    const after = effectivePrice(s, next).price;
    if (after !== before) this.note(a, s, branchId, before, after, n, true);
    this.menu.add(this.menuActor(a, n), [branchId], s.id, sold, saleAt(s, branchId));
  }

  /** menu2: ürünün bir şubedeki satış kanalı fiyatı (`pos_channel_prices`). Fiyat değiştiyse `true`. */
  setChannel(a: PriceActor, item: PricedItem, branchId: string, channel: string, price: number, n: PriceNote): boolean {
    const row = { branch: branchId, channel, target: itemTarget(item.id), price };
    const key = `${branchId}:${channel}:${row.target}`;
    if (this.channelPrices.get(key) === price) return false;
    if (saleAt(this.state(item), branchId) !== null) this.menu.add(this.menuActor(a, n), [branchId], item.id, this.current(item, branchId, channel), price, channel);
    this.channelPrices.set(key, price);
    this.channels.set(key, row);
    return true;
  }

  async flush() {
    const { tx, scope } = this;
    if (this.defaults.size) {
      const n = await tx.$executeRaw`
        UPDATE pos_menu_items i SET price = v.price, updated_by_name = COALESCE(v.name, i.updated_by_name), updated_at = ${new Date()}::timestamp
        FROM jsonb_to_recordset(${JSON.stringify([...this.defaults.values()])}::jsonb) AS v(id uuid, price int, name text)
        WHERE i.id = v.id AND i.account_id = ${scope.accountId}::uuid AND i.business_id = ${scope.businessId}::uuid`;
      allWritten(n, this.defaults.size);
    }
    await saveBranchPrices(tx, scope.accountId, [...this.branches.values()], true);
    await saveBranchPrices(tx, scope.accountId, [...this.restored.values()], false);
    if (this.channels.size) {
      await tx.$executeRaw`
        INSERT INTO pos_channel_prices (id, account_id, branch_id, channel, target, price, created_at)
        SELECT gen_random_uuid(), ${scope.accountId}::uuid, v.branch, v.channel, v.target, v.price, ${new Date()}::timestamp
        FROM jsonb_to_recordset(${JSON.stringify([...this.channels.values()])}::jsonb) AS v(branch uuid, channel text, target text, price int)
        ON CONFLICT (branch_id, channel, target) DO UPDATE SET price = EXCLUDED.price`;
    }
    await recordPriceChanges(tx, scope, this.changes);
    await this.menu.save(tx, scope);
    this.defaults = new Map();
    this.branches = new Map();
    this.restored = new Map();
    this.channels = new Map();
    this.changes = [];
  }
}
