/**
 * Dış programdan ürün yazma. Ürün dış koduyla bulunur; yoksa açılır. Yalnız
 * gönderilen alan değişir. Ekrandan açılmış aynı adlı ürün kendiliğinden
 * bağlanmaz: satır `ITEM_EXISTS` ve ürünün kimliğiyle döner, dış program
 * kimliği göndererek bağlar.
 */
import { randomUUID } from 'node:crypto';

import type { AuditEntry } from '../audit/audit';
import { auditMany } from '../audit/audit';
import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { productKeyOf } from '../sales/normalized';
import { categoryPathParts, foldName } from './catalog-import.service';
import { type ExternalActor, fieldChanges, loadCodes, lockPrices, priceMeta, type PriceRow, RowFail, RowReport, saveCodes, toMinor, via, writeDefaultPrices, type WriteResult } from './external-catalog';
import { ITEM_GROUP_MAX } from './item-groups';
import { editor, noteNewItems, trackMenu } from './menu-changes';
import { MAX_CATEGORY_DEPTH } from './menu-tree';
import { lockItems, pricedItems } from './price-writer';

export interface ExternalItem {
  externalId: string;
  id?: string;
  name?: string;
  category?: string;
  price?: number;
  taxRate?: number;
  code?: string | null;
  barcode?: string | null;
  description?: string | null;
  saleUnit?: string;
  active?: boolean;
  archived?: boolean;
  optionGroups?: string[];
}

const DEFAULT_TAX_BP = 1000;
const FIELDS = ['name', 'menuCategoryId', 'code', 'barcode', 'taxRateBp', 'saleUnit', 'description', 'active'] as const;
/** Kod, veri tabanındaki tekillik kuralıyla karşılaştırılır: lower(code). Türkçe küçültme "SAHIP" ile "sahip"i ayrı sayardı. */
const codeKey = (code: string) => code.replace(/İ/g, 'i').toLowerCase();
type Fields = { name: string; menuCategoryId: string | null; code: string | null; barcode: string | null; taxRateBp: number; saleUnit: string; description: string | null; active: boolean; archivedAt: Date | null };

type Category = { id: string; name: string; parentId: string | null };

/** Satış kategorisi ağacı: "Ana > Alt" yolunu bulur, eksik seviyeyi açılacaklara ekler. Binlerce satır binlerce kategoride aranır; ada göre dizinlidir. */
class Categories {
  /** Üst kategori hep altından önce gelir. */
  private readonly added: Category[] = [];
  private readonly named = new Map<string, Category[]>();
  private readonly children = new Map<string, Category>();

  constructor(open: Category[]) {
    for (const c of open) this.index(c);
  }

  private index(c: Category) {
    const name = foldName(c.name);
    const same = this.named.get(name);
    if (same) same.push(c);
    else this.named.set(name, [c]);
    const key = `${c.parentId}:${name}`;
    if (!this.children.has(key)) this.children.set(key, c);
  }

  resolve(text: string): string {
    const path = categoryPathParts(text, null);
    if (!path.length || path.length > MAX_CATEGORY_DEPTH || path.some((x) => x.length > 60)) {
      throw new RowFail('CATEGORY_INVALID', tmsg('Kategori yolu en çok {max} seviye, her ad en çok 60 karakter olabilir.', { max: MAX_CATEGORY_DEPTH }));
    }
    if (path.length === 1) {
      // Yalnız alt kategorinin adı yazılmış olabilir: tek eşleşme varsa odur.
      const hits = this.named.get(foldName(path[0])) ?? [];
      const root = hits.find((c) => !c.parentId);
      if (root || hits.length === 1) return (root ?? hits[0]).id;
      if (hits.length) throw new RowFail('CATEGORY_AMBIGUOUS', tmsg('Bu adda birden çok alt kategori var; üst kategoriyi de yazın (Üst > Alt).'));
    }
    let parentId: string | null = null;
    for (const name of path) {
      let c = this.children.get(`${parentId}:${foldName(name)}`);
      if (!c) {
        c = { id: randomUUID(), name, parentId };
        this.index(c);
        this.added.push(c);
      }
      parentId = c.id;
    }
    return parentId!;
  }

