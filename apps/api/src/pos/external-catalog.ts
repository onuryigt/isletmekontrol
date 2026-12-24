/**
 * Dış programdan katalog yazma: ortak türler, dış kodlar ve fiyat.
 *
 * Satır satır sonuçlanır: hatalı satır yazılmaz, ötekileri engellemez. Aynı
 * satır yeniden gelirse hiçbir şey değişmez; fiyat geçmişine ve işlem kaydına
 * yalnız gerçekten değişen satır düşer. Fiyat, panelden girilen fiyatla aynı
 * kurallara uyar: fiyat versiyonu açıksa taslağa yazılır, yayını bekler.
 */
import { randomUUID } from 'node:crypto';

import type { AuditEntry } from '../audit/audit';
import { auditMany } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { applyBranchPrices, effectivePrice } from './catalog.service';
import { applyDuePrices } from './price-schedule';
import { draftPrices, lockDrafting, priceVersioningOn } from './price-versions.service';
import { type PricedItem, pricedItems, PriceWriter } from './price-writer';
import { lockPriceBatches } from './catalog-d1b.service';

/** Yazan: API anahtarı. `name` fiyat geçmişinde ve ürün kartında görünür. */
export interface ExternalActor {
  accountId: string;
  userId: null;
  membershipId: null;
  name: string;
  keyPrefix: string;
}

export interface RowError {
  /** Satırın istekteki sırası, 0'dan. */
  index: number;
  externalId: string;
  code: string;
  message: string;
  /** Çakışan ya da bulunan Roof kaydı. */
  id?: string;
}

export interface WriteResult {
  received: number;
  created: number;
  updated: number;
  unchanged: number;
  failed: number;
  /** Fiyatı taslağa yazılan ve yayın bekleyen satır (fiyat versiyonu açıkken). */
  drafted: number;
  errors: RowError[];
}

export class RowFail extends Error {
  constructor(readonly code: string, message: string, readonly id?: string) {
    super(message);
  }
}

export type RowOutcome = 'created' | 'updated' | 'unchanged';

/** Satırların sonucunu toplar. Aynı dış kod bir istekte ikinci kez gelirse satır hatasıdır. */
export class RowReport {
  private readonly errors: RowError[] = [];
  private readonly outcomes = new Map<string, RowOutcome>();
  private readonly seen = new Set<string>();
  drafted = 0;

  constructor(private readonly received: number) {}

  row(index: number, externalId: string, fn: () => RowOutcome) {
    try {
      if (this.seen.has(externalId)) throw new RowFail('DUPLICATE', tmsg('Bu dış kod istekte birden çok kez var.'));
      this.seen.add(externalId);
      this.outcomes.set(externalId, fn());
    } catch (e) {
      if (!(e instanceof RowFail)) throw e;
      this.errors.push({ index, externalId, code: e.code, message: e.message, ...(e.id ? { id: e.id } : {}) });
    }
  }

  /** Fiyatı sonradan yazılan satır değişmiş sayılır. */
  touch(externalId: string) {
    if (this.outcomes.get(externalId) === 'unchanged') this.outcomes.set(externalId, 'updated');
  }

  result(): WriteResult {
    const count = (o: RowOutcome) => [...this.outcomes.values()].filter((x) => x === o).length;
    return { received: this.received, created: count('created'), updated: count('updated'), unchanged: count('unchanged'), failed: this.errors.length, drafted: this.drafted, errors: this.errors };
  }
}

export const toMinor = (v: number) => Math.round(v * 100);
export const via = (a: ExternalActor, externalId: string) => ({ via: 'API', keyPrefix: a.keyPrefix, externalId });

export const priceMeta = (oldPrice: number, newPrice: number, draft: boolean) => ({ oldPrice, newPrice, ...(draft ? { priceDraft: true } : {}) });

/** Değişen alanlar: { alan: { before, after } }. */
export function fieldChanges<T extends object>(before: T, after: T, keys: (keyof T)[]) {
  return Object.fromEntries(keys.filter((k) => before[k] !== after[k]).map((k) => [k, { before: before[k], after: after[k] }]));
}

// ---- Dış kodlar ----

export type CodeKind = 'ITEM' | 'GROUP' | 'OPTION';
const TARGET = { ITEM: 'itemId', GROUP: 'groupId', OPTION: 'optionId' } as const;

export interface CodeRow {
  scopeId: string;
  externalId: string;
  target: string;
}

