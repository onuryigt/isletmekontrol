/**
 * Satış ekranı ile satış kayıtları arasındaki köprü (POS-1).
 *
 * Her şubenin bir "Satış ekranı" satış kaynağı vardır (tür POS, ilk satışta
 * ya da ilk fiyat değişikliğinde açılır). Adisyon bu kaynağa var olan yazma
 * yoluyla (`upsert`) yazılır. Yazmadan önce kaynağın eşlemeleri katalogdan
 * doldurulur: ürün → rapor kategorisi, ödeme adı → ödeme türü, personel →
 * üyelik. Böylece kasa bağlantısındaki elle eşleme adımı POS'ta gerekmez.
 */
import { Prisma, SalePaymentMethod } from '@prisma/client';

import { noticeRecipients } from '../access/notice-access';
import { enqueueSaleEvents } from '../api-access/webhook-events';
import type { Tx } from '../db/prisma.service';
import type { NotificationsService } from '../notifications/notifications.service';
import { holdMembers } from '../members/hold-members';
import { lockMappings } from '../pos-hub/resolve';
import { notifySuspicious } from '../sales/sale-alerts.service';
import { NormalizedPriceChange, NormalizedSale, paymentKeyOf, staffKeyOf } from '../sales/normalized';
import { runSalesBeforeDelete } from '../sales/sales-hooks';
import { insertPriceChanges, upsert } from '../sales/sales-writer';
import { t as tr } from '../i18n/dictionary';

export const POS_SOURCE_NAME = 'Satış ekranı';

/** Şubenin POS satış kaynağı; yoksa açılır. */
export async function ensurePosSource(tx: Tx, accountId: string, businessId: string, branchId: string): Promise<string> {
  const found = await tx.salesSource.findFirst({ where: { branchId, kind: 'POS', archivedAt: null }, select: { id: true } });
  if (found) return found.id;
  // Aynı şubede iki terminalin ilk satışı aynı anda gelirse tek kaynak açılsın.
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-source:${branchId}`}, 0))`);
  const again = await tx.salesSource.findFirst({ where: { branchId, kind: 'POS', archivedAt: null }, select: { id: true } });
  if (again) return again.id;
  const created = await tx.salesSource.create({ data: { accountId, businessId, branchId, name: POS_SOURCE_NAME, kind: 'POS' } });
  return created.id;
}

/**
 * Üyenin puanına satış kaydından ÖNCE yazan işlem (puanla ödeme, silme, iade) baştan alır. Nakit kapanış kasayı, eşlemeyi,
 * sonra kazanımı yazarken üyeyi kilitler; önce üyeyi kilitleyen ödeme onunla karşılıklı beklerdi (40P01).
 * Tek sıra: kampanya hakkı → cari → kasa → satış eşlemesi → program → üye.
 */
export async function lockSales(tx: Tx, s: { accountId: string; businessId: string; branchId: string }): Promise<void> {
  await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`pos-kasa:${s.branchId}`}, 0))`);
  await lockMappings(tx, await ensurePosSource(tx, s.accountId, s.businessId, s.branchId));
}

export interface MappingSeed {
  products: { productKey: string; label: string; productCategoryId: string | null }[];
  payments: { label: string; kind: SalePaymentMethod }[];
  staff: { membershipId: string; name: string }[];
}

/**
 * Katalogdaki bilgiyi kaynağın eşlemelerine yazar (katalog esastır). Hesaptan çıkarılmış kişinin
 * eşlemesi adıyla, üyeliği boş yazılır; elle başka üyeye bağlanmışsa o bağ kalır. `alsoRefs`: fişte
 * adı geçen öteki kişiler; satış satırlarına da üyelik yazıldığı için hepsi baştan kilitlenir.
 */
export async function seedMappings(tx: Tx, accountId: string, sourceId: string, seed: MappingSeed, alsoRefs: string[] = []) {
  const rows: Prisma.Sql[] = [];
  const val = (kind: string, key: string, label: string, categoryId: string | null, payment: SalePaymentMethod | null, membershipId: string | null) =>
    Prisma.sql`(gen_random_uuid(), ${accountId}::uuid, ${sourceId}::uuid, ${kind}::"PosMappingKind", ${key}, ${label.slice(0, 200)}, 0, ${categoryId}::uuid, ${payment}::"SalePaymentMethod", ${membershipId}::uuid, true, now(), now(), now(), now())`;
  for (const p of seed.products) rows.push(val('PRODUCT', p.productKey, p.label, p.productCategoryId, null, null));
  for (const p of seed.payments) {
    const key = paymentKeyOf(p.label, p.kind);
    if (key) rows.push(val('PAYMENT', key, p.label, null, p.kind, null));
  }
  await lockMappings(tx, sourceId);
  const live = await holdMembers(tx, [...seed.staff.map((s) => s.membershipId), ...alsoRefs]);
  for (const s of seed.staff) rows.push(val('STAFF', staffKeyOf(s.membershipId, s.name)!, s.name, null, null, live.has(s.membershipId) ? s.membershipId : null));
  if (!rows.length) return;
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO pos_mappings (id, account_id, source_id, kind, external_key, external_label, seen_count, category_id, payment_method, membership_id, auto, first_seen_at, last_seen_at, created_at, updated_at)
    -- Sıra sabittir: aynı anda kapanan iki adisyon ortak ürünleri aynı sırayla kilitler (keşif de bu sırayı kullanır).
    SELECT * FROM (VALUES ${Prisma.join(rows)}) v(id, account_id, source_id, kind, external_key) ORDER BY kind, external_key COLLATE "C"
    ON CONFLICT (source_id, kind, external_key) DO UPDATE SET
      category_id = CASE WHEN EXCLUDED.kind = 'PRODUCT' THEN EXCLUDED.category_id ELSE pos_mappings.category_id END,
      payment_method = CASE WHEN EXCLUDED.kind = 'PAYMENT' THEN EXCLUDED.payment_method ELSE pos_mappings.payment_method END,
      membership_id = CASE WHEN EXCLUDED.kind = 'STAFF' THEN COALESCE(EXCLUDED.membership_id, pos_mappings.membership_id) ELSE pos_mappings.membership_id END,
      external_label = EXCLUDED.external_label,
      ignored = false,
      updated_at = now()`);
}