  async save(tx: Tx, accountId: string, businessId: string) {
    if (!this.added.length) return;
    const first = ((await tx.posMenuCategory.aggregate({ where: { businessId }, _max: { sortOrder: true } }))._max.sortOrder ?? -1) + 1;
    await tx.posMenuCategory.createMany({ data: this.added.map((c, i) => ({ ...c, accountId, businessId, sortOrder: first + i })) });
  }
}

export async function writeItems(tx: Tx, a: ExternalActor, businessId: string, rows: ExternalItem[], reason: string | null): Promise<WriteResult> {
  const { accountId } = a;
  const scope = { accountId, businessId };
  const report = new RowReport(rows.length);
  // Excel ile ürün almayla aynı kilit: iki yazım aynı ürünü iki kez açmaz.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-product-import:' + businessId}, 0))`;
  if (rows.some((r) => r.price != null)) await lockPrices(tx, scope);

  const codes = await loadCodes(tx, 'ITEM', [businessId]);
  const itemOf = new Map(codes.map((c) => [c.externalId, c.target]));
  const codeOf = new Map(codes.map((c) => [c.target, c.externalId]));
  await lockItems(tx, accountId, rows.flatMap((r) => [itemOf.get(r.externalId), r.id].filter((x): x is string => !!x)));
  const [items, extra, portions, categoryRows, groupCodes] = [
    await tx.posMenuItem.findMany({
      where: { businessId },
      select: { id: true, name: true, menuCategoryId: true, code: true, barcode: true, taxRateBp: true, saleUnit: true, description: true, active: true, archivedAt: true, productKey: true, price: true, kind: true, fiscalTaxGroupId: true },
    }),
    await tx.posMenuItemBarcode.findMany({ where: { businessId }, select: { barcode: true, itemId: true } }),
    await tx.posOption.findMany({ where: { archivedAt: null, barcode: { not: null }, group: { businessId } }, select: { name: true, barcode: true } }),
    await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, name: true, parentId: true, productCategoryId: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
    rows.some((r) => r.optionGroups) ? await loadCodes(tx, 'GROUP', [businessId]) : [],
  ];
  const byId = new Map(items.map((i) => [i.id, i]));
  const byKey = new Map(items.map((i) => [i.productKey, { id: i.id, name: i.name }]));
  const extraOf = new Map<string, string[]>();
  for (const e of extra) extraOf.set(e.itemId, [...(extraOf.get(e.itemId) ?? []), e.barcode]);
  const names = new Map<string, string[]>();
  const codeOwner = new Map<string, { id: string; name: string }>();
  const barcodeOwner = new Map<string, { id: string | null; name: string }>();
  const take = (id: string, f: Pick<Fields, 'name' | 'code' | 'barcode'>) => {
    names.set(foldName(f.name), [...(names.get(foldName(f.name)) ?? []), id]);
    if (f.code) codeOwner.set(codeKey(f.code), { id, name: f.name });
    for (const b of [f.barcode, ...(extraOf.get(id) ?? [])]) if (b) barcodeOwner.set(b, { id, name: f.name });
  };
  const release = (id: string, f: Pick<Fields, 'name' | 'code' | 'barcode'>) => {
    names.set(foldName(f.name), (names.get(foldName(f.name)) ?? []).filter((x) => x !== id));
    if (f.code) codeOwner.delete(codeKey(f.code));
    for (const b of [f.barcode, ...(extraOf.get(id) ?? [])]) if (b) barcodeOwner.delete(b);
  };
  for (const p of portions) barcodeOwner.set(p.barcode!, { id: null, name: p.name });
  for (const i of items) if (!i.archivedAt) take(i.id, i);
  /** `before` yoksa ürün yeni ya da arşivden çıkıyor: hepsi denetlenir; varsa yalnız değişen. */
  const free = (id: string, f: Fields, before?: Fields) => {
    const c = f.code && f.code !== before?.code ? codeOwner.get(codeKey(f.code)) : undefined;
    if (c && c.id !== id) throw new RowFail('CODE_TAKEN', tmsg('Bu kod katalogda başka bir üründe kullanılıyor. ({name})', { name: c.name }), c.id);
    for (const b of before ? [f.barcode !== before.barcode ? f.barcode : null] : [f.barcode, ...(extraOf.get(id) ?? [])]) {
      const o = b ? barcodeOwner.get(b) : undefined;
      if (o && o.id !== id) throw new RowFail('BARCODE_TAKEN', tmsg('{barcode} barkodu "{name}" kaydında kullanılıyor.', { barcode: b, name: o.name }), o.id ?? undefined);
    }
  };

  const categories = new Categories(categoryRows.filter((c) => !c.archivedAt).map(({ id, name, parentId }) => ({ id, name, parentId })));
  const links = await linkPlan(tx, rows, itemOf, groupCodes.map((c) => ({ code: c.externalId, id: c.target })));

  const fresh: { externalId: string; id: string; fields: Fields; price: number; productKey: string }[] = [];
  const changed: { id: string; fields: Fields; frees: boolean }[] = [];
  const priced: { externalId: string; id: string; price: number }[] = [];
  const linked: { scopeId: string; externalId: string; target: string }[] = [];
  const audits = new Map<string, AuditEntry & { meta: Record<string, unknown> }>();

  const handled = new Set<string>();
  rows.forEach((r, index) => report.row(index, r.externalId, () => plan(r)));

  function plan(r: ExternalItem) {
    const known = itemOf.get(r.externalId);
    if (r.id && !byId.has(r.id)) throw new RowFail('ITEM_NOT_FOUND', tmsg('Bu kimlikle ürün yok.'));
    if (r.id && known && known !== r.id) throw new RowFail('EXTERNAL_ID_TAKEN', tmsg('Bu dış kod başka bir üründe kullanılıyor.'), known);
    const item = byId.get(r.id ?? known ?? '');
    if (!item) return create(r);
    if (handled.has(item.id)) throw new RowFail('DUPLICATE', tmsg('Bu ürün istekte birden çok kez var.'), item.id);
    if (item.archivedAt && r.archived !== false && r.archived !== true) throw new RowFail('ITEM_ARCHIVED', tmsg('Ürün arşivde; açmak için archived: false gönderin.'), item.id);
    if (item.kind === 'SET' && r.saleUnit && r.saleUnit !== 'PIECE') throw new RowFail('ITEM_INVALID', tmsg('Menü ürünü yalnız adetle satılır.'), item.id);
    const before: Fields = { name: item.name, menuCategoryId: item.menuCategoryId, code: item.code, barcode: item.barcode, taxRateBp: item.taxRateBp, saleUnit: item.saleUnit, description: item.description, active: item.active, archivedAt: item.archivedAt };
    const after: Fields = {
      ...before,
      name: r.name ?? before.name,
      code: r.code === undefined ? before.code : r.code || null,
      barcode: r.barcode === undefined ? before.barcode : r.barcode || null,
      taxRateBp: r.taxRate == null ? before.taxRateBp : toMinor(r.taxRate),
      saleUnit: r.saleUnit ?? before.saleUnit,
      description: r.description === undefined ? before.description : r.description || null,
      active: r.active ?? before.active,
      archivedAt: r.archived == null ? before.archivedAt : r.archived ? (before.archivedAt ?? new Date()) : null,
    };
    if (after.taxRateBp !== before.taxRateBp && item.fiscalTaxGroupId) throw new RowFail('TAX_GROUP', tmsg('Ürün bir KDV grubuna bağlı; oranı ürün kartından değiştirin.'), item.id);
    if (!after.archivedAt) free(item.id, after, before.archivedAt ? undefined : before);
    const groups = r.optionGroups ? links.plan(item, r.optionGroups) : null;
    if (r.category) after.menuCategoryId = categories.resolve(r.category);

    // Buradan sonra satır hata vermez.
    handled.add(item.id);
    if (!before.archivedAt) release(item.id, before);
    if (!after.archivedAt) take(item.id, after);
    groups?.apply();
    const relinked = known !== item.id;
    if (relinked) {
      const old = codeOf.get(item.id);
      if (old) itemOf.delete(old);
      itemOf.set(r.externalId, item.id);
      codeOf.set(item.id, r.externalId);
      linked.push({ scopeId: businessId, externalId: r.externalId, target: item.id });
    }
    const changes = fieldChanges(before, after, [...FIELDS]);
    const stateChanged = !before.archivedAt !== !after.archivedAt;
    if (Object.keys(changes).length || stateChanged) changed.push({ id: item.id, fields: after, frees: (stateChanged && !!after.archivedAt) || !!(before.code && before.code !== after.code) || !!(before.barcode && before.barcode !== after.barcode) });
    if (r.price != null) priced.push({ externalId: r.externalId, id: item.id, price: toMinor(r.price) });
    Object.assign(item, after);
    if (!Object.keys(changes).length && !stateChanged && !groups?.changed && !relinked) return 'unchanged';
    audits.set(r.externalId, {
      action: stateChanged ? (after.archivedAt ? 'pos.item_archived' : 'pos.item_restored') : 'pos.item_updated', entityType: 'PosMenuItem', entityId: item.id,
      meta: { name: after.name, ...via(a, r.externalId), ...(Object.keys(changes).length ? { changes } : {}), ...(groups?.changed ? { optionGroups: r.optionGroups!.length } : {}) },
    });
    return 'updated';
  }

  function create(r: ExternalItem) {
    // Roof'ta hiç açılmamış ürünün silinmesi istenmiş.
    if (r.archived) return 'unchanged' as const;
    if (!r.name || !r.category || r.price == null) throw new RowFail('ITEM_FIELDS', tmsg('Yeni ürün için ad, kategori ve fiyat gerekli.'));
    const id = randomUUID() as string;
    const fields: Fields = {
      name: r.name, menuCategoryId: null, code: r.code || null, barcode: r.barcode || null, taxRateBp: r.taxRate == null ? DEFAULT_TAX_BP : toMinor(r.taxRate),
      saleUnit: r.saleUnit ?? 'PIECE', description: r.description || null, active: r.active ?? true, archivedAt: null,
    };
    let productKey = productKeyOf(r.name, fields.code);
    const holder = byKey.get(productKey);
    if (fields.code && holder && codeOf.has(holder.id)) {
      // Kodun anahtarı dış programın başka bir ürününde: kod hâlâ ondaysa satır hatası, el değiştirdiyse yeni ürün adıyla anılır.
      free(id, fields);
      productKey = productKeyOf(r.name, null);
    }
    // Dış koda bağlanmamış aynı adlı ürün büyük olasılıkla aynı üründür: ikinci kez açılmaz.
    const twin = byKey.get(productKey) ?? (names.get(foldName(r.name)) ?? []).filter((x) => !codeOf.has(x)).map((x) => ({ id: x, name: r.name! }))[0];
    if (twin) throw new RowFail('ITEM_EXISTS', tmsg('"{name}" zaten katalogda; dış koda bağlamak için id gönderin ya da ad ve kodu değiştirin.', { name: twin.name }), twin.id);
    free(id, fields);
    const groups = links.plan({ id, kind: 'ITEM', name: r.name }, r.optionGroups ?? []);
    fields.menuCategoryId = categories.resolve(r.category);

    groups.apply();
    take(id, fields);
    byKey.set(productKey, { id, name: r.name });
    itemOf.set(r.externalId, id);
    codeOf.set(id, r.externalId);
    linked.push({ scopeId: businessId, externalId: r.externalId, target: id });
    fresh.push({ externalId: r.externalId, id, fields, price: toMinor(r.price), productKey });
    audits.set(r.externalId, { action: 'pos.item_created', entityType: 'PosMenuItem', entityId: id, meta: { name: r.name, ...via(a, r.externalId), price: toMinor(r.price) } });
    return 'created' as const;
  }

  // ---- Yazma ----

  await categories.save(tx, accountId, businessId);
  if (changed.length) {
    // Aynı istekte bir üründen (ya da arşivlenenden) ötekine geçen kod ve barkod: tekillik satır satır denetlendiğinden önce boşaltılır.
    const freed = changed.filter((c) => c.frees).map((c) => c.id);
    if (freed.length) await tx.$executeRaw`UPDATE pos_menu_items i SET code = NULL, barcode = NULL FROM ${idList(freed)} WHERE i.id = w.id AND i.account_id = ${accountId}::uuid AND i.business_id = ${businessId}::uuid`;
    await trackMenu(tx, scope, editor(a, a.name, reason), changed.map((c) => c.id), () => tx.$executeRaw`
      UPDATE pos_menu_items i SET name = v.name, menu_category_id = v."menuCategoryId", code = v.code, barcode = v.barcode, tax_rate_bp = v."taxRateBp", sale_unit = v."saleUnit",
        description = v.description, active = v.active, archived_at = v."archivedAt", updated_by_name = ${a.name}, updated_at = ${new Date()}::timestamp
      FROM jsonb_to_recordset(${JSON.stringify(changed.map((c) => ({ id: c.id, ...c.fields })))}::jsonb)
        AS v(id uuid, name text, "menuCategoryId" uuid, code text, barcode text, "taxRateBp" int, "saleUnit" text, description text, active boolean, "archivedAt" timestamp)
      WHERE i.id = v.id AND i.account_id = ${accountId}::uuid AND i.business_id = ${businessId}::uuid`);
  }
  if (fresh.length) {
    const reportCategory = new Map(categoryRows.map((c) => [c.id, c.productCategoryId]));
    const last = await tx.posMenuItem.groupBy({ by: ['menuCategoryId'], where: { businessId }, _max: { sortOrder: true } });
    const order = new Map(last.map((m) => [m.menuCategoryId, (m._max.sortOrder ?? -1) + 1]));
    await tx.posMenuItem.createMany({
      data: fresh.map(({ id, fields, price, productKey }) => {
        const sortOrder = order.get(fields.menuCategoryId) ?? 0;
        order.set(fields.menuCategoryId, sortOrder + 1);
        return { ...scope, id, ...fields, price, productKey, productCategoryId: reportCategory.get(fields.menuCategoryId!) ?? null, sortOrder, updatedByName: a.name };
      }),
    });
    await noteNewItems(tx, scope, editor(a, a.name, reason), fresh.map((f) => f.id));
  }
  await saveCodes(tx, accountId, 'ITEM', linked);
  await links.save(accountId);
  if (priced.length) {
    const current = await pricedItems(tx, scope, priced.map((p) => p.id));
    const list: PriceRow[] = priced.map((p) => ({ externalId: p.externalId, price: p.price, item: current.get(p.id)! }));
    const { live, draft } = await writeDefaultPrices(tx, a, businessId, list, reason);
    report.drafted = draft.size;
    for (const p of list) {
      if (!live.has(p.externalId) && !draft.has(p.externalId)) continue;
      report.touch(p.externalId);
      const entry = audits.get(p.externalId) ?? { action: 'pos.item_updated' as const, entityType: 'PosMenuItem', entityId: p.item.id, meta: { name: p.item.name, ...via(a, p.externalId) } };
      audits.set(p.externalId, { ...entry, meta: { ...entry.meta, ...priceMeta(p.item.price, p.price, draft.has(p.externalId)) } });
    }
  }
  await auditMany(tx, a, [...audits.values()] as AuditEntry[]);
  return report.result();
}

