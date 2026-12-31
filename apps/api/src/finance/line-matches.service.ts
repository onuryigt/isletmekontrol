import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRows } from '../stock/stock-locks';
import { moduleDisabled } from '../modules/errors';
import { actorName, requireAny } from './finance-common';
import { normalizeTaxId } from './ledger';
import { assertTaxId, clean, coversAnyBranch } from './ledger-common';
import { applyMultiplier, codeKeyOf, LINE_MATCH_PERMS, LineSupplier, MatchBasis, pickMatch, ProductCandidate, suggestProduct, textKeyOf } from './line-matches';
import { AcceptSuggestionsDto, ArchiveUnusedDto, LineMatchPatchDto, LineMatchQueryDto, ResolveDto, ResolveLineDto, SaveLineMatchDto, UnmatchedQueryDto } from './line-matches.dto';
import { tmsg } from '../i18n/msg';
import { escapeLike, foldTr, trContains } from '../db/tr-search';
import { replyText } from '../i18n/label-text';

/** u-muhasebe B4: bu kadar gündür hiç kullanılmamış eşleşme arşive önerilir. */
export const UNUSED_MATCH_DAYS = 90;
const unusedBefore = (now: Date) => new Date(now.getTime() - UNUSED_MATCH_DAYS * 86_400_000);

const MAX_LIST = 500;

const matchExists = () => new ConflictException({ statusCode: 409, code: 'LINE_MATCH_EXISTS', message: 'Bu tedarikçi ve satır adı için bir eşleşme zaten var.' });

type MatchRow = Prisma.InvoiceLineMatchGetPayload<object>;

export interface ResolvedLine {
  match: {
    id: string;
    basis: MatchBasis;
    productId: string;
    productName: string;
    productCode: string;
    unitId: string;
    unitName: string;
    multiplier: number;
  } | null;
  /** Eşleşme yoksa tek aday önerisi. */
  suggestion: { productId: string; productName: string; productCode: string; unitId: string; unitName: string } | null;
}

/** Stok modülü kapalıysa eşleşme kullanılamaz (stok kartı yoktur). */
export function requireStock(access: Access) {
  if (!access.moduleEnabled('STOCK')) throw moduleDisabled('STOCK');
}

/** İşletmenin etkin eşleşmeleri, ürün ve birim adlarıyla. */
export async function activeRules(tx: Tx, businessId: string) {
  return tx.invoiceLineMatch.findMany({ where: { businessId, archivedAt: null } });
}

async function productInfo(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, { id: string; name: string; code: string; unitId: string; archivedAt: Date | null }>();
  const rows = await tx.stockProduct.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, code: true, unitId: true, archivedAt: true } });
  return new Map(rows.map((r) => [r.id, r]));
}

async function unitNames(tx: Tx, ids: string[]) {
  if (!ids.length) return new Map<string, string>();
  const rows = await tx.stockUnit.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } });
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Tedarikçinin öteki yarısını tamamlar: numarası sonradan yazılan cari, numarasız dönemde öğrettiklerini de kullanır. */
export async function supplierRef(tx: Tx, businessId: string, supplier: string | null | LineSupplier): Promise<LineSupplier> {
  const { taxId, partyId } = supplier && typeof supplier === 'object' ? supplier : { taxId: supplier, partyId: null };
  if (!!taxId === !!partyId) return { taxId, partyId };
  const card = await tx.ledgerParty.findFirst({ where: { businessId, ...(partyId ? { id: partyId } : { taxId }) }, select: { id: true, taxId: true } });
  return { taxId: taxId ?? card?.taxId ?? null, partyId: partyId ?? card?.id ?? null };
}

/**
 * Satırları eşleşmelere göre çözer (yazmaz). Eşleşme yoksa tek aday
 * önerisi döner. Arşivlenmiş stok kartına giden eşleşme yok sayılır.
 */