export async function loadCodes(tx: Tx, kind: CodeKind, scopeIds: string[]): Promise<CodeRow[]> {
  const rows = await tx.posExternalCode.findMany({ where: { kind, scopeId: { in: scopeIds } }, select: { scopeId: true, externalId: true, itemId: true, groupId: true, optionId: true } });
  return rows.map((r) => ({ scopeId: r.scopeId, externalId: r.externalId, target: r[TARGET[kind]]! }));
}

/** Kodu hedefe bağlar; hedefin eski kodu varsa yenisi yerine geçer. */
export async function saveCodes(tx: Tx, accountId: string, kind: CodeKind, rows: CodeRow[]) {
  if (!rows.length) return;
  await tx.posExternalCode.deleteMany({ where: { [TARGET[kind]]: { in: rows.map((r) => r.target) } } });
  await tx.posExternalCode.createMany({ data: rows.map((r) => ({ id: randomUUID(), accountId, kind, scopeId: r.scopeId, externalId: r.externalId, [TARGET[kind]]: r.target })) });
}

// ---- Fiyat ----

type Scope = { accountId: string; businessId: string };

/** Fiyat yazacak işlem, ürünleri kilitlemeden önce çağırır: toplu fiyatla aynı kilit sırası; zamanı gelmiş fiyat sonradan bunu ezmez. */
export async function lockPrices(tx: Tx, s: Scope) {
  await lockPriceBatches(tx, s.businessId);
  await lockDrafting(tx, s.businessId);
  await applyDuePrices(tx, s.accountId, s.businessId);
}

/** Açık taslakta bu kapsam için bekleyen fiyatlar (ürün → fiyat). */
async function pendingPrices(tx: Tx, businessId: string, branchId: string | null) {
  const draft = await tx.posPriceVersion.findFirst({ where: { businessId, status: 'DRAFT' }, select: { id: true } });
  if (!draft) return new Map<string, number>();
  const rows = await tx.posPriceVersionItem.findMany({ where: { versionId: draft.id, branchId, channel: null }, select: { itemId: true, newPrice: true } });
  return new Map(rows.map((r) => [r.itemId, r.newPrice]));
}

export interface PriceRow {
  externalId: string;
  item: PricedItem;
  price: number;
}

/**
 * Varsayılan fiyatlar. Fiyat versiyonu açıkken taslağa yazılır; şu anki fiyat
 * gönderilirse taslakta bekleyen eski istek kaldırılır. Değişen satırların
 * dış kodu `live` (hemen geçti) ya da `draft` olarak döner.
 */
export async function writeDefaultPrices(tx: Tx, a: ExternalActor, businessId: string, rows: PriceRow[], reason: string | null) {
  const live = new Set<string>();
  const draft = new Set<string>();
  if (!rows.length) return { live, draft };
  const scope = { accountId: a.accountId, businessId };
  if (await priceVersioningOn(tx, businessId)) {
    const pending = await pendingPrices(tx, businessId, null);
    const lines = rows.filter((r) => (pending.has(r.item.id) ? pending.get(r.item.id) !== r.price : r.price !== r.item.price));
    if (lines.length) await draftPrices(tx, a, businessId, lines.map((r) => ({ itemId: r.item.id, branchId: null, price: r.price, current: r.item.price })));
    for (const r of lines) draft.add(r.externalId);
    return { live, draft };
  }
  const now = new Date();
  const w = await PriceWriter.open(tx, scope);
  const by = { ...scope, changedById: null, changedByName: a.name };
  for (const r of rows) if (w.setDefault(by, r.item, r.price, { reason, at: now, tag: `api-${now.getTime()}`, work: { single: true } })) live.add(r.externalId);
  await w.flush();
  return { live, draft };
}

/** Dış kodu verilen ürünler; kodlar uzun olabilir, tek değişkenle bağlanır. */
async function itemsByCode(tx: Tx, s: Scope, externalIds: string[]) {
  const codes = await tx.$queryRaw<{ code: string; id: string }[]>`
    SELECT c.external_id AS code, c.item_id::text AS id
    FROM jsonb_to_recordset(${JSON.stringify([...new Set(externalIds)].map((code) => ({ code })))}::jsonb) AS w(code text)
    JOIN pos_external_codes c ON c.external_id = w.code
    WHERE c.account_id = ${s.accountId}::uuid AND c.kind = 'ITEM' AND c.scope_id = ${s.businessId}::uuid`;
  const items = await pricedItems(tx, s, codes.map((c) => c.id));
  return new Map(codes.map((c) => [c.code, items.get(c.id)!]));
}

