/**
 * Kasa eşlemelerinin uygulanması (34. aşama).
 *
 * Satır yazılırken kasadaki değerlerin anahtarı (ürün, kategori, KDV, ödeme,
 * garson) satıra yazılır. Buradaki iki adım:
 *
 * 1. Keşif: kaynakta görülen her yeni değer `pos_mappings`'e eklenir ve
 *    açık kurallarla kendiliğinden çözülür ("Nakit" → nakit, "%10" → %10,
 *    bizim kategoriyle aynı adlı kategori). Garson kendiliğinden bağlanmaz:
 *    ad benzerliği yalnızca öneri olarak gösterilir (yanlış kişiye prim
 *    yazılmasın).
 * 2. Çözüm: eşlemeler satırlara yazılır (kategori, KDV oranı, ödeme türü,
 *    personel). Eşleme değişince aynı adım kaynağın bütün satırlarına
 *    yeniden uygulanır; raporlar ve prim hep güncel eşlemeyi görür.
 *
 * Hepsi hesabın bağlamında, RLS altında çalışır.
 */
import { PosMappingKind, Prisma } from '@prisma/client';

import { idList } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { normKey } from '../sales/parse';
import { paymentMethodOf, taxRateFromLabel } from '../sales/normalized';
import { runSalesAfterWrite } from '../sales/sales-hooks';

export const MAPPING_KINDS: PosMappingKind[] = ['PRODUCT', 'CATEGORY', 'TAX', 'PAYMENT', 'STAFF'];

interface Scope {
  accountId: string;
  sourceId: string;
  /** Yalnızca bu satışlar; verilmezse kaynağın bütün satışları. */
  saleIds?: string[];
}

/**
 * Sorguların fiş tarafı. Belirli fişler verildiyse önce o fişler tek geçişte
 * `batch` adıyla ayrılır (MATERIALIZED), kalem ve ödemeler bu küçük kümeyle
 * birleştirilir. Böylece istatistikler hesabı tanımasa da (yeni hesap, ilk
 * toplu gönderim) sorgunun maliyeti gönderilen fiş sayısıyla sınırlı kalır;
 * fiş kimlikleri her (kalem, fiş) çifti için yeniden taranmaz.
 * `cte`: WITH listesine eklenecek tanım (yoksa boş); `from`: `s` takma adlı kaynak.
 */
function saleSet(scope: Scope): { cte: Prisma.Sql | null; from: Prisma.Sql } {
  if (!scope.saleIds) return { cte: null, from: Prisma.sql`sales s` };
  return {
    cte: Prisma.sql`batch AS MATERIALIZED (
      SELECT b.id, b.source_id, b.staff_ref, b.staff_name FROM ${idList(scope.saleIds)} JOIN sales b ON b.id = w.id
        WHERE b.source_id = ${scope.sourceId}::uuid
    )`,
    from: Prisma.sql`batch s`,
  };
}

interface DiscoveredRow {
  id: string;
  kind: PosMappingKind;
  external_key: string;
  external_label: string;
  inserted: boolean;
}

/**
 * Kaynağın eşlemelerini değiştiren işlemler sıraya girer. Bir işlem eşlemeleri birden çok adımda
 * kilitler (katalogdan yazma, keşif, elle düzeltme) ve düzeltme satış satırlarına da yazar; satırları
 * tek tek sıralamak adımlar arasındaki kilitlenmeyi (40P01) önlemez. Bu yüzden kilit, işlem eşlemeye
 * ya da var olan satış satırına dokunmadan önce alınır. Birden çok kaynak hep aynı sırayla kilitlenir.
 */
export async function lockMappings(tx: Tx, ...sourceIds: string[]): Promise<void> {
  for (const id of [...new Set(sourceIds)].sort()) {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-mappings:${id}`}, 0))`);
  }
}

/**
 * Görülen değerleri eşleme tablosuna ekler. `full`: kaynağın tamamı yeniden
 * sayılır (görülme sayısı baştan hesaplanır); değilse sayılar artar.
 */