export async function resolveLines(tx: Tx, businessId: string, supplier: string | null | LineSupplier, lines: ResolveLineDto[]): Promise<ResolvedLine[]> {
  const rules = await activeRules(tx, businessId);
  const from = await supplierRef(tx, businessId, supplier);
  const picked = lines.map((l) => pickMatch(rules, from, l));
  const needSuggest = picked.some((p) => !p);
  let candidates: (ProductCandidate & { unitId: string })[] = [];
  if (needSuggest) {
    const products = await tx.stockProduct.findMany({
      where: { businessId, archivedAt: null },
      select: { id: true, name: true, code: true, unitId: true, barcodes: { select: { barcode: true } } },
      take: 5000,
    });
    candidates = products.map((p) => ({ id: p.id, name: p.name, code: p.code, unitId: p.unitId, barcodes: p.barcodes.map((b) => b.barcode) }));
  }
  const products = await productInfo(tx, picked.filter((p) => p).map((p) => p!.rule.productId));
  const units = await unitNames(tx, [...picked.filter((p) => p).map((p) => p!.rule.unitId), ...candidates.map((c) => c.unitId)]);
  return lines.map((l, i) => {
    const p = picked[i];
    const product = p ? products.get(p.rule.productId) : undefined;
    if (p && product && !product.archivedAt) {
      return {
        match: {
          id: p.rule.id,
          basis: p.basis,
          productId: product.id,
          productName: product.name,
          productCode: product.code,
          unitId: p.rule.unitId,
          unitName: units.get(p.rule.unitId) ?? '',
          multiplier: Number(p.rule.multiplier),
        },
        suggestion: null,
      };
    }
    const s = suggestProduct(l, candidates) as (ProductCandidate & { unitId: string }) | null;
    return { match: null, suggestion: s ? { productId: s.id, productName: s.name, productCode: s.code, unitId: s.unitId, unitName: units.get(s.unitId) ?? '' } : null };
  });
}

/** Eşleşmeyi satıra uygular: stok bağlantısı ve çarpan (miktar ve birim fiyat). */
export function applyResolved<T extends { quantity: number; unitPrice: number; unit: string }>(line: T, r: ResolvedLine): T & { stockProductId?: string; stockUnitId?: string } {
  if (!r.match) return line;
  const { quantity, unitPrice } = applyMultiplier(line.quantity, line.unitPrice, r.match.multiplier);
  return {
    ...line,
    quantity,
    unitPrice,
    unit: r.match.multiplier !== 1 && r.match.unitName ? r.match.unitName.slice(0, 20) : line.unit,
    stockProductId: r.match.productId,
    stockUnitId: r.match.unitId,
  };
}

/**
 * Onaylanan alış faturasından öğrenir: tedarikçinin VKN'si (yoksa cari kartı) ve
 * satır adı -> stok kartı. Elle girilmiş eşleşmeye dokunmaz; öğrenilmiş eşleşme başka
 * karta bağlandıysa güncellenir.
 */
