/**
 * Cari ve fatura: servislerin ortak veri yardımcıları (yetki, kapsam,
 * etiket bağları, hazır KDV grupları, dışa aktarma).
 */
import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { LedgerTagOwner, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import type { PermissionKey } from '../access/permissions';
import { ID_FILTER_LIMIT, inChunks } from '../db/id-list';
import type { Tx } from '../db/prisma.service';
import { csvCell, CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { dayOf, plusDays } from './finance';
import { dbDate, FinBranch, mustDay, readOnlyRequest, visibleBranches } from './finance-common';
import { balanceEffect, DEFAULT_VAT_GROUPS, InvoiceKind, MAX_TAGS_PER_RECORD, sideOf, TagDirection, taxIdError } from './ledger';
import { tmsg } from '../i18n/msg';
import { trContains, trNameKey } from '../db/tr-search';

/** Cari ve fatura kayıtlarını görebilenler. */
export const LEDGER_READERS = ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'] as const satisfies readonly PermissionKey[];
/** Cari kart açıp düzenleyebilenler. */
export const PARTY_WRITERS = ['INVOICE_CREATE', 'FINANCE_MANAGE'] as const satisfies readonly PermissionKey[];
/** Etiket ve KDV grubu listelerini görebilenler (seçim kutuları için gider girenler de). */
export const DEFINITION_READERS = ['FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'] as const satisfies readonly PermissionKey[];

export const clean = (v: string | null | undefined) => {
  const t = (v ?? '').trim().replace(/\s+/g, ' ');
  return t || null;
};

/** Türkçe büyük-küçük harf duyarsız karşılaştırma anahtarı. */
export const nameKey = (v: string) => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');

/** Bu adı taşıyan tedarikçi kartı (kart açılırkenki aynı ad denetimiyle aynı kural: `nameKey`). */
export async function supplierByName(tx: Tx, businessId: string, name: string): Promise<{ id: string; name: string } | null> {
  const rows = await tx.ledgerParty.findMany({ where: { businessId, isSupplier: true, archivedAt: null, ...trContains('name', name) }, select: { id: true, name: true } });
  return rows.find((r) => nameKey(r.name) === nameKey(name)) ?? null;
}

/** Fatura kalemlerinde bu adların (`nameKey` gibi) geçen bütün yazılışları; `scope` satır (l) ve belge (i) koşuludur. */
export async function productNameForms(tx: Tx, names: string[], scope: Prisma.Sql): Promise<string[]> {
  const rows = await tx.$queryRaw<{ name: string }[]>(Prisma.sql`
    SELECT DISTINCT l.product_name AS name FROM ledger_invoice_lines l JOIN ledger_invoices i ON i.id = l.invoice_id
    WHERE ${scope} AND ${trNameKey(Prisma.sql`l.product_name`)} IN (SELECT ${trNameKey(Prisma.sql`n`)} FROM unnest(${names}::text[]) n)`);
  return rows.map((r) => r.name);
}

/**
 * İzinlerden biriyle görülen şubeler ve işletmeleri. `businessId` verilirse
 * yalnızca o işletme; kapsam dışıysa 403.
 */
export async function ledgerScope(
  tx: Tx,
  access: Access,
  perms: readonly PermissionKey[],
  filter: { businessId?: string; branchId?: string } = {},
): Promise<{ branches: FinBranch[]; branchIds: string[]; businessIds: string[] }> {
  const branches = await visibleBranches(tx, access, perms, { ...filter, includeArchived: true });
  if (filter.businessId && !branches.length) {
    const exists = await tx.business.findUnique({ where: { id: filter.businessId }, select: { id: true } });
    if (!exists) throw new NotFoundException('İşletme bulunamadı.');
    throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }
  return { branches, branchIds: branches.map((b) => b.id), businessIds: [...new Set(branches.map((b) => b.businessId))] };
}

/** Kişi başka şubede alışveriş ediyor olabilir: "azaldı, bıraktı" diyen özet yalnız bütün şubeleri görene verilir. */
export async function seesAllBranches(tx: Tx, businessId: string, branchIds: string[]): Promise<boolean> {
  return (await tx.branch.count({ where: { businessId, id: { notIn: branchIds } } })) === 0;
}

/** İşletmenin en az bir şubesini bu izinlerden biriyle kapsıyor mu? */
export async function coversAnyBranch(tx: Tx, access: Access, businessId: string, perms: readonly PermissionKey[]): Promise<boolean> {
  if (perms.some((p) => access.coversBusiness(p, businessId))) return true;
  const rows = await tx.branch.findMany({ where: { businessId }, select: { id: true, businessId: true } });
  return rows.some((b) => perms.some((p) => access.coversBranch(p, b)));
}

/**
 * Belge ve rapor aralığı. İkisi de boşsa sınırsızdır ("tüm zamanlar");
 * yalnızca biri verilirse diğeri açık kalır. Üst sınır yoktur: listeler
 * satır sayısıyla sınırlanır, böylece geniş aralık hata vermez.
 */
export function openRange(from: string | undefined, to: string | undefined): { from: string | null; to: string | null } {
  const f = from ? mustDay(from, 'Başlangıç tarihi') : null;
  const t = to ? mustDay(to, 'Bitiş tarihi') : null;
  if (f && t && t < f) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
  return { from: f, to: t };
}

export const dateWhere = (r: { from: string | null; to: string | null }) =>
  r.from || r.to ? { ...(r.from ? { gte: dbDate(r.from) } : {}), ...(r.to ? { lte: dbDate(r.to) } : {}) } : undefined;

/** Ayın ilk günü. */
export const monthStartOf = (day: string) => `${day.slice(0, 7)}-01`;
export { dayOf, plusDays };

// ---------------------------------------------------------------------------
// Etiketler
// ---------------------------------------------------------------------------

export interface TagView {
  id: string;
  name: string;
  color: string;
  direction: TagDirection;
  archived: boolean;
}

/** Kayıtların etiketleri: sahip kimliği → etiketler (ada göre sıralı). */
export async function tagsOf(tx: Tx, ownerType: LedgerTagOwner, ownerIds: string[]): Promise<Map<string, TagView[]>> {
  const map = new Map<string, TagView[]>();
  if (!ownerIds.length) return map;
  const rows = await inChunks(ownerIds, (part) =>
    tx.ledgerTagLink.findMany({
      where: { ownerType, ownerId: { in: part } },
      include: { tag: { select: { id: true, name: true, color: true, direction: true, archivedAt: true } } },
      orderBy: { tag: { name: 'asc' } },
    }),
  );
  for (const r of rows) {
    const list = map.get(r.ownerId) ?? [];
    list.push({ id: r.tag.id, name: r.tag.name, color: r.tag.color, direction: r.tag.direction, archived: !!r.tag.archivedAt });
    map.set(r.ownerId, list);
  }
  return map;
}

/** Bu etiketi taşıyan kayıtların kimlikleri (liste süzgeci için). */
export async function ownersWithTag(tx: Tx, ownerType: LedgerTagOwner, tagId: string): Promise<string[]> {
  const rows = await tx.ledgerTagLink.findMany({ where: { ownerType, tagId }, select: { ownerId: true } });
  return rows.map((r) => r.ownerId);
}

/**
 * Etiket süzgeci. Koşula sığan liste `where` ile sorguya girer; sığmayan
 * uzun listede `keep` döner, okunan kimlikler bellekte onunla süzülür.
 */
export async function tagFilter(tx: Tx, ownerType: LedgerTagOwner, tagId: string | undefined): Promise<{ where: { id?: { in: string[] } }; keep: ((id: string) => boolean) | null }> {
  if (!tagId) return { where: {}, keep: null };
  const ids = await ownersWithTag(tx, ownerType, tagId);
  if (ids.length <= ID_FILTER_LIMIT) return { where: { id: { in: ids } }, keep: null };
  const set = new Set(ids);
  return { where: {}, keep: (id) => set.has(id) };
}

/**
 * Bu etiketi belgenin kendisinde ya da kalemlerinden birinde taşıyan faturalar.
 * Etiket çoğunlukla kaleme takılır (ör. "Hammadde"); listede etikete göre
 * süzünce o kalemi içeren belge de görünmelidir.
 */
export async function invoicesWithTag(tx: Tx, tagId: string): Promise<string[]> {
  // Tek sorgu: etiketli kalemler kimlik listesiyle sorulunca 32 binden sonra açılmıyordu.
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT owner_id::text AS id FROM ledger_tag_links WHERE owner_type = 'INVOICE' AND tag_id = ${tagId}::uuid
    UNION SELECT l.invoice_id::text FROM ledger_tag_links t JOIN ledger_invoice_lines l ON l.id = t.owner_id WHERE t.owner_type = 'INVOICE_LINE' AND t.tag_id = ${tagId}::uuid`;
  return rows.map((r) => r.id);
}

/**
 * Kaydın etiketlerini verilen listeyle değiştirir. Etiketler aynı işletmeye
 * ait olmalı; arşivlenmiş etiket yeni takılamaz (zaten takılıysa kalır).
 * `fits`: etiket yönü kayda uymuyorsa hata verir.
 */
export async function setTags(
  tx: Tx,
  accountId: string,
  businessId: string,
  ownerType: LedgerTagOwner,
  ownerId: string,
  tagIds: string[] | undefined,
  fits?: (direction: TagDirection) => boolean,
): Promise<void> {
  if (tagIds === undefined) return;
  const wanted = [...new Set(tagIds)];
  if (wanted.length > MAX_TAGS_PER_RECORD) throw new BadRequestException(tmsg('Bir kayda en fazla {max} etiket takılabilir.', { max: MAX_TAGS_PER_RECORD }));
  const current = await tx.ledgerTagLink.findMany({ where: { ownerType, ownerId }, select: { id: true, tagId: true } });
  const has = new Set(current.map((c) => c.tagId));
  const add = wanted.filter((id) => !has.has(id));
  if (add.length) {
    const tags = await tx.ledgerTag.findMany({ where: { id: { in: add }, businessId } });
    if (tags.length !== add.length) throw new BadRequestException('Etiket bu işletmeye ait değil.');
    const archived = tags.find((t) => t.archivedAt);
    if (archived) throw new BadRequestException(tmsg('"{tag}" etiketi arşivde; kullanmak için geri alın.', { tag: archived.name }));
    const wrong = fits ? tags.find((t) => !fits(t.direction)) : undefined;
    if (wrong) throw new BadRequestException(tmsg('"{tag}" etiketi bu kayıt türünde kullanılamaz (yönü uymuyor).', { tag: wrong.name }));
    await tx.ledgerTagLink.createMany({ data: add.map((tagId) => ({ accountId, tagId, ownerType, ownerId })), skipDuplicates: true });
  }
  const drop = current.filter((c) => !wanted.includes(c.tagId)).map((c) => c.id);
  if (drop.length) await tx.ledgerTagLink.deleteMany({ where: { id: { in: drop } } });
}

// ---------------------------------------------------------------------------
// KDV grupları
// ---------------------------------------------------------------------------

/** İşletmenin hazır KDV grupları yoksa ekler (tekrar çalışsa da çoğaltmaz). */
export async function ensureVatGroups(tx: Tx, accountId: string, businessId: string) {
  if (readOnlyRequest()) return;
  const count = await tx.vatGroup.count({ where: { businessId } });
  if (count) return;
  await tx.vatGroup.createMany({
    data: DEFAULT_VAT_GROUPS.map((g, i) => ({ accountId, businessId, name: g.name, rate: g.rate, systemKey: g.key, sortOrder: i + 1 })),
    skipDuplicates: true,
  });
}

// ---------------------------------------------------------------------------
// Dışa aktarma
// ---------------------------------------------------------------------------

export interface LedgerFile {
  filename: string;
  mime: string;
  body: string | Buffer;
  meta: Record<string, unknown>;
  /** Satır sınırına takıldı, dosya eksik (`X-Truncated` başlığı). */
  truncated?: boolean;
}

/** CSV ya da Excel dosyası; `footer` toplam ya da uyarı satırıdır (Excel ve CSV'nin sonuna eklenir). */
export function tableFile<T>(
  format: 'csv' | 'xlsx' | undefined,
  base: string,
  sheet: string,
  columns: (CsvColumn<T> & { width?: number })[],
  rows: T[],
  meta: Record<string, unknown>,
  footer?: (string | number | null)[],
): LedgerFile {
  if (format === 'xlsx') {
    const body: XlsxCell[][] = [columns.map((c) => c.header), ...rows.map((r) => columns.map((c) => c.value(r) as XlsxCell))];
    if (footer) body.push(footer as XlsxCell[]);
    return {
      filename: `${base}.xlsx`,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: buildXlsx([{ name: sheet, rows: body, widths: columns.map((c) => c.width ?? 16) }]),
      meta,
    };
  }
  let csv = toCsv(columns, rows);
  if (footer) csv += footer.map((v) => csvCell(v)).join(';') + '\r\n';
  return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: csv, meta };
}

export const tl = (kurus: number) => kurus / 100;

// ---------------------------------------------------------------------------
// Bakiye ve açık tutar
// ---------------------------------------------------------------------------

export interface PaidAmount {
  paid: number;
  pending: number;
  /** Bağlı onaylı iadelerin toplamı. */
  returned: number;
  closed: number;
}

/**
 * Faturaların kapanan tutarı (`closed`: ödenen ve bağlı iade): yalnızca onaylı ödeme / tahsilat eşlemeleri
 * sayılır. `pending`: henüz onaylanmamış ödemelerin eşlediği tutar.
 */
export async function paidAmounts(tx: Tx, invoiceIds: string[]): Promise<Map<string, PaidAmount>> {
  const map = new Map<string, PaidAmount>();
  if (!invoiceIds.length) return map;
  const rows = await tx.ledgerAllocation.findMany({
    where: { invoiceId: { in: invoiceIds }, payment: { deletedAt: null, status: { in: ['APPROVED', 'DRAFT', 'PENDING'] } } },
    select: { invoiceId: true, amount: true, payment: { select: { status: true } } },
  });
  for (const r of rows) {
    const cur = map.get(r.invoiceId) ?? { paid: 0, pending: 0, returned: 0, closed: 0 };
    if (r.payment.status === 'APPROVED') cur.paid += r.amount;
    else cur.pending += r.amount;
    cur.closed = cur.paid;
    map.set(r.invoiceId, cur);
  }
  for (const [id, returned] of await returnedAmounts(tx, invoiceIds)) {
    const cur = map.get(id) ?? { paid: 0, pending: 0, returned: 0, closed: 0 };
    map.set(id, { ...cur, returned, closed: cur.paid + returned });
  }
  return map;
}

/**
 * Faturalara bağlı onaylı iadelerin toplamı. Geri gönderilen malın bedeli
 * ödenmez: fatura bu kadar kapanmış sayılır, yoksa vadesi geçmiş görünürdü.
 */
export async function returnedAmounts(tx: Tx, invoiceIds: string[]): Promise<Map<string, number>> {
  if (!invoiceIds.length) return new Map();
  const rows = await tx.ledgerInvoice.groupBy({ by: ['returnOfId'], where: { returnOfId: { in: invoiceIds }, status: 'APPROVED', deletedAt: null }, _sum: { grandTotal: true } });
  return new Map(rows.map((r) => [r.returnOfId as string, r._sum.grandTotal ?? 0]));
}

export interface PartyBalance {
  /** Tedarikçiye borcumuz (kuruş; eksi ise fazla ödedik). */
  payable: number;
  /** Müşteriden alacağımız (kuruş; eksi ise fazla tahsil ettik). */
  receivable: number;
  overduePayable: number;
  overdueReceivable: number;
  overdueCount: number;
  lastDocumentDate: string | null;
}

const emptyBalance = (): PartyBalance => ({ payable: 0, receivable: 0, overduePayable: 0, overdueReceivable: 0, overdueCount: 0, lastDocumentDate: null });

/**
 * Cari bakiyeleri: yalnızca onaylı belgelerden, verilen şubelerle sınırlı
 * hesaplanır; hiçbir yerde saklanmaz. Vadesi geçen tutar, vadesi bugünden
 * önce olan onaylı faturaların açık kalan kısmıdır.
 */
export async function partyBalances(tx: Tx, partyIds: string[], branchIds: string[], today: string): Promise<Map<string, PartyBalance>> {
  const map = new Map<string, PartyBalance>(partyIds.map((id) => [id, emptyBalance()]));
  if (!partyIds.length || !branchIds.length) return map;
  const base = { partyId: { in: partyIds }, branchId: { in: branchIds }, deletedAt: null, status: 'APPROVED' as const };
  const [sums, overdue] = await Promise.all([
    tx.ledgerInvoice.groupBy({ by: ['partyId', 'kind', 'isReturn'], where: base, _sum: { grandTotal: true, settlementDiscount: true }, _max: { documentDate: true } }),
    tx.ledgerInvoice.findMany({
      where: { ...base, kind: { in: ['PURCHASE', 'SALES'] }, isReturn: false, dueDate: { lt: dbDate(today) } },
      select: { id: true, partyId: true, kind: true, grandTotal: true },
      take: 20_000,
    }),
  ]);
  for (const s of sums) {
    const b = map.get(s.partyId!);
    if (!b) continue;
    const kind = s.kind as InvoiceKind;
    const effect = balanceEffect({ kind, isReturn: s.isReturn, grandTotal: s._sum.grandTotal ?? 0, settlementDiscount: s._sum.settlementDiscount ?? 0 });
    if (sideOf(kind) === 'PAYABLE') b.payable += effect;
    else if (sideOf(kind) === 'RECEIVABLE') b.receivable += effect;
    const last = s._max.documentDate ? dayOf(s._max.documentDate) : null;
    if (last && (!b.lastDocumentDate || last > b.lastDocumentDate)) b.lastDocumentDate = last;
  }
  const paid = await paidAmounts(tx, overdue.map((o) => o.id));
  for (const o of overdue) {
    const open = o.grandTotal - (paid.get(o.id)?.closed ?? 0);
    const b = map.get(o.partyId!);
    if (!b || open <= 0) continue;
    if (o.kind === 'PURCHASE') b.overduePayable += open;
    else b.overdueReceivable += open;
    b.overdueCount += 1;
  }
  return map;
}

// ---------------------------------------------------------------------------
// 47. aşama kayıtlarının tedarikçi ve etiket bağı
// ---------------------------------------------------------------------------

/**
 * Gider ve sabit maliyetteki tedarikçi alanlarını çözer. Kart verilirse ad
 * karttan alınır. Yalnızca ad yazılırsa aynı adlı (büyük-küçük harf
 * ayırmadan) açık tedarikçi kartına kendiliğinden bağlanır; kart yoksa ad
 * serbest metin olarak kalır. Hiçbiri verilmediyse `undefined` (değişiklik yok).
 */
export async function resolveSupplier(
  tx: Tx,
  businessId: string,
  input: { supplierId?: string | null; supplierName?: string | null },
  currentId?: string | null,
): Promise<{ supplierId: string | null; supplierName: string | null } | undefined> {
  if (input.supplierId) {
    const party = await tx.ledgerParty.findFirst({ where: { id: input.supplierId, businessId } });
    if (!party || !party.isSupplier) throw new BadRequestException('Tedarikçi kartı bu işletmeye ait değil.');
    if (party.archivedAt && party.id !== currentId) throw new BadRequestException(tmsg('{name} arşivde; kullanmak için kartı geri alın.', { name: party.name }));
    return { supplierId: party.id, supplierName: party.name };
  }
  if (input.supplierName === undefined && input.supplierId === undefined) return undefined;
  const name = clean(input.supplierName);
  if (input.supplierId === null && input.supplierName === undefined) return { supplierId: null, supplierName: null };
  if (!name) return { supplierId: null, supplierName: null };
  const match = await supplierByName(tx, businessId, name);
  return match ? { supplierId: match.id, supplierName: match.name } : { supplierId: null, supplierName: name };
}

/** Bir kaydın etiketlerini başka bir kayda kopyalar (ör. sabit maliyet ödemesinden doğan gider). */
export async function copyTags(tx: Tx, accountId: string, from: { type: LedgerTagOwner; id: string }, to: { type: LedgerTagOwner; id: string }) {
  const links = await tx.ledgerTagLink.findMany({ where: { ownerType: from.type, ownerId: from.id }, select: { tagId: true } });
  if (links.length) await tx.ledgerTagLink.createMany({ data: links.map((l) => ({ accountId, tagId: l.tagId, ownerType: to.type, ownerId: to.id })), skipDuplicates: true });
}

/** Gider tarafındaki kayıtlara (gider, sabit maliyet) gelir yönlü etiket takılamaz. */
export const expenseTagFits = (direction: TagDirection) => direction !== 'INCOME';

/**
 * Karttaki vergi numarası değişiyorsa denetlenir. Denetimden önce kaydedilmiş hatalı değer aynen
 * geri gönderilirse kartın öteki alanları kilitlenmez.
 */
export function assertTaxId(value: string | null, current: string | null = null) {
  const error = value === current ? null : taxIdError(value);
  if (error) throw new BadRequestException({ statusCode: 400, code: 'TAX_ID_INVALID', message: error });
}