export async function discover(tx: Tx, scope: Scope, opts: { full?: boolean } = {}): Promise<number> {
  if (scope.saleIds && scope.saleIds.length === 0) return 0;
  await lockMappings(tx, scope.sourceId);
  const { cte, from } = saleSet(scope);
  const k = (kind: PosMappingKind) => Prisma.sql`${kind}::"PosMappingKind"`;
  const seen = opts.full
    ? Prisma.sql`seen_count = EXCLUDED.seen_count`
    : Prisma.sql`seen_count = pos_mappings.seen_count + EXCLUDED.seen_count`;
  const rows = await tx.$queryRaw<DiscoveredRow[]>(Prisma.sql`
    WITH ${cte ? Prisma.sql`${cte},` : Prisma.empty} found AS (
      SELECT ${k('PRODUCT')} AS kind, si.product_key AS key, max(si.name) AS label, count(*)::int AS n
        FROM sale_items si JOIN ${from} ON s.id = si.sale_id
        WHERE s.source_id = ${scope.sourceId}::uuid AND si.product_key IS NOT NULL
        GROUP BY si.product_key
      UNION ALL
      SELECT ${k('CATEGORY')}, si.category_key, max(si.category), count(*)::int
        FROM sale_items si JOIN ${from} ON s.id = si.sale_id
        WHERE s.source_id = ${scope.sourceId}::uuid AND si.category_key IS NOT NULL
        GROUP BY si.category_key
      UNION ALL
      SELECT ${k('TAX')}, si.tax_key, max(COALESCE(si.tax_label, si.tax_key)), count(*)::int
        FROM sale_items si JOIN ${from} ON s.id = si.sale_id
        WHERE s.source_id = ${scope.sourceId}::uuid AND si.tax_key IS NOT NULL
        GROUP BY si.tax_key
      UNION ALL
      SELECT ${k('PAYMENT')}, sp.label_key, max(COALESCE(sp.label, sp.method::text)), count(*)::int
        FROM sale_payments sp JOIN ${from} ON s.id = sp.sale_id
        WHERE s.source_id = ${scope.sourceId}::uuid AND sp.label_key IS NOT NULL
        GROUP BY sp.label_key
      UNION ALL
      SELECT ${k('STAFF')}, x.key, max(x.label), count(DISTINCT x.sale_id)::int FROM (
        SELECT s.id AS sale_id, s.staff_ref AS key, COALESCE(s.staff_name, s.staff_ref) AS label
          FROM ${from} WHERE s.source_id = ${scope.sourceId}::uuid AND s.staff_ref IS NOT NULL
        UNION ALL
        SELECT s.id, si.staff_ref, COALESCE(si.staff_name, si.staff_ref)
          FROM sale_items si JOIN ${from} ON s.id = si.sale_id
          WHERE s.source_id = ${scope.sourceId}::uuid AND si.staff_ref IS NOT NULL
        UNION ALL
        -- Kalem silen kişi (38. aşama): satışı olmasa da eşleme ekranında çıkar.
        SELECT s.id, ri.removed_by_ref, COALESCE(ri.removed_by_name, ri.removed_by_ref)
          FROM sale_removed_items ri JOIN ${from} ON s.id = ri.sale_id
          WHERE s.source_id = ${scope.sourceId}::uuid AND ri.removed_by_ref IS NOT NULL
      ) x GROUP BY x.key
    )
    INSERT INTO pos_mappings (id, account_id, source_id, kind, external_key, external_label, seen_count, updated_at)
    SELECT gen_random_uuid(), ${scope.accountId}::uuid, ${scope.sourceId}::uuid, kind, key, left(COALESCE(NULLIF(btrim(label), ''), key), 200), n, now()
      FROM found ORDER BY kind, key COLLATE "C"
    ON CONFLICT (source_id, kind, external_key) DO UPDATE SET ${seen}, last_seen_at = now()
    RETURNING id, kind, external_key, external_label, (xmax = 0) AS inserted
  `);
  const fresh = rows.filter((r) => r.inserted);
  if (fresh.length) await applyAutoRules(tx, scope.sourceId, fresh);
  return fresh.length;
}

/** Yeni görülen değerlere açık kuralları uygular. */
async function applyAutoRules(tx: Tx, sourceId: string, fresh: DiscoveredRow[]) {
  const needsCategories = fresh.some((r) => r.kind === 'CATEGORY');
  let categories = new Map<string, string>();
  if (needsCategories) {
    const source = await tx.salesSource.findUnique({ where: { id: sourceId }, select: { businessId: true } });
    const list = source
      ? await tx.productCategory.findMany({ where: { businessId: source.businessId, archivedAt: null }, select: { id: true, name: true } })
      : [];
    categories = new Map(list.map((c) => [normKey(c.name), c.id]));
  }
  for (const r of fresh) {
    let data: Prisma.PosMappingUpdateInput | null = null;
    if (r.kind === 'PAYMENT') {
      const m = paymentMethodOf(r.external_label);
      if (m !== 'OTHER') data = { paymentMethod: m, auto: true };
    } else if (r.kind === 'TAX') {
      const rate = taxRateFromLabel(r.external_label) ?? taxRateFromLabel(r.external_key);
      if (rate !== null) data = { taxRateBp: rate, auto: true };
    } else if (r.kind === 'CATEGORY') {
      const id = categories.get(r.external_key);
      if (id) data = { category: { connect: { id } }, auto: true };
    }
    if (data) await tx.posMapping.update({ where: { id: r.id }, data });
  }
}

