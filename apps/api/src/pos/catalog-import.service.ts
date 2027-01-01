/**
 * Excel ile yeni ürün içe aktarma.
 *
 * Dosya tarayıcıda okunur; sunucuya yalnız satırlar gelir. Önce ön izleme
 * (`dryRun`): her satır "eklenecek", "zaten var" ya da "hatalı" (satır
 * numarası ve nedeniyle) olarak döner. Kategori adına göre var olan satış
 * kategorisine bağlanır; yoksa oluşturulur ("Ana › Alt › Alt2" ya da ayrı
 * "Alt kategori" sütunu ağacı en çok 5 seviyeye kadar kurar; menu2). Barkodlar (asıl, ek ve porsiyon
 * barkodları) işletmede tekildir; dosya içinde de tekrar edemez.
 *
 * Uygulamada aynı denetim işlem içinde yeniden yapılır; yalnız "eklenecek"
 * satırlar yazılır. Yeni ürünün ilk fiyatı doğrudan yazılır (fiyat taslağına
 * girmez: henüz satılmış bir fiyatı yoktur). Var olan ürünün fiyatı burada
 * değişmez; onun yolu "Excel ile fiyat"tır.
 */
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { businessCountry } from '../businesses/countries';
import { barcodeRows } from '../db/barcodes';
import { PrismaService, Tx } from '../db/prisma.service';
import { translateText } from '../i18n/dictionary';
import { type Lang, requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { productKeyOf } from '../sales/normalized';
import { actorName } from '../stock/stock-common';
import { cleanBarcodes, I18nError, type I18nNames, normalizeI18n, priceCellToKurus, taxCellToBp } from './catalog-extras';
import { ProductImportDto, ProductImportRowDto } from './catalog-import.dto';
import { noteNewItems } from './menu-changes';
import { categoryPath, MAX_CATEGORY_DEPTH, PATH_SEPARATOR } from './menu-tree';
import { type BatchSource, recordBatch, revivable, reviveItems } from './setup/batches';

const PERM = 'POS_MANAGE';
const BARCODE_RE = /^[0-9A-Za-z\-.]{3,40}$/;
/** Ürün formundaki açıklama sınırı. */
const DESCRIPTION_MAX = 1000;

export type ProductImportStatus = 'create' | 'exists' | 'error';

export interface ProductImportRowResult {
  row: number;
  status: ProductImportStatus;
  name: string | null;
  /** Bağlanacak kategori, "Üst › Alt" biçiminde. */
  category: string | null;
  /** Kategori bu içe aktarmada oluşturulacak. */
  newCategory: boolean;
  price: number | null;
  taxRateBp: number | null;
  unit: 'PIECE' | 'KG' | 'LODGING' | null;
  message: string | null;
}

export interface PlanCategory {
  id: string;
  name: string;
  parentId: string | null;
  archived: boolean;
}

export interface PlanContext {
  categories: PlanCategory[];
  /** `reviveId`: kurulumun geri alınmasıyla arşive kalktı; yeniden yüklenince kendi kimliğiyle açılır. */
  items: { name: string; productKey: string; code: string | null; archived: boolean; reviveId?: string }[];
  /** Kullanılan barkod → nerede kullanıldığı (ör. `"Latte" ürününde`). */
  barcodes: Map<string, string>;
  /** KDV sütunu boş satırın oranı; verilmezse %10. */
  defaultTaxBp?: number;
}

/** Oluşturulacak kategori: `key` satırların bağlandığı anahtardır. */
export interface NewCategory {
  key: string;
  name: string;
  parentKey: string | null;
}

export interface PlannedItem {
  row: number;
  name: string;
  code: string | null;
  barcode: string | null;
  extraBarcodes: string[];
  productKey: string;
  price: number;
  taxRateBp: number;
  saleUnit: 'PIECE' | 'KG' | 'LODGING';
  /** Menü açıklaması (QR menü ve kiosk); boşsa yazılmaz. */
  description: string | null;
  nameI18n: I18nNames | null;
  descriptionI18n: I18nNames | null;
  /** `id:<kimlik>` (var olan) ya da `new:…` (oluşturulacak). */
  categoryKey: string;
  reviveId?: string;
}

export interface ImportPlan {
  rows: ProductImportRowResult[];
  newCategories: NewCategory[];
  items: PlannedItem[];
  summary: { create: number; exists: number; errors: number; newCategories: number };
}

/** Ad karşılaştırması: Türkçe küçük harf, boşluklar tek. */
export const foldName = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
/** Kod, veri tabanındaki tekillik kuralıyla karşılaştırılır: lower(code). Türkçe küçültme "SAHIP" ile "sahip"i ayrı sayardı. */
export const codeKey = (code: string) => code.replace(/İ/g, 'i').toLowerCase();

const text = (v: string | null | undefined) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '') || null;