export async function learnLineMatches(tx: Tx, access: Access, invoiceId: string, actor: string): Promise<number> {
  const inv = await tx.ledgerInvoice.findUnique({
    where: { id: invoiceId },
    select: { kind: true, partyType: true, businessId: true, partyId: true, party: { select: { taxId: true } } },
  });
  if (!inv || inv.kind !== 'PURCHASE' || inv.partyType !== 'SUPPLIER' || !inv.partyId) return 0;
  const taxId = inv.party?.taxId ?? null;
  const supplier = { taxId, partyId: inv.partyId };
  const lines = await tx.ledgerInvoiceLine.findMany({ where: { invoiceId, stockProductId: { not: null } }, select: { productName: true, stockProductId: true, stockUnitId: true } });
  if (!lines.length) return 0;
  const products = await productInfo(tx, [...new Set(lines.map((l) => l.stockProductId as string))]);
  const rules = await activeRules(tx, inv.businessId);
  const existing = rules.filter((m) => m.textKey && ((taxId && m.supplierTaxId === taxId) || m.supplierPartyId === inv.partyId));
  const byKey = new Map(existing.map((m) => [m.textKey as string, m]));
  // Çarpanlı (koli -> adet gibi) bir eşleşmesi olan karta metinden çarpansız
  // kural öğrenilmez: miktar yanlış birime düşerdi.
  const scaled = new Set(rules.filter((m) => Number(m.multiplier) !== 1).map((m) => m.productId));
  let learned = 0;
  const seen = new Set<string>();
  for (const l of lines) {
    const key = textKeyOf(l.productName);
    const product = products.get(l.stockProductId as string);
    if (!key || !product || seen.has(key)) continue;
    seen.add(key);
    const unitId = l.stockUnitId ?? product.unitId;
    const cur = byKey.get(key);
    if (!cur) {
      // Genel (tedarikçisiz) bir kural bu satırı zaten aynı karta götürüyorsa yenisi gerekmez.
      const generic = pickMatch(rules, supplier, { name: l.productName });
      if (generic && generic.basis === 'TEXT' && generic.rule.productId === product.id) {
        await tx.invoiceLineMatch.update({ where: { id: generic.rule.id }, data: { useCount: { increment: 1 }, lastUsedAt: new Date() } });
        continue;
      }
      if (scaled.has(product.id)) continue;
      // Aynı kuralı aynı anda başka bir onay öğrenmiş olabilir: onay düşmez, kural bir kez yazılır.
      const { count } = await tx.invoiceLineMatch.createMany({
        skipDuplicates: true,
        data: {
          accountId: access.accountId,
          businessId: inv.businessId,
          supplierTaxId: taxId,
          supplierPartyId: taxId ? null : inv.partyId,
          lineText: l.productName.slice(0, 160),
          textKey: key,
          productId: product.id,
          unitId,
          source: 'LEARNED',
          useCount: 1,
          lastUsedAt: new Date(),
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      learned += count;
    } else if (cur.productId === product.id) {
      await tx.invoiceLineMatch.update({ where: { id: cur.id }, data: { useCount: { increment: 1 }, lastUsedAt: new Date() } });
    } else if (cur.source === 'LEARNED') {
      await tx.invoiceLineMatch.update({ where: { id: cur.id }, data: { productId: product.id, unitId, multiplier: 1, useCount: 1, lastUsedAt: new Date() } });
      learned += 1;
    }
  }
  return learned;
}

export interface LineMatchState {
  businessId: string;
  supplierTaxId: string | null;
  supplierPartyId: string | null;
  /** Boş: bütün tedarikçiler. */
  supplierName: string | null;
  lineText: string | null;
  barcode: string | null;
  supplierCode: string | null;
  productId: string;
  unitId: string;
  multiplier: number;
}

/** Tedarikçinin adı değişse de kural aynıdır. */
export const sameMatch = (a: LineMatchState, b: LineMatchState) =>
  (['supplierTaxId', 'supplierPartyId', 'lineText', 'barcode', 'supplierCode', 'productId', 'unitId', 'multiplier'] as const).every((k) => a[k] === b[k]);

@Injectable()
export class LineMatchesService {
  constructor(private readonly db: PrismaService) {}

  /** Yetki alanındaki kural; `lock`: işlem bitene kadar başkası değiştiremez. */
  private async locked(tx: Tx, access: Access, id: string, lock = true) {
    if (lock) await lockRows(tx, 'invoice_line_matches', [id]);
    const cur = await tx.invoiceLineMatch.findUnique({ where: { id } });
    if (!cur) throw new NotFoundException('Eşleşme bulunamadı.');
    await this.assertBusiness(tx, access, cur.businessId);
    return cur;
  }

  private async stateOf(tx: Tx, cur: MatchRow): Promise<LineMatchState> {
    if (cur.archivedAt) throw new BadRequestException('Eşleşme arşivde.');
    const [v] = await this.view(tx, [cur]);
    return { businessId: v.businessId, supplierTaxId: v.supplierTaxId, supplierPartyId: v.supplierPartyId, supplierName: v.supplierName ?? v.supplierTaxId, lineText: v.lineText, barcode: v.barcode, supplierCode: v.supplierCode, productId: v.productId, unitId: v.unitId, multiplier: v.multiplier };
  }

  private async assertBusiness(tx: Tx, access: Access, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { id: true } });
    if (!b) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, LINE_MATCH_PERMS))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }

  private async view(tx: Tx, rows: MatchRow[]) {
    const products = await productInfo(tx, [...new Set(rows.map((r) => r.productId))]);
    const units = await unitNames(tx, [...new Set(rows.map((r) => r.unitId))]);
    const parties = rows.some((r) => r.supplierTaxId)
      ? await tx.ledgerParty.findMany({ where: { businessId: { in: [...new Set(rows.map((r) => r.businessId))] }, taxId: { in: rows.map((r) => r.supplierTaxId).filter((t): t is string => !!t) } }, select: { taxId: true, name: true } })
      : [];
    const partyOf = new Map(parties.map((p) => [p.taxId as string, p.name]));
    const cardIds = [...new Set(rows.map((r) => r.supplierPartyId).filter((v): v is string => !!v))];
    const cards = new Map(cardIds.length ? (await tx.ledgerParty.findMany({ where: { id: { in: cardIds } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]) : []);
    return rows.map((r) => {
      const p = products.get(r.productId);
      return {
        id: r.id,
        businessId: r.businessId,
        supplierTaxId: r.supplierTaxId,
        /** Dolu ise kural yalnız bu cariye uygulanır. İkisi de boşsa bütün tedarikçiler. */
        supplierPartyId: r.supplierPartyId,
        supplierName: r.supplierTaxId ? (partyOf.get(r.supplierTaxId) ?? null) : r.supplierPartyId ? (cards.get(r.supplierPartyId) ?? null) : null,
        lineText: r.lineText,
        barcode: r.barcode,
        supplierCode: r.supplierCode,
        productId: r.productId,
        productName: p?.name ?? '',
        productCode: p?.code ?? '',
        productArchived: !!p?.archivedAt,
        unitId: r.unitId,
        unitName: units.get(r.unitId) ?? '',
        multiplier: Number(r.multiplier),
        source: r.source,
        useCount: r.useCount,
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        archivedAt: r.archivedAt?.toISOString() ?? null,
        createdByName: r.createdByName,
        updatedAt: r.updatedAt.toISOString(),
      };
    });
  }

  list(access: Access, q: LineMatchQueryDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, q.businessId);
      const term = clean(q.q);
      const unusedWhere = { businessId: q.businessId, archivedAt: null, useCount: 0, createdAt: { lt: unusedBefore(new Date()) } } satisfies Prisma.InvoiceLineMatchWhereInput;
      const where: Prisma.InvoiceLineMatchWhereInput = {
        businessId: q.businessId,
        archivedAt: q.archived ? { not: null } : null,
        ...(q.unused && !q.archived ? { useCount: 0, createdAt: unusedWhere.createdAt } : {}),
        ...(q.supplierTaxId ? { supplierTaxId: normalizeTaxId(q.supplierTaxId) } : {}),
        ...(term
          ? {
              OR: [
                trContains('lineText', term),
                trContains('textKey', textKeyOf(term) ?? term),
                { barcode: { contains: escapeLike(term.toUpperCase()) } },
                { supplierCode: { contains: escapeLike(term.toUpperCase()) } },
                { supplierTaxId: { contains: escapeLike(term) } },
              ],
            }
          : {}),
      };
      const [total, rows, unused] = await Promise.all([
        tx.invoiceLineMatch.count({ where }),
        tx.invoiceLineMatch.findMany({ where, orderBy: [{ updatedAt: 'desc' }], take: q.limit ?? 100, skip: q.offset ?? 0 }),
        tx.invoiceLineMatch.count({ where: unusedWhere }),
      ]);
      return { total, unused, unusedDays: UNUSED_MATCH_DAYS, items: (await this.view(tx, rows)).map((r) => ({ ...r, unused: !r.archivedAt && r.useCount === 0 && rows.find((x) => x.id === r.id)!.createdAt < unusedWhere.createdAt.lt })) };
    });
  }

  /**
   * Eşlenmemiş satırlar: alış faturalarında stok kartına bağlanmamış ve
   * gelen (aktarılmamış) e-Faturalardaki, eşleşmesi olmayan satır adları.
   * Her biri için tek aday önerisi de döner.
   */
  unmatched(access: Access, q: UnmatchedQueryDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, q.businessId);
      const fromInvoices = await tx.$queryRaw<{ name: string; tax_id: string | null; party_id: string | null; supplier: string | null; n: bigint; last: Date }[]>`
        SELECT l.product_name AS name, p.tax_id, CASE WHEN p.tax_id IS NULL THEN p.id END AS party_id, p.name AS supplier, count(*)::bigint AS n, max(i.document_date) AS last
          FROM ledger_invoice_lines l
          JOIN ledger_invoices i ON i.id = l.invoice_id
          LEFT JOIN ledger_parties p ON p.id = i.party_id
         WHERE i.business_id = ${q.businessId}::uuid AND i.kind = 'PURCHASE' AND i.status <> 'CANCELLED' AND l.stock_product_id IS NULL
         GROUP BY l.product_name, p.tax_id, p.id, p.name
         ORDER BY max(i.document_date) DESC
         LIMIT 2000`;
      const fromIncoming = await tx.$queryRaw<{ name: string; tax_id: string; supplier: string; barcode: string | null; code: string | null; n: bigint; last: Date }[]>`
        SELECT l.name, e.sender_tax_id AS tax_id, e.sender_name AS supplier, max(l.barcode) AS barcode, max(l.seller_code) AS code, count(*)::bigint AS n, max(e.issue_date) AS last
          FROM incoming_einvoice_lines l
          JOIN incoming_einvoices e ON e.id = l.incoming_id
         WHERE e.business_id = ${q.businessId}::uuid AND e.status = 'NEW'
         GROUP BY l.name, e.sender_tax_id, e.sender_name
         ORDER BY max(e.issue_date) DESC
         LIMIT 2000`;
      const merged = new Map<string, { name: string; supplierTaxId: string | null; supplierPartyId: string | null; supplierName: string | null; barcode: string | null; code: string | null; count: number; lastDate: string }>();
      for (const r of [...fromIncoming.map((x) => ({ ...x, party_id: null })), ...fromInvoices.map((x) => ({ ...x, barcode: null, code: null }))]) {
        const key = `${r.tax_id ?? r.party_id ?? ''}|${textKeyOf(r.name)}`;
        const cur = merged.get(key);
        const last = r.last.toISOString().slice(0, 10);
        if (cur) {
          cur.count += Number(r.n);
          if (last > cur.lastDate) cur.lastDate = last;
          cur.barcode ??= r.barcode;
          cur.code ??= r.code;
        } else merged.set(key, { name: r.name, supplierTaxId: r.tax_id, supplierPartyId: r.party_id, supplierName: r.supplier, barcode: r.barcode, code: r.code, count: Number(r.n), lastDate: last });
      }
      const term = foldTr(textKeyOf(q.q) ?? '');
      const supplier = foldTr(q.q ?? '');
      const items = [...merged.values()].filter((m) => !term || foldTr(textKeyOf(m.name) ?? '').includes(term) || foldTr(m.supplierName ?? '').includes(supplier) || (m.supplierTaxId ?? '').includes(term));
      // Eşleşmesi olanlar listeden çıkar (tedarikçiye göre ayrı ayrı çözülür).
      const out: (typeof items[number] & { suggestion: ResolvedLine['suggestion'] })[] = [];
      const byTax = new Map<string, typeof items>();
      for (const m of items) {
        const k = m.supplierTaxId ?? m.supplierPartyId ?? '';
        byTax.set(k, [...(byTax.get(k) ?? []), m]);
      }
      for (const group of byTax.values()) {
        const res = await resolveLines(tx, q.businessId, { taxId: group[0].supplierTaxId, partyId: group[0].supplierPartyId }, group.map((g) => ({ name: g.name, barcode: g.barcode, code: g.code })));
        group.forEach((g, i) => {
          if (!res[i].match) out.push({ ...g, suggestion: res[i].suggestion });
        });
      }
      out.sort((a, b) => (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : a.name.localeCompare(b.name, 'tr')));
      return { total: out.length, items: out.slice(0, q.limit ?? 200) };
    });
  }

  /** İstekte verilen cari: bu işletmenin tedarikçisi olmalı. Vergi numarası varsa kural numarayla tutulur. */
  private async supplierOf(tx: Tx, businessId: string, taxId: string | null, partyId: string | null | undefined): Promise<{ taxId: string | null; partyId: string | null }> {
    if (taxId || !partyId) return { taxId, partyId: null };
    const party = await tx.ledgerParty.findUnique({ where: { id: partyId }, select: { businessId: true, isSupplier: true, taxId: true } });
    if (!party || party.businessId !== businessId) throw new BadRequestException('Cari kart bu işletmeye ait değil.');
    if (!party.isSupplier) throw new BadRequestException('Seçilen kart tedarikçi değil.');
    return party.taxId ? { taxId: party.taxId, partyId: null } : { taxId: null, partyId };
  }

  private async validate(tx: Tx, businessId: string, dto: SaveLineMatchDto, currentTaxId: string | null = null) {
    const product = await tx.stockProduct.findUnique({ where: { id: dto.productId }, select: { id: true, name: true, businessId: true, archivedAt: true, unit: { select: { family: true } } } });
    if (!product || product.businessId !== businessId) throw new BadRequestException('Stok kartı bu işletmeye ait değil.');
    if (product.archivedAt) throw new BadRequestException('Arşivlenmiş stok kartına eşlenemez.');
    const unit = await tx.stockUnit.findUnique({ where: { id: dto.unitId }, select: { id: true, name: true, family: true, archivedAt: true } });
    if (!unit) throw new BadRequestException('Birim bulunamadı.');
    if (unit.family !== product.unit.family) throw new BadRequestException(tmsg('{unit} birimi {card} kartının birimine çevrilemez.', { unit: unit.name, card: product.name }));
    const taxId = normalizeTaxId(dto.supplierTaxId ?? null);
    assertTaxId(taxId, currentTaxId);
    const lineText = clean(dto.lineText ?? null)?.slice(0, 160) ?? null;
    const barcode = codeKeyOf(dto.barcode);
    const supplierCode = codeKeyOf(dto.supplierCode);
    if (!lineText && !barcode && !supplierCode) throw new BadRequestException('Fatura satırı, barkod ya da stok kodundan en az biri girilmeli.');
    return { ...(await this.supplierOf(tx, businessId, taxId, dto.supplierPartyId)), lineText, textKey: textKeyOf(lineText), barcode, supplierCode, product, unit };
  }

  private duplicate(e: unknown) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
      return matchExists();
    }
    return e;
  }

  /** Yazmadan sınar: bu eşleşme bugün kurulabilir mi (öneri olarak bekletilmeden önce). */
  check(access: Access, dto: SaveLineMatchDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      const v = await this.validate(tx, dto.businessId, dto);
      if (v.textKey && (await tx.invoiceLineMatch.count({ where: { businessId: dto.businessId, supplierTaxId: v.taxId, supplierPartyId: v.partyId, textKey: v.textKey, archivedAt: null } }))) throw matchExists();
      return { productName: v.product.name };
    });
  }

  /** Kuralın bugünkü hâli: öneri kişiye bununla gösterilir, onayda bununla karşılaştırılır. */
  snapshot(access: Access, id: string): Promise<LineMatchState> {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      const cur = await this.locked(tx, access, id, false);
      return this.stateOf(tx, cur);
    });
  }

  /** Yazmadan sınar: kural bu alanlarla değiştirilebilir mi. Değişmiş hâlini döner. */
  async checkUpdate(access: Access, id: string, patch: LineMatchPatchDto) {
    const before = await this.snapshot(access, id);
    return this.db.run(access, async (tx) => {
      const dto = { ...before, ...patch };
      const v = await this.validate(tx, before.businessId, dto, before.supplierTaxId);
      const after: LineMatchState = { ...before, lineText: v.lineText, barcode: v.barcode, supplierCode: v.supplierCode, productId: v.product.id, unitId: v.unit.id, multiplier: dto.multiplier };
      if (sameMatch(before, after)) throw new BadRequestException('Önerilen değerler eşleşmede zaten var.');
      if (v.textKey && (await tx.invoiceLineMatch.count({ where: { id: { not: id }, businessId: before.businessId, supplierTaxId: v.taxId, supplierPartyId: v.partyId, textKey: v.textKey, archivedAt: null } }))) throw matchExists();
      return { before, after };
    });
  }

  create(access: Access, dto: SaveLineMatchDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      const v = await this.validate(tx, dto.businessId, dto);
      const actor = await actorName(tx, access);
      let row: MatchRow;
      try {
        row = await tx.invoiceLineMatch.create({
          data: {
            accountId: access.accountId,
            businessId: dto.businessId,
            supplierTaxId: v.taxId,
            supplierPartyId: v.partyId,
            lineText: v.lineText,
            textKey: v.textKey,
            barcode: v.barcode,
            supplierCode: v.supplierCode,
            productId: v.product.id,
            unitId: v.unit.id,
            multiplier: dto.multiplier ?? 1,
            source: 'MANUAL',
            createdById: access.membershipId,
            createdByName: actor,
          },
        });
      } catch (e) {
        throw this.duplicate(e);
      }
      await audit(tx, access, { action: 'line_match.saved', entityType: 'LINE_MATCH', entityId: row.id, meta: { lineText: v.lineText, supplierTaxId: v.taxId, barcode: v.barcode, supplierCode: v.supplierCode, product: v.product.name, unit: v.unit.name, multiplier: dto.multiplier ?? 1 } });
      return (await this.view(tx, [row]))[0];
    });
  }

  /** `guard`: kilit altındaki şu anki hâli görür (arşivdeyse `null`); hata verirse hiçbir şey yazılmaz. */
  update(access: Access, id: string, dto: SaveLineMatchDto, guard?: (now: LineMatchState | null) => void) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      const cur = await this.locked(tx, access, id);
      if (guard) guard(cur.archivedAt ? null : await this.stateOf(tx, cur));
      if (dto.businessId !== cur.businessId) throw new BadRequestException('Eşleşmenin işletmesi değiştirilemez.');
      // Cariye özel kuralı düzenleyen eski ekran cariyi göndermez: kural genele dönüşüp başka tedarikçiye uygulanmasın.
      const v = await this.validate(tx, cur.businessId, { ...dto, supplierPartyId: dto.supplierPartyId === undefined ? cur.supplierPartyId : dto.supplierPartyId }, cur.supplierTaxId);
      let row: MatchRow;
      try {
        row = await tx.invoiceLineMatch.update({
          where: { id },
          data: { supplierTaxId: v.taxId, supplierPartyId: v.partyId, lineText: v.lineText, textKey: v.textKey, barcode: v.barcode, supplierCode: v.supplierCode, productId: v.product.id, unitId: v.unit.id, multiplier: dto.multiplier ?? 1, source: 'MANUAL' },
        });
      } catch (e) {
        throw this.duplicate(e);
      }
      await audit(tx, access, { action: 'line_match.saved', entityType: 'LINE_MATCH', entityId: id, meta: { lineText: v.lineText, supplierTaxId: v.taxId, product: v.product.name, unit: v.unit.name, multiplier: dto.multiplier ?? 1, updated: true } });
      return (await this.view(tx, [row]))[0];
    });
  }

  /**
   * u-muhasebe B4: seçilen eşlenmemiş satırlar için sunucunun bulduğu öneriyi
   * eşleşme olarak kaydeder. İstemcinin gönderdiği kart kullanılmaz: öneri
   * yeniden hesaplanır; önerisi olmayan, artık eşleşmiş ya da çakışan satır atlanır.
   */
  acceptSuggestions(access: Access, dto: AcceptSuggestionsDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      const actor = await actorName(tx, access);
      const byTax = new Map<string, { supplier: { taxId: string | null; partyId: string | null }; items: AcceptSuggestionsDto['items'] }>();
      for (const it of dto.items) {
        const s = await this.supplierOf(tx, dto.businessId, normalizeTaxId(it.supplierTaxId ?? null), it.supplierPartyId);
        const k = s.taxId ?? s.partyId ?? '';
        byTax.set(k, { supplier: s, items: [...(byTax.get(k)?.items ?? []), it] });
      }
      const created: { name: string; productName: string }[] = [];
      const skipped: { name: string; reason: string }[] = [];
      for (const { supplier, items: group } of byTax.values()) {
        const res = await resolveLines(tx, dto.businessId, supplier, group.map((g) => ({ name: g.name, barcode: g.barcode ?? null, code: g.code ?? null })));
        for (let i = 0; i < group.length; i += 1) {
          const g = group[i];
          const r = res[i];
          if (r.match) { skipped.push({ name: g.name, reason: replyText('Zaten eşleşmiş.') }); continue; }
          if (!r.suggestion) { skipped.push({ name: g.name, reason: replyText('Öneri yok.') }); continue; }
          const lineText = clean(g.name)?.slice(0, 160) ?? null;
          {
            const exists = await tx.invoiceLineMatch.findFirst({ where: { businessId: dto.businessId, supplierTaxId: supplier.taxId, supplierPartyId: supplier.partyId, textKey: textKeyOf(lineText) }, select: { id: true } });
            if (exists) { skipped.push({ name: g.name, reason: replyText('Bu ad için eşleşme var (arşivde olabilir).') }); continue; }
            await tx.invoiceLineMatch.create({
              data: {
                accountId: access.accountId,
                businessId: dto.businessId,
                supplierTaxId: supplier.taxId,
                supplierPartyId: supplier.partyId,
                lineText,
                textKey: textKeyOf(lineText),
                barcode: codeKeyOf(g.barcode),
                supplierCode: codeKeyOf(g.code),
                productId: r.suggestion.productId,
                unitId: r.suggestion.unitId,
                multiplier: 1,
                source: 'MANUAL',
                createdById: access.membershipId,
                createdByName: actor,
              },
            });
            created.push({ name: g.name, productName: r.suggestion.productName });
          }
        }
      }
      if (created.length) await audit(tx, access, { action: 'line_match.bulk_accepted', entityType: 'BUSINESS', entityId: dto.businessId, meta: { count: created.length, items: created.slice(0, 50) } });
      return { created: created.length, skipped, items: created };
    });
  }

  /** u-muhasebe B4: hiç kullanılmamış eşleşmeleri toplu arşive alır (kullanılmış olan atlanır). */
  archiveUnused(access: Access, dto: ArchiveUnusedDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      const r = await tx.invoiceLineMatch.updateMany({
        where: { id: { in: dto.ids }, businessId: dto.businessId, archivedAt: null, useCount: 0, createdAt: { lt: unusedBefore(new Date()) } },
        data: { archivedAt: new Date() },
      });
      if (r.count) await audit(tx, access, { action: 'line_match.archived', entityType: 'BUSINESS', entityId: dto.businessId, meta: { unused: true, count: r.count } });
      return { archived: r.count, skipped: dto.ids.length - r.count };
    });
  }

  setArchived(access: Access, id: string, archived: boolean, guard?: (now: LineMatchState | null) => void) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      const cur = await this.locked(tx, access, id);
      if (guard) guard(cur.archivedAt ? null : await this.stateOf(tx, cur));
      let row: MatchRow;
      try {
        row = await tx.invoiceLineMatch.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      } catch (e) {
        throw this.duplicate(e);
      }
      await audit(tx, access, { action: 'line_match.archived', entityType: 'LINE_MATCH', entityId: id, meta: { lineText: cur.lineText, archived } });
      return (await this.view(tx, [row]))[0];
    });
  }

  resolve(access: Access, dto: ResolveDto) {
    requireAny(access, LINE_MATCH_PERMS);
    requireStock(access);
    return this.db.run(access, async (tx) => {
      await this.assertBusiness(tx, access, dto.businessId);
      let taxId = normalizeTaxId(dto.supplierTaxId ?? null);
      let partyId: string | null = null;
      if (dto.partyId) {
        const party = await tx.ledgerParty.findUnique({ where: { id: dto.partyId }, select: { businessId: true, taxId: true } });
        if (party && party.businessId === dto.businessId) {
          partyId = dto.partyId;
          taxId ??= party.taxId;
        }
      }
      return { supplierTaxId: taxId, lines: await resolveLines(tx, dto.businessId, { taxId, partyId }, dto.lines) };
    });
  }
}