export interface ExternalPrice {
  externalId: string;
  price?: number | null;
  available?: boolean;
}

/** Fiyat listesi: `branchId` boşsa bütün şubelerin varsayılan fiyatı, doluysa yalnız o şubenin fiyatı ve satış durumu. */
export async function writePrices(tx: Tx, a: ExternalActor, t: { businessId: string; branchId: string | null }, rows: ExternalPrice[], reason: string | null): Promise<WriteResult> {
  const scope = { accountId: a.accountId, businessId: t.businessId };
  const report = new RowReport(rows.length);
  await lockPrices(tx, scope);
  const items = await itemsByCode(tx, scope, rows.map((r) => r.externalId));
  const accepted: (ExternalPrice & { item: PricedItem })[] = [];
  rows.forEach((r, i) =>
    report.row(i, r.externalId, () => {
      const item = items.get(r.externalId);
      if (!item) throw new RowFail('ITEM_NOT_FOUND', tmsg('Bu dış kodla ürün yok; önce ürünü gönderin.'));
      if (item.archivedAt) throw new RowFail('ITEM_ARCHIVED', tmsg('Ürün arşivde; açmak için archived: false gönderin.'), item.id);
      if (!t.branchId && (typeof r.price !== 'number' || r.available !== undefined && r.available !== null)) {
        throw new RowFail('PRICE_FIELDS', tmsg('Varsayılan fiyatta yalnız price gönderilir; şube fiyatı ve satış durumu için branchId kullanın.'));
      }
      if (r.price === undefined && typeof r.available !== 'boolean') throw new RowFail('PRICE_FIELDS', tmsg('Fiyat ya da satış durumu gerekli.'));
      accepted.push({ externalId: r.externalId, price: typeof r.price === 'number' ? toMinor(r.price) : r.price, available: r.available ?? undefined, item });
      return 'unchanged';
    }),
  );
  if (!t.branchId) {
    const { live, draft } = await writeDefaultPrices(tx, a, t.businessId, accepted as PriceRow[], reason);
    await auditMany(tx, a, accepted.filter((r) => live.has(r.externalId) || draft.has(r.externalId)).map((r) => ({
      action: 'pos.item_updated', entityType: 'PosMenuItem', entityId: r.item.id, meta: { name: r.item.name, ...via(a, r.externalId), ...priceMeta(r.item.price, r.price!, draft.has(r.externalId)) },
    } satisfies AuditEntry)));
    for (const id of [...live, ...draft]) report.touch(id);
    report.drafted = draft.size;
    return report.result();
  }
  const branchId = t.branchId;
  const versioning = await priceVersioningOn(tx, t.businessId);
  const pending = versioning ? await pendingPrices(tx, t.businessId, branchId) : new Map<string, number>();
  const list: Parameters<typeof applyBranchPrices>[3] = [];
  const withdrawn: Parameters<typeof draftPrices>[3] = [];
  for (const r of accepted) {
    const own = r.item.prices.find((p) => p.branchId === branchId);
    const current = effectivePrice(r.item, own).price;
    const waits = pending.get(r.item.id);
    // Taslaktaki fiyat zaten isteneniyse yeniden yazılmaz; şu anki fiyat (ya da fiyatın kaldırılması) istenirse taslaktaki düşer.
    const price = versioning && typeof r.price === 'number' && r.price !== current && waits === r.price ? undefined : r.price;
    const samePrice = price === undefined || price === (own?.price ?? null);
    const sameSale = r.available === undefined || r.available === (own?.available ?? true);
    const drops = waits !== undefined && (price === null || price === current);
    if (samePrice && sameSale && !drops) continue;
    report.touch(r.externalId);
    if (drops) withdrawn.push({ itemId: r.item.id, branchId, price: current, current });
    if (versioning && typeof price === 'number' && price !== current) report.drafted += 1;
    if (!samePrice || !sameSale) list.push({ item: r.item, branchId, dto: { ...(price !== undefined ? { price } : {}), available: r.available, priceReason: reason } });
  }
  if (withdrawn.length) await draftPrices(tx, a, t.businessId, withdrawn);
  if (list.length) await applyBranchPrices(tx, a, t.businessId, list, a.name);
  return report.result();
}