/** "Üst › Alt", "Üst > Alt", "Üst / Alt" → [Üst, Alt]. */
export function splitCategory(category: string | null | undefined, sub: string | null | undefined): [string | null, string | null] {
  const c = text(category);
  const s = text(sub);
  if (c && !s) {
    const parts = c.split(/\s*[›>]\s*/).filter(Boolean);
    if (parts.length >= 2) return [parts[0], parts.slice(1).join(' ')];
  }
  return [c, s];
}

/**
 * menu2: kategori yolu parçaları. "Ana › Alt › Alt2" (ya da ">"), ayrı
 * "Alt kategori" sütunu da "Alt > Alt2" biçiminde olabilir.
 */
export function categoryPathParts(category: string | null | undefined, sub: string | null | undefined): string[] {
  const split = (v: string | null | undefined) => (text(v) ?? '').split(/\s*[›>]\s*/).map((x) => x.trim()).filter(Boolean);
  return [...split(category), ...split(sub)];
}

/** "adet", "kg", "kilo", "gece", boş → satış birimi; okunamazsa `null`. */
export function unitOf(v: string | null | undefined): 'PIECE' | 'KG' | 'LODGING' | null {
  const t = foldName(v ?? '');
  if (!t || ['adet', 'ad', 'tane', 'porsiyon', 'piece', 'pcs'].includes(t)) return 'PIECE';
  if (['kg', 'kilo', 'kilogram', 'kg.'].includes(t)) return 'KG';
  if (['gece', 'konaklama', 'night'].includes(t)) return 'LODGING';
  return null;
}

/** Diğer dillerdeki metin; hatalıysa hangi dilde olduğunu da söyleyen `I18nError`. */
function rowTexts(v: Record<string, unknown> | null | undefined, max: number, tooLong: (max: number, lang: string) => string) {
  const long = Object.entries(v ?? {}).find(([, x]) => typeof x === 'string' && x.trim().length > max);
  const texts = normalizeI18n(v, Infinity);
  if (long) throw new I18nError(tooLong(max, long[0]));
  return texts;
}

/** Ek barkod hücresi: virgül, noktalı virgül ya da boşlukla ayrılmış liste. */
export const splitBarcodes = (v: string | null | undefined) => cleanBarcodes((v ?? '').split(/[,;\s]+/));

/**
 * Satırları denetler ve yazılacakları çıkarır (veritabanına dokunmaz).
 * Hatalı satır yazılmaz; diğer satırları engellemez.
 */