/** Fişte üyeliğiyle geçen kişiler (satan, kalemi ekleyen ya da silen). */
const memberRefs = (sale: NormalizedSale): string[] =>
  [sale.staffId, ...sale.items.map((i) => i.staffId), ...(sale.removedItems ?? []).map((i) => i.removedById)].filter((id): id is string => !!id);

export interface MirrorTarget {
  accountId: string;
  businessId: string;
  branchId: string;
  currency: string;
}

/**
 * Adisyonun satış kaydını yazar ya da (kalemi kalmamış adisyonda) siler.
 * Dönüş: satış kaydının kimliği ve iş günü (silindiyse ikisi de null).
 */
export async function writeMirror(
  tx: Tx,
  notifications: NotificationsService | null,
  t: MirrorTarget,
  sale: NormalizedSale,
  seed: MappingSeed,
  opts: { existingSaleId: string | null },
): Promise<{ saleId: string | null; businessDate: Date | null }> {
  const sourceId = await ensurePosSource(tx, t.accountId, t.businessId, t.branchId);
  await lockMappings(tx, sourceId);
  // POS-4: kalemi kalmamış ama iptal/zayi izi olan adisyonun kaydı silinmez.
  if (!sale.items.length && !sale.removedItems?.length) {
    if (opts.existingSaleId) {
      // Duyurulmuş satışın kaydı siliniyor (yeniden açılıp başka adisyona birleşti): alıcı onu saymayı bırakmalı.
      await enqueueSaleEvents(tx, t.accountId, [{ saleId: opts.existingSaleId, event: 'sale.cancelled', before: 'OPEN' }]);
      await runSalesBeforeDelete(tx, t.accountId, [opts.existingSaleId]);
      await tx.sale.deleteMany({ where: { id: opts.existingSaleId } });
    }
    return { saleId: null, businessDate: null };
  }
  const notices: ('POS_ORDER_NOTIFY' | 'POS_PAYMENT_NOTIFY')[] = [];
  if (notifications && sale.type === 'SALE' && sale.status !== 'CANCELLED') {
    if (!opts.existingSaleId && sale.items.length) notices.push('POS_ORDER_NOTIFY');
    const paid = sale.payments.filter((p) => !p.removed && (!p.state || p.state === 'SUCCESS')).length;
    if (paid && (!opts.existingSaleId || paid > await tx.salePayment.count({ where: { accountId: t.accountId, saleId: opts.existingSaleId } }))) {
      notices.push('POS_PAYMENT_NOTIFY');
    }
  }
  await seedMappings(tx, t.accountId, sourceId, seed, memberRefs(sale));
  const res = await upsert(tx, { accountId: t.accountId, businessId: t.businessId, sourceId, currency: t.currency }, [sale]);
  if (notifications) await notifySuspicious(tx, notifications, t.accountId, res.watch);
  const row = await tx.sale.findUniqueOrThrow({ where: { accountId_sourceId_externalId: { accountId: t.accountId, sourceId, externalId: sale.externalId } }, select: { id: true, businessDate: true } });
  if (notifications && notices.length) {
    const branch = await tx.branch.findFirstOrThrow({ where: { accountId: t.accountId, id: t.branchId, businessId: t.businessId }, select: { id: true, businessId: true, name: true } });
    for (const kind of notices) {
      await notifications.notifyLocalized(tx, t.accountId, {
        kind, branchId: branch.id, inAppOnly: true, entityType: 'SALE', entityId: row.id,
        title: (lang) => (kind === 'POS_ORDER_NOTIFY' ? tr(lang, 'Yeni sipariş · {branch}', { branch: branch.name }) : tr(lang, 'Ödeme alındı · {branch}', { branch: branch.name })),
        recipients: await noticeRecipients(tx, t.accountId, branch, kind),
      });
    }
  }
  return { saleId: row.id, businessDate: row.businessDate };
}

/** Katalogdaki fiyat değişikliğini 38. aşamanın fiyat değişikliği kaydına yazar. */
export async function recordPriceChanges(
  tx: Tx,
  t: { accountId: string; businessId: string },
  changes: (NormalizedPriceChange & { branchId: string })[],
) {
  const byBranch = new Map<string, NormalizedPriceChange[]>();
  for (const c of changes) {
    if (c.oldPrice === c.newPrice) continue;
    const list = byBranch.get(c.branchId) ?? [];
    list.push(c);
    byBranch.set(c.branchId, list);
  }
  let n = 0;
  for (const [branchId, list] of byBranch) {
    const sourceId = await ensurePosSource(tx, t.accountId, t.businessId, branchId);
    n += await insertPriceChanges(tx, { accountId: t.accountId, businessId: t.businessId, branchId, sourceId }, list);
  }
  return n;
}