/**
 * Eşlemeleri satırlara yazar. `kinds` verilirse yalnızca o türlerin
 * etkilediği sütunlar güncellenir (eşleme değişikliğinde gereksiz yazma olmasın).
 */
export async function resolve(tx: Tx, scope: Scope, kinds: PosMappingKind[] = MAPPING_KINDS): Promise<void> {
  if (scope.saleIds && scope.saleIds.length === 0) return;
  const { cte, from } = saleSet(scope);
  const withSet = cte ? Prisma.sql`WITH ${cte}` : Prisma.empty;
  const want = new Set(kinds);
  const lookup = (kind: PosMappingKind, col: Prisma.Sql, keyExpr: Prisma.Sql) =>
    Prisma.sql`(SELECT m.${col} FROM pos_mappings m WHERE m.source_id = s.source_id AND m.kind = ${kind}::"PosMappingKind" AND m.external_key = ${keyExpr} AND NOT m.ignored)`;
  const raw = Prisma.raw;

  const itemSets: Prisma.Sql[] = [];
  if (want.has('PRODUCT') || want.has('CATEGORY')) {
    itemSets.push(Prisma.sql`category_id = COALESCE(${lookup('PRODUCT', raw('category_id'), raw('si.product_key'))}, ${lookup('CATEGORY', raw('category_id'), raw('si.category_key'))})`);
  }
  if (want.has('TAX')) itemSets.push(Prisma.sql`tax_rate_bp = COALESCE(${lookup('TAX', raw('tax_rate_bp'), raw('si.tax_key'))}, si.tax_rate_bp)`);
  if (want.has('STAFF')) itemSets.push(Prisma.sql`staff_membership_id = ${lookup('STAFF', raw('membership_id'), raw('si.staff_ref'))}`);
  if (itemSets.length) {
    await tx.$executeRaw(Prisma.sql`
      ${withSet} UPDATE sale_items si SET ${Prisma.join(itemSets, ', ')}
      FROM ${from} WHERE s.id = si.sale_id AND s.source_id = ${scope.sourceId}::uuid`);
  }
  if (want.has('STAFF')) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE sales s SET staff_membership_id = ${lookup('STAFF', raw('membership_id'), raw('s.staff_ref'))}
      ${scope.saleIds ? Prisma.sql`FROM ${idList(scope.saleIds)} WHERE s.id = w.id AND` : Prisma.sql`WHERE`} s.source_id = ${scope.sourceId}::uuid`);
  }
  if (want.has('STAFF')) {
    await tx.$executeRaw(Prisma.sql`
      ${withSet} UPDATE sale_removed_items ri SET removed_by_membership_id = ${lookup('STAFF', raw('membership_id'), raw('ri.removed_by_ref'))}
      FROM ${from} WHERE s.id = ri.sale_id AND s.source_id = ${scope.sourceId}::uuid`);
  }
  if (want.has('PAYMENT')) {
    await tx.$executeRaw(Prisma.sql`
      ${withSet} UPDATE sale_payments sp SET method = COALESCE(${lookup('PAYMENT', raw('payment_method'), raw('sp.label_key'))}, sp.method)
      FROM ${from} WHERE s.id = sp.sale_id AND s.source_id = ${scope.sourceId}::uuid`);
  }
}

/** Yeni yazılan satışlar için: keşif + çözüm. */
export async function afterWrite(tx: Tx, scope: Scope): Promise<void> {
  if (scope.saleIds && scope.saleIds.length === 0) return;
  await discover(tx, scope);
  await resolve(tx, scope);
  // 50. aşama: satıştan stok düşümü gibi eklentiler.
  if (scope.saleIds) await runSalesAfterWrite(tx, scope.accountId, scope.saleIds);
  // Tazelik: bu kaynaktan veri geldi; gecikme uyarısı yeniden kurulabilir.
  await tx.$executeRaw(Prisma.sql`
    UPDATE sales_sources SET last_data_at = now(), stale_notified_at = NULL, down_notified_at = NULL WHERE id = ${scope.sourceId}::uuid`);
}