export function planImport(rows: ProductImportRowDto[], ctx: PlanContext, lang: Lang = 'tr'): ImportPlan {
  const open = ctx.categories.filter((c) => !c.archived);
  const roots = new Map<string, PlanCategory>();
  for (const c of open) if (!c.parentId && !roots.has(foldName(c.name))) roots.set(foldName(c.name), c);
  const subsOf = (rootId: string) => new Map(open.filter((c) => c.parentId === rootId).map((c) => [foldName(c.name), c]));
  const anySub = new Map<string, PlanCategory[]>();
  for (const c of open) if (c.parentId) anySub.set(foldName(c.name), [...(anySub.get(foldName(c.name)) ?? []), c]);
  const nameOf = new Map(ctx.categories.map((c) => [c.id, c.name]));

  const byKey = new Map(ctx.items.map((i) => [i.productKey, i]));
  const codes = new Map<string, string>();
  for (const i of ctx.items) if (i.code && !i.archived) codes.set(codeKey(i.code), i.name);
  const names = new Map<string, string>();
  for (const i of ctx.items) if (!i.archived) names.set(foldName(i.name), i.name);

  const newCats = new Map<string, NewCategory>();
  const seenKeys = new Map<string, number>();
  const seenCodes = new Map<string, number>();
  const seenBarcodes = new Map<string, number>();
  const results: ProductImportRowResult[] = [];
  const items: PlannedItem[] = [];

  for (const r of rows) {
    const out: ProductImportRowResult = { row: r.row, status: 'error', name: text(r.name), category: null, newCategory: false, price: null, taxRateBp: null, unit: null, message: null };
    results.push(out);
    const fail = (message: string) => {
      out.message = message;
    };
    const name = text(r.name);
    if (!name) {
      fail('Ürün adı boş.');
      continue;
    }
    if (name.length > 120) {
      fail('Ürün adı en çok 120 karakter olabilir.');
      continue;
    }

    // Kategori: var olana bağla, yoksa oluşturulacaklara ekle (menu2: en çok 5 seviye).
    const path = categoryPathParts(r.category, r.subCategory);
    if (!path.length || !text(r.category)) {
      fail('Kategori boş. Kategori sütununa satış kategorisinin adını yazın.');
      continue;
    }
    if (path.some((x) => x.length > 60)) {
      fail('Kategori adı en çok 60 karakter olabilir.');
      continue;
    }
    if (path.length > MAX_CATEGORY_DEPTH) {
      fail(`Kategori yolu en çok ${MAX_CATEGORY_DEPTH} seviye olabilir ("Ana > Alt > Alt2" gibi).`);
      continue;
    }
    let categoryKey: string;
    let label: string;
    let isNew = false;
    const rootName = path[0];
    const root = roots.get(foldName(rootName));
    if (path.length === 1) {
      const subs = anySub.get(foldName(rootName)) ?? [];
      if (root) {
        categoryKey = `id:${root.id}`;
        label = root.name;
      } else if (subs.length === 1) {
        // Yalnız alt kategori adı yazılmış: tek eşleşme varsa ona bağlanır.
        categoryKey = `id:${subs[0].id}`;
        label = categoryPath(open, subs[0].id, PATH_SEPARATOR);
      } else if (subs.length > 1) {
        fail(`"${rootName}" adında birden çok alt kategori var; Üst kategoriyi de yazın (ör. "Üst › ${rootName}").`);
        continue;
      } else {
        categoryKey = `new:${foldName(rootName)}`;
        if (!newCats.has(categoryKey)) newCats.set(categoryKey, { key: categoryKey, name: rootName, parentKey: null });
        label = newCats.get(categoryKey)!.name;
        isNew = true;
      }
    } else {
      // Kökten aşağı: var olan kategoriler izlenir, bulunamayan seviyeden sonrası oluşturulur.
      let key: string;
      const labels: string[] = [];
      let existing: PlanCategory | undefined = root;
      if (root) {
        key = `id:${root.id}`;
        labels.push(root.name);
      } else {
        key = `new:${foldName(rootName)}`;
        if (!newCats.has(key)) newCats.set(key, { key, name: rootName, parentKey: null });
        labels.push(newCats.get(key)!.name);
        isNew = true;
      }
      for (let n = 1; n < path.length; n++) {
        const part = path[n];
        const child: PlanCategory | undefined = existing ? subsOf(existing.id).get(foldName(part)) : undefined;
        if (child) {
          key = `id:${child.id}`;
          labels.push(child.name);
          existing = child;
          continue;
        }
        const childKey = `new:${path.slice(0, n + 1).map(foldName).join('/')}`;
        if (!newCats.has(childKey)) newCats.set(childKey, { key: childKey, name: part, parentKey: key });
        labels.push(newCats.get(childKey)!.name);
        key = childKey;
        existing = undefined;
        isNew = true;
      }
      // Yol kökten başladığı için seviye yolun uzunluğudur (yukarıda en çok 5 denetlendi).
      categoryKey = key;
      label = labels.join(PATH_SEPARATOR);
    }
    out.category = label;
    out.newCategory = isNew;

    const price = priceCellToKurus(r.price);
    if (price === undefined) {
      fail('Fiyat boş. Örnek: 45,50');
      continue;
    }
    if (price === null) {
      fail(`Fiyat okunamadı: "${String(r.price)}". Örnek: 45,50`);
      continue;
    }
    out.price = price;
    const tax = taxCellToBp(r.taxPercent);
    if (tax === null) {
      fail(`KDV okunamadı: "${String(r.taxPercent)}". Örnek: 10`);
      continue;
    }
    out.taxRateBp = tax ?? ctx.defaultTaxBp ?? 1000;
    const unit = unitOf(r.unit);
    if (!unit) {
      fail(`Birim okunamadı: "${r.unit}". "adet", "kg" ya da "gece" yazın.`);
      continue;
    }
    out.unit = unit;

    const code = text(r.code);
    if (code && code.length > 30) {
      fail('Kod en çok 30 karakter olabilir.');
      continue;
    }
    const productKey = productKeyOf(name, code);
    const clash = byKey.get(productKey);
    if (clash && !clash.archived) {
      out.status = 'exists';
      out.message = `"${clash.name}" zaten katalogda; atlanır. Fiyatını "Excel ile fiyat" ile değiştirin.`;
      continue;
    }
    const sameName = names.get(foldName(name));
    if (sameName) {
      out.status = 'exists';
      out.message = `"${sameName}" adında bir ürün zaten katalogda; atlanır.`;
      continue;
    }
    if (clash && !clash.reviveId) {
      fail(`"${clash.name}" arşivde duruyor; yeni ürün açmak yerine arşivden geri alın.`);
      continue;
    }
    const dupRow = seenKeys.get(productKey);
    if (dupRow !== undefined) {
      fail(`Bu ürün ${dupRow}. satırda da var.`);
      continue;
    }
    if (code) {
      const owner = codes.get(codeKey(code));
      if (owner) {
        fail(`"${code}" kodu "${owner}" ürününde kullanılıyor.`);
        continue;
      }
      const codeRow = seenCodes.get(codeKey(code));
      if (codeRow !== undefined) {
        fail(`"${code}" kodu ${codeRow}. satırda da var.`);
        continue;
      }
    }

    const barcode = text(r.barcode);
    const extras = splitBarcodes(r.extraBarcodes).filter((b) => b !== barcode);
    const all = [...(barcode ? [barcode] : []), ...extras];
    const badCode = all.find((b) => !BARCODE_RE.test(b));
    if (badCode) {
      fail(`Barkod geçersiz: "${badCode}". 3–40 karakter; rakam, harf, nokta ya da tire.`);
      continue;
    }
    const used = all.find((b) => ctx.barcodes.has(b));
    if (used) {
      fail(`${used} barkodu ${ctx.barcodes.get(used)} kullanılıyor; bir barkod tek ürünü gösterir.`);
      continue;
    }
    const usedRow = all.find((b) => seenBarcodes.has(b));
    if (usedRow) {
      fail(`${usedRow} barkodu ${seenBarcodes.get(usedRow)}. satırda da var.`);
      continue;
    }

    const description = text(r.description);
    if (description && description.length > DESCRIPTION_MAX) {
      fail(`Açıklama en çok ${DESCRIPTION_MAX} karakter olabilir (${description.length}).`);
      continue;
    }

    let nameI18n: I18nNames | null, descriptionI18n: I18nNames | null;
    try {
      nameI18n = rowTexts(r.nameI18n, 120, (max, lang) => tmsg('Diğer dildeki ürün adı en çok {max} karakter olabilir ({lang}).', { max, lang }));
      descriptionI18n = rowTexts(r.descriptionI18n, DESCRIPTION_MAX, (max, lang) => tmsg('Diğer dildeki açıklama en çok {max} karakter olabilir ({lang}).', { max, lang }));
    } catch (e) {
      if (!(e instanceof I18nError)) throw e;
      fail(translateText(lang, e.message));
      continue;
    }

    out.status = 'create';
    seenKeys.set(productKey, r.row);
    if (code) seenCodes.set(codeKey(code), r.row);
    for (const b of all) seenBarcodes.set(b, r.row);
    items.push({ row: r.row, name, code, barcode, extraBarcodes: extras, productKey, price, taxRateBp: out.taxRateBp, saleUnit: unit, description, nameI18n, descriptionI18n, categoryKey, ...(clash?.reviveId && { reviveId: clash.reviveId }) });
  }

  // Yalnız yazılacak ürünlerin gerektirdiği kategoriler oluşturulur.
  const needed = new Set<string>();
  for (const i of items) {
    let k: string | null = i.categoryKey;
    while (k && k.startsWith('new:')) {
      needed.add(k);
      k = newCats.get(k)?.parentKey ?? null;
    }
  }
  for (const r of results) if (r.status !== 'create') r.newCategory = false;
  const newCategories = [...newCats.values()].filter((c) => needed.has(c.key));
  return {
    rows: results,
    newCategories,
    items,
    summary: {
      create: items.length,
      exists: results.filter((x) => x.status === 'exists').length,
      errors: results.filter((x) => x.status === 'error').length,
      newCategories: newCategories.length,
    },
  };
}