/** Ürün ↔ seçim grubu bağları. Dış kodu olmayan grubun bağı ekrandan yönetilir, burada değişmez. */
async function linkPlan(tx: Tx, rows: ExternalItem[], itemOf: Map<string, string>, groups: { code: string; id: string }[]) {
  const wanted = rows.filter((r) => r.optionGroups);
  const ids = wanted.map((r) => r.id ?? itemOf.get(r.externalId)).filter((x): x is string => !!x);
  const [current, live] = wanted.length
    ? [
        await tx.posMenuItemOptionGroup.findMany({ where: { itemId: { in: ids } }, orderBy: { sortOrder: 'asc' }, select: { id: true, itemId: true, groupId: true, sortOrder: true, showWhenOptionIds: true } }),
        await tx.posOptionGroup.findMany({ where: { id: { in: groups.map((g) => g.id) }, archivedAt: null }, select: { id: true, options: { select: { id: true } } } }),
      ]
    : [[], []];
  const open = new Set(live.map((g) => g.id));
  const groupOf = new Map(live.flatMap((g) => g.options.map((o) => [o.id, g.id] as const)));
  const byCode = new Map(groups.map((g) => [g.code, g.id]));
  const managed = new Set(groups.map((g) => g.id));
  const of = new Map<string, typeof current>();
  for (const l of current) of.set(l.itemId, [...(of.get(l.itemId) ?? []), l]);
  const drop: string[] = [];
  const add: { itemId: string; groupId: string; sortOrder: number }[] = [];
  return {
    plan(item: { id: string; kind: string; name: string }, codes: string[]) {
      if (item.kind === 'SET' && codes.length) throw new RowFail('ITEM_INVALID', tmsg('Menü ürününe seçim grubu bağlanmaz; grupları bileşen ürünlere bağlayın.'), item.id);
      const want = codes.map((code) => {
        const id = byCode.get(code);
        if (!id || !open.has(id)) throw new RowFail('GROUP_NOT_FOUND', tmsg('"{kod}" dış kodlu açık seçim grubu yok; önce grubu gönderin.', { kod: code }));
        return id;
      });
      const mine = of.get(item.id) ?? [];
      const gone = mine.filter((l) => managed.has(l.groupId) && !want.includes(l.groupId));
      const stays = mine.filter((l) => !gone.includes(l));
      // Kalan grubun sorulma koşulu çıkarılan grubun seçeneğine bağlıysa o grup bir daha hiç sorulmaz.
      const used = stays.flatMap((l) => l.showWhenOptionIds).some((o) => gone.some((g) => g.groupId === groupOf.get(o)));
      if (used) throw new RowFail('GROUP_IN_USE', tmsg('Çıkarılan seçim grubu, ürünün başka bir grubunun koşulunda kullanılıyor.'), item.id);
      const fresh = want.filter((g) => !mine.some((l) => l.groupId === g));
      const after = stays.length + fresh.length;
      if (after > ITEM_GROUP_MAX && after > mine.length) throw new RowFail('GROUP_LIMIT', tmsg('{name}: bir üründe en çok {max} seçim grubu olabilir.', { name: item.name, max: ITEM_GROUP_MAX }), item.id);
      return {
        changed: gone.length + fresh.length > 0,
        apply() {
          let order = Math.max(-1, ...mine.map((l) => l.sortOrder));
          drop.push(...gone.map((l) => l.id));
          add.push(...fresh.map((groupId) => ({ itemId: item.id, groupId, sortOrder: ++order })));
        },
      };
    },
    async save(accountId: string) {
      // Binlerce ürünün bağı sorgunun değişken sınırını (32.767) aşar; kimlikler tek diziyle gider.
      if (drop.length) await tx.$executeRaw`DELETE FROM pos_menu_item_option_groups l USING ${idList(drop)} WHERE l.id = w.id AND l.account_id = ${accountId}::uuid`;
      if (add.length) await tx.posMenuItemOptionGroup.createMany({ data: add.map((l) => ({ ...l, accountId })) });
    },
  };
}