@Injectable()
export class PosCatalogImportService {
  constructor(private readonly db: PrismaService) {}

  async importProducts(access: Access, dto: ProductImportDto) {
    if (!access.coversBusiness(PERM, dto.businessId)) throw new ForbiddenException('Bu işletmenin satış kataloğunu düzenleme yetkiniz yok.');
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const b = await tx.business.findUnique({ where: { id: dto.businessId }, select: { archivedAt: true } });
      if (!b || b.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      if (!dto.dryRun) await this.lock(tx, dto.businessId);
      const plan = planImport(dto.rows, await this.context(tx, dto.businessId), lang);
      const out = { summary: plan.summary, rows: plan.rows, newCategories: plan.newCategories.map((c) => ({ name: c.name, parent: c.parentKey ? plan.newCategories.find((p) => p.key === c.parentKey)?.name ?? null : null })) };
      if (dto.dryRun) return { ...out, created: 0, categoriesCreated: 0 };
      const created = (await this.apply(tx, access, dto.businessId, plan, { source: 'EXCEL' })).length;
      await audit(tx, access, {
        action: 'pos.items_imported',
        entityType: 'Business',
        entityId: dto.businessId,
        meta: { source: 'excel', created, categoriesCreated: plan.newCategories.length, exists: plan.summary.exists, errors: plan.summary.errors },
      });
      return { ...out, created, categoriesCreated: plan.newCategories.length };
    }, { timeoutMs: 60_000 });
  }

  /** Aynı işletmeye eşzamanlı iki içe aktarma aynı ürünü iki kez açmasın. */
  async lock(tx: Tx, businessId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'pos-product-import:' + businessId}, 0))`;
  }

  async context(tx: Tx, businessId: string): Promise<PlanContext> {
    const [{ defaultRate }, categories, items, extra, portions] = await Promise.all([
      businessCountry(tx, businessId),
      tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, name: true, parentId: true, archivedAt: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
      tx.posMenuItem.findMany({ where: { businessId }, select: { id: true, name: true, productKey: true, code: true, barcode: true, archivedAt: true } }),
      tx.posMenuItemBarcode.findMany({ where: { businessId }, select: { barcode: true, itemId: true } }),
      tx.posOption.findMany({ where: { archivedAt: null, barcode: { not: null }, group: { businessId } }, select: { name: true, barcode: true } }),
    ]);
    const back = await revivable(tx, businessId);
    const barcodes = new Map<string, string>();
    for (const i of items) if (i.barcode && !i.archivedAt) barcodes.set(i.barcode, `"${i.name}" ürününde`);
    const openName = new Map(items.filter((i) => !i.archivedAt).map((i) => [i.id, i.name]));
    for (const e of extra) if (openName.has(e.itemId) && !barcodes.has(e.barcode)) barcodes.set(e.barcode, `"${openName.get(e.itemId)}" ürününde (ek barkod)`);
    for (const p of portions) if (p.barcode && !barcodes.has(p.barcode)) barcodes.set(p.barcode, `"${p.name}" porsiyonunda`);
    return {
      categories: categories.map((c) => ({ id: c.id, name: c.name, parentId: c.parentId, archived: !!c.archivedAt })),
      items: items.map((i) => ({ name: i.name, productKey: i.productKey, code: i.code, archived: !!i.archivedAt, ...(i.archivedAt && back.has(i.productKey) && { reviveId: back.get(i.productKey) }) })),
      barcodes,
      defaultTaxBp: defaultRate,
    };
  }

  /** Planı yazar, açılan ürünlerin kimliklerini `plan.items` sırasıyla döner. `active: false` ürünü taslak (satışa kapalı) açar. */
  async apply(tx: Tx, access: Access, businessId: string, plan: ImportPlan, opts: { active?: boolean; categoryI18n?: ReadonlyMap<string, I18nNames>; source: BatchSource; batchId?: string }) {
    const ids = new Map(plan.newCategories.map((c) => [c.key, randomUUID() as string]));
    const catId = (key: string) => (key.startsWith('id:') ? key.slice(3) : ids.get(key)!);
    const catMax = await tx.posMenuCategory.aggregate({ where: { businessId }, _max: { sortOrder: true } });
    let catOrder = (catMax._max.sortOrder ?? -1) + 1;
    // Üst kategoriler önce (alt kategori üstünün kimliğini ister); menu2: seviyeye göre toplu yazılır.
    const byKey = new Map(plan.newCategories.map((c) => [c.key, c]));
    const levelOf = (c: NewCategory): number => {
      const parent = c.parentKey ? byKey.get(c.parentKey) : undefined;
      return parent ? levelOf(parent) + 1 : 0;
    };
    const levels: NewCategory[][] = [];
    for (const c of plan.newCategories) (levels[levelOf(c)] ??= []).push(c);
    for (const level of levels) {
      await tx.posMenuCategory.createMany({
        data: level.map((c) => ({ id: ids.get(c.key)!, accountId: access.accountId, businessId, name: c.name, nameI18n: opts.categoryI18n?.get(c.name) ?? Prisma.DbNull, parentId: c.parentKey ? catId(c.parentKey) : null, sortOrder: catOrder++ })),
      });
    }
    const reportCat = new Map((await tx.posMenuCategory.findMany({ where: { businessId }, select: { id: true, productCategoryId: true } })).map((c) => [c.id, c.productCategoryId]));
    const maxOrders = await tx.posMenuItem.groupBy({ by: ['menuCategoryId'], where: { businessId }, _max: { sortOrder: true } });
    const nextOrder = new Map(maxOrders.map((m) => [m.menuCategoryId, (m._max.sortOrder ?? -1) + 1]));
    const who = await actorName(tx, access);
    const items = plan.items.map((i) => {
      const menuCategoryId = catId(i.categoryKey);
      const sortOrder = nextOrder.get(menuCategoryId) ?? 0;
      nextOrder.set(menuCategoryId, sortOrder + 1);
      return {
        id: i.reviveId ?? (randomUUID() as string),
        accountId: access.accountId,
        businessId,
        menuCategoryId,
        productCategoryId: reportCat.get(menuCategoryId) ?? null,
        name: i.name,
        code: i.code,
        barcode: i.barcode,
        productKey: i.productKey,
        price: i.price,
        taxRateBp: i.taxRateBp,
        saleUnit: i.saleUnit,
        description: i.description,
        nameI18n: i.nameI18n ?? Prisma.DbNull,
        descriptionI18n: i.descriptionI18n ?? Prisma.DbNull,
        sortOrder,
        active: opts.active ?? true,
        updatedByName: who,
      };
    });
    const revived = new Set(plan.items.flatMap((i) => i.reviveId ?? []));
    await reviveItems(tx, access, businessId, items.filter((i) => revived.has(i.id)));
    const fresh = items.filter((i) => !revived.has(i.id));
    if (fresh.length) await tx.posMenuItem.createMany({ data: fresh });
    await noteNewItems(tx, { accountId: access.accountId, businessId }, { id: access.membershipId, name: who }, items.map((i) => i.id));
    const extra = plan.items.flatMap((i, n) => barcodeRows({ accountId: access.accountId, businessId, itemId: items[n].id }, i.extraBarcodes));
    if (extra.length) {
      // Arşivdeki ürünün ek barkodu yeni ürüne geçer (ürün formundaki davranış).
      await tx.posMenuItemBarcode.deleteMany({ where: { businessId, barcode: { in: extra.map((b) => b.barcode) }, item: { archivedAt: { not: null } } } });
      await tx.posMenuItemBarcode.createMany({ data: extra });
    }
    const itemIds = items.map((i) => i.id);
    await recordBatch(tx, access, { id: opts.batchId, businessId, source: opts.source, itemIds, groupIds: [...ids.values()] });
    return itemIds;
  }
}
