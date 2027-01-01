import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { actorName, dbDate, requireAny } from './finance-common';
import {
  balanceEffect,
  buildStatement,
  INVOICE_KIND_LABEL,
  INVOICE_STATUS_LABEL,
  InvoiceKind,
  InvoiceStatus,
  LedgerSide,
  normalizeTaxId,
  sideOf,
} from './ledger';
import { IBAN_INVALID, normalizeIban, validIban } from '../treasury/treasury';
import {
  assertTaxId,
  clean,
  coversAnyBranch,
  dateWhere,
  dayOf,
  LEDGER_READERS,
  LedgerFile,
  ledgerScope,
  nameKey,
  openRange,
  PARTY_WRITERS,
  PartyBalance,
  partyBalances,
  returnedAmounts,
  setTags,
  tableFile,
  tagFilter,
  tagsOf,
  TagView,
  tl,
  seesAllBranches,
} from './ledger-common';
import { latePayer, type SaleInvoice } from './late-payers';
import { CreatePartyDto, LedgerBusinessQueryDto, PartyListQueryDto, PartyProductsQueryDto, StatementQueryDto, UpdatePartyDto } from './ledger.dto';
import { accountDropped, accountProducts, DROPPED_DAYS } from '../pos/account-products';
import { posAccountSummary, posStatementRows } from '../pos/accounts';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

type PartyRow = Prisma.LedgerPartyGetPayload<{ include: { business: { select: { name: true } } } }>;
const PARTY_INCLUDE = { business: { select: { name: true } } } satisfies Prisma.LedgerPartyInclude;

const LIST_LIMIT = 2000;
const STATEMENT_LIMIT = 5000;
/** Ödeme alışkanlığında bakılan en yeni satış faturası sayısı. */
const SALES_LIMIT = 20_000;
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

type PartyInput = Partial<Omit<CreatePartyDto, 'businessId' | 'tagIds'>>;

/** Dosya adı HTTP başlığına girer: Türkçe harfler ASCII karşılığına çevrilir. */
function fileSlug(name: string) {
  const ascii: Record<string, string> = { ğ: 'g', ü: 'u', ş: 's', ı: 'i', ö: 'o', ç: 'c' };
  return nameKey(name)
    .replace(/[ğüşıöç]/g, (c) => ascii[c])
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

/** Cari kartlar: tedarikçiler ve müşteri işletmeler (aynı kart yapısı). */
@Injectable()
export class PartiesService {
  now: () => Date = () => new Date();

  constructor(private readonly db: PrismaService) {}

  private view(p: PartyRow, balance: PartyBalance | undefined, tags: TagView[], canManage: boolean) {
    return {
      id: p.id,
      businessId: p.businessId,
      businessName: p.business.name,
      name: p.name,
      isSupplier: p.isSupplier,
      isCustomer: p.isCustomer,
      contactName: p.contactName,
      phone: p.phone,
      fax: p.fax,
      email: p.email,
      address: p.address,
      city: p.city,
      taxOffice: p.taxOffice,
      taxId: p.taxId,
      iban: p.iban,
      paymentTermDays: p.paymentTermDays,
      noDueReminder: p.noDueReminder,
      note: p.note,
      archived: !!p.archivedAt,
      createdByName: p.createdByName,
      createdAt: p.createdAt,
      tags,
      payable: balance?.payable ?? 0,
      receivable: balance?.receivable ?? 0,
      overduePayable: balance?.overduePayable ?? 0,
      overdueReceivable: balance?.overdueReceivable ?? 0,
      overdueCount: balance?.overdueCount ?? 0,
      lastDocumentDate: balance?.lastDocumentDate ?? null,
      canManage,
      // POS-5: satış ekranında cari.
      posAccount: p.posAccount,
      allowNegative: p.allowNegative,
      creditLimit: p.creditLimit,
    };
  }

  private async rows(tx: Tx, access: Access, q: PartyListQueryDto) {
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
    const term = q.q?.trim();
    const digits = term?.replace(/[\s.\-/]/g, '');
    const tagged = await tagFilter(tx, 'PARTY', q.tagId);
    const where: Prisma.LedgerPartyWhereInput = {
      businessId: { in: scope.businessIds },
      archivedAt: q.archived ? { not: null } : null,
      ...(q.role === 'SUPPLIER' ? { isSupplier: true } : q.role === 'CUSTOMER' ? { isCustomer: true } : {}),
      ...(q.city ? { city: { equals: escapeLike(q.city.trim()), mode: 'insensitive' } } : {}),
      ...tagged.where,
      ...(term
        ? {
            OR: [
              trContains('name', term),
              trContains('contactName', term),
              { phone: { contains: escapeLike(term) } },
              ...(digits ? [{ taxId: { contains: escapeLike(digits) } }] : []),
            ],
          }
        : {}),
    };
    const orderBy: Prisma.LedgerPartyOrderByWithRelationInput[] = [{ name: 'asc' }, { createdAt: 'asc' }];
    const kept = tagged.keep ? (await tx.ledgerParty.findMany({ where, select: { id: true }, orderBy })).map((p) => p.id).filter(tagged.keep).slice(0, LIST_LIMIT + 1) : null;
    const found = await tx.ledgerParty.findMany({ where: kept ? { id: { in: kept } } : where, include: PARTY_INCLUDE, orderBy, take: LIST_LIMIT + 1 });
    const parties = found.slice(0, LIST_LIMIT);
    const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
    const ids = parties.map((p) => p.id);
    const [balances, tags, allBranchCount] = await Promise.all([
      partyBalances(tx, ids, scope.branchIds, today),
      tagsOf(tx, 'PARTY', ids),
      tx.branch.count({ where: { businessId: { in: scope.businessIds } } }),
    ]);
    const side = q.role === 'CUSTOMER' ? 'receivable' : 'payable';
    const overdueKey = q.role === 'CUSTOMER' ? 'overdueReceivable' : 'overduePayable';
    const items = parties
      .map((p) => this.view(p, balances.get(p.id), tags.get(p.id) ?? [], this.canManage(access, p.businessId, scope.branches)))
      .filter((v) => {
        if (!q.balance) return true;
        const amount = q.role ? v[side] : v.payable || v.receivable;
        if (q.balance === 'OPEN') return amount !== 0;
        if (q.balance === 'CLEAR') return q.role ? amount === 0 : v.payable === 0 && v.receivable === 0;
        return q.role ? v[overdueKey] > 0 : v.overduePayable > 0 || v.overdueReceivable > 0;
      });
    return {
      scope,
      items,
      truncated: found.length > LIST_LIMIT,
      /** Kullanıcı işletmenin bütün şubelerini görmüyorsa bakiye yalnızca gördüğü şubelerin belgelerinden hesaplanır. */
      partialScope: scope.branchIds.length < allBranchCount,
    };
  }

  private canManage(access: Access, businessId: string, branches: { id: string; businessId: string }[]) {
    return branches.some((b) => b.businessId === businessId && PARTY_WRITERS.some((p) => access.coversBranch(p, b)));
  }

  /** Cari kart listesi: arama, süzgeçler, bakiye ve vadesi geçen tutar. */
  list(access: Access, q: PartyListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const { scope, items, truncated, partialScope } = await this.rows(tx, access, q);
      const cities = await tx.ledgerParty.findMany({
        where: { businessId: { in: scope.businessIds }, city: { not: null } },
        select: { city: true },
        distinct: ['city'],
        orderBy: { city: 'asc' },
        take: 200,
      });
      return {
        items,
        truncated,
        partialScope,
        cities: cities.map((c) => c.city as string),
        totals: {
          count: items.length,
          payable: items.reduce((a, i) => a + i.payable, 0),
          receivable: items.reduce((a, i) => a + i.receivable, 0),
          overduePayable: items.reduce((a, i) => a + i.overduePayable, 0),
          overdueReceivable: items.reduce((a, i) => a + i.overdueReceivable, 0),
        },
        canCreate: scope.branches.some((b) => PARTY_WRITERS.some((p) => access.coversBranch(p, b))),
      };
    });
  }

  /**
   * Açık faturası kendi ödeme alışkanlığını aşan müşteriler. Yalnız görünen şubelerin
   * onaylı satış faturalarına bakılır. Sözleşme: docs/sozlesme/gec-kalan-musteri.md
   */
  latePayers(access: Access, q: LedgerBusinessQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
      const sales = await tx.ledgerInvoice.findMany({
        where: {
          branchId: { in: scope.branchIds },
          party: { isCustomer: true, archivedAt: null },
          kind: 'SALES',
          isReturn: false,
          status: 'APPROVED',
          deletedAt: null,
        },
        select: {
          id: true,
          partyId: true,
          documentNo: true,
          documentDate: true,
          dueDate: true,
          grandTotal: true,
          allocations: { where: { payment: { deletedAt: null, status: 'APPROVED' } }, select: { amount: true, payment: { select: { documentDate: true } } } },
        },
        orderBy: [{ documentDate: 'desc' }, { id: 'asc' }],
        take: SALES_LIMIT,
      });
      const ids = [...new Set(sales.map((s) => s.partyId!))];
      if (!ids.length) return { items: [], total: 0 };
      const invoiceIds = sales.map((s) => s.id);
      const [returned, balances, disputes, plans, promises, parties] = await Promise.all([
        returnedAmounts(tx, invoiceIds),
        partyBalances(tx, ids, scope.branchIds, today),
        tx.ledgerInvoiceDispute.findMany({ where: { partyId: { in: ids }, status: 'OPEN' }, select: { invoiceId: true } }),
        tx.ledgerPaymentPlan.findMany({ where: { partyId: { in: ids }, status: 'ACTIVE', side: 'RECEIVABLE' }, select: { partyId: true, invoiceIds: true, totalAmount: true, countFrom: true } }),
        tx.ledgerPaymentPromise.findMany({
          where: { partyId: { in: ids }, side: 'RECEIVABLE', cancelledAt: null, promiseDate: { gte: dbDate(today) } },
          orderBy: { promiseDate: 'asc' },
          select: { partyId: true, promiseDate: true, amount: true },
        }),
        tx.ledgerParty.findMany({ where: { id: { in: ids } }, select: { id: true, businessId: true, name: true, contactName: true, phone: true } }),
      ]);
      const excused = new Map<string, 'PLAN' | 'DISPUTE'>([...plans.flatMap((p) => (p.invoiceIds as string[]).map((id) => [id, 'PLAN'] as const)), ...disputes.map((d) => [d.invoiceId, 'DISPUTE'] as const)]);
      // Fatura seçilmeden yapılan plan: ödenmemiş kısmı en eski faturaların yerine geçer.
      const loose = plans.filter((p) => !(p.invoiceIds as string[]).length);
      const paid = loose.length
        ? await tx.ledgerInvoice.findMany({
            where: { partyId: { in: loose.map((p) => p.partyId) }, kind: 'COLLECTION', status: 'APPROVED', deletedAt: null, documentDate: { gte: new Date(Math.min(...loose.map((p) => p.countFrom.getTime()))) } },
            select: { partyId: true, isReturn: true, grandTotal: true, settlementDiscount: true, documentDate: true },
          })
        : [];
      const planned = new Map<string, number>();
      for (const p of loose) {
        // Plandan sonraki faturaya eşlenen para planı azaltmaz.
        const elsewhere = sales
          .filter((s) => s.partyId === p.partyId && s.documentDate > p.countFrom)
          .reduce((a, s) => a + s.allocations.reduce((b, x) => b + (x.payment.documentDate >= p.countFrom ? x.amount : 0), 0), 0);
        const got = paid.filter((x) => x.partyId === p.partyId && x.documentDate >= p.countFrom).reduce((a, x) => a - balanceEffect({ kind: 'COLLECTION', isReturn: x.isReturn, grandTotal: x.grandTotal, settlementDiscount: x.settlementDiscount }), 0);
        planned.set(p.partyId, (planned.get(p.partyId) ?? 0) + Math.max(0, p.totalAmount - Math.max(0, got - elsewhere)));
      }
      const byParty = new Map<string, SaleInvoice[]>();
      for (const s of sales) {
        const list = byParty.get(s.partyId!) ?? [];
        list.push({
          id: s.id,
          documentNo: s.documentNo,
          day: dayOf(s.documentDate),
          dueDate: s.dueDate ? dayOf(s.dueDate) : null,
          total: s.grandTotal - (returned.get(s.id) ?? 0),
          payments: s.allocations.map((a) => ({ day: dayOf(a.payment.documentDate), amount: a.amount })),
          excused: excused.get(s.id) ?? null,
        });
        byParty.set(s.partyId!, list);
      }
      const items = parties
        .flatMap(({ businessId, ...p }) => {
          const late = latePayer(byParty.get(p.id) ?? [], balances.get(p.id)?.receivable ?? 0, today, planned.get(p.id));
          const promise = promises.find((x) => x.partyId === p.id);
          return late ? [{ ...p, ...late, promise: promise ? { day: dayOf(promise.promiseDate), amount: promise.amount } : null, canManage: this.canManage(access, businessId, scope.branches) }] : [];
        })
        // Söz verenin parası bekleniyordur: önce aranacak olanlar, sonra tutarı büyük olan.
        .sort((a, b) => Number(!!a.promise) - Number(!!b.promise) || b.amount - a.amount || a.name.localeCompare(b.name, 'tr'));
      return { items, total: items.reduce((a, i) => a + i.amount, 0) };
    });
  }

  async export(access: Access, q: PartyListQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const { items } = await this.db.run(access, (tx) => this.rows(tx, access, q));
    type Row = (typeof items)[number];
    const customer = q.role === 'CUSTOMER';
    const base = customer ? 'musteri-isletmeler' : q.role === 'SUPPLIER' ? 'tedarikciler' : 'cari-kartlar';
    return tableFile<Row>(
      q.format,
      base,
      customer ? t(lang, 'Müşteri işletmeler') : q.role === 'SUPPLIER' ? t(lang, 'Tedarikçiler') : t(lang, 'Cari kartlar'),
      [
        { header: t(lang, 'Ad'), value: (r) => r.name, width: 32 },
        { header: t(lang, 'İşletme'), value: (r) => r.businessName, width: 20 },
        { header: t(lang, 'Tür'), value: (r) => [r.isSupplier ? 'Tedarikçi' : null, r.isCustomer ? 'Müşteri' : null].filter(Boolean).join(', '), width: 18 },
        { header: t(lang, 'İlgili kişi'), value: (r) => r.contactName, width: 22 },
        { header: t(lang, 'Telefon'), value: (r) => r.phone, width: 16 },
        { header: t(lang, 'E-posta'), value: (r) => r.email, width: 26 },
        { header: t(lang, 'Şehir'), value: (r) => r.city, width: 14 },
        { header: t(lang, 'Vergi dairesi'), value: (r) => r.taxOffice, width: 18 },
        { header: t(lang, 'Vergi no'), value: (r) => r.taxId, width: 14 },
        { header: t(lang, 'Etiketler'), value: (r) => r.tags.map((t) => t.name).join(', '), width: 22 },
        { header: t(lang, 'Borcumuz (TL)'), value: (r) => tl(r.payable), width: 16 },
        { header: t(lang, 'Alacağımız (TL)'), value: (r) => tl(r.receivable), width: 16 },
        { header: t(lang, 'Vadesi geçen (TL)'), value: (r) => tl(customer ? r.overdueReceivable : r.overduePayable + (q.role ? 0 : r.overdueReceivable)), width: 18 },
        { header: t(lang, 'Son belge'), value: (r) => r.lastDocumentDate, width: 12 },
      ],
      items,
      { role: q.role ?? null, businessId: q.businessId ?? null, archived: !!q.archived, rows: items.length },
    );
  }

  /** Alanları sadeleştirir ve doğrular; yalnızca verilen alanları döndürür. */
  private normalize(dto: PartyInput, current: { taxId: string | null; iban: string | null } | null = null): Prisma.LedgerPartyUncheckedUpdateInput {
    const data: Prisma.LedgerPartyUncheckedUpdateInput = {};
    if (dto.name !== undefined) {
      const name = clean(dto.name);
      if (!name) throw new BadRequestException('Ad boş olamaz.');
      data.name = name;
    }
    if (dto.isSupplier !== undefined) data.isSupplier = dto.isSupplier;
    if (dto.isCustomer !== undefined) data.isCustomer = dto.isCustomer;
    for (const key of ['contactName', 'phone', 'fax', 'address', 'city', 'taxOffice', 'note'] as const) {
      if (dto[key] !== undefined) data[key] = clean(dto[key]);
    }
    if (dto.email !== undefined) data.email = clean(dto.email)?.toLowerCase() ?? null;
    if (dto.taxId !== undefined) {
      const taxId = normalizeTaxId(dto.taxId);
      assertTaxId(taxId, current?.taxId);
      data.taxId = taxId;
    }
    if (dto.iban !== undefined) {
      const iban = normalizeIban(dto.iban);
      if (iban && iban !== current?.iban && !validIban(iban)) throw new BadRequestException(IBAN_INVALID);
      data.iban = iban;
    }
    if (dto.paymentTermDays !== undefined) data.paymentTermDays = dto.paymentTermDays;
    // POS-5: satış ekranında cari.
    if (dto.posAccount !== undefined) data.posAccount = dto.posAccount;
    if (dto.allowNegative !== undefined) data.allowNegative = dto.allowNegative;
    if (dto.creditLimit !== undefined) data.creditLimit = dto.creditLimit;
    return data;
  }

  /** Aynı vergi numarası ya da aynı ad ile ikinci kart açılmasın. */
  private async assertNoDuplicate(tx: Tx, businessId: string, name: string, taxId: string | null, exceptId?: string) {
    const others = await tx.ledgerParty.findMany({
      where: { businessId, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true, name: true, taxId: true, archivedAt: true },
    });
    if (taxId) {
      const same = others.find((o) => o.taxId === taxId);
      if (same) {
        throw new ConflictException({
          statusCode: 409,
          code: 'TAX_ID_IN_USE',
          message: (same.archivedAt ? tmsg('Bu vergi numarasıyla kayıtlı bir kart var: {name} (arşivde). Aynı firmaya ikinci kart açılamaz.', { name: same.name }) : tmsg('Bu vergi numarasıyla kayıtlı bir kart var: {name}. Aynı firmaya ikinci kart açılamaz.', { name: same.name })),
          partyId: same.id,
        });
      }
    }
    const key = nameKey(name);
    // Adı aynı, vergi numarası farklı iki ayrı firma olabilir; ikisinin de numarası varsa izin verilir.
    const sameName = others.find((o) => nameKey(o.name) === key && !(taxId && o.taxId));
    if (sameName) {
      throw new ConflictException({ statusCode: 409, code: 'PARTY_NAME_IN_USE', message: (sameName.archivedAt ? tmsg('Bu adla bir kart zaten var (arşivde).') : tmsg('Bu adla bir kart zaten var.')), partyId: sameName.id });
    }
  }

  /**
   * 47. aşamada serbest metin yazılan tedarikçi adlarını karta bağlar: aynı
   * adla (büyük-küçük harf ayırmadan) yazılmış, kartı olmayan gider ve sabit
   * maliyetler bu karta işaret eder.
   */
  private async linkByName(tx: Tx, businessId: string, partyId: string, name: string): Promise<{ expenses: number; recurringCosts: number }> {
    const free = { businessId, supplierId: null };
    const like = { ...free, ...trContains('supplierName', name) };
    const same = (rows: { supplierName: string | null }[]) => ({ ...free, supplierName: { in: rows.flatMap((r) => (r.supplierName && nameKey(r.supplierName) === nameKey(name) ? [r.supplierName] : [])) } });
    const [expenseNames, costNames] = await Promise.all([
      tx.expense.findMany({ where: like, select: { supplierName: true }, distinct: ['supplierName'] }),
      tx.recurringCost.findMany({ where: like, select: { supplierName: true }, distinct: ['supplierName'] }),
    ]);
    const [expenses, recurringCosts] = await Promise.all([
      tx.expense.updateMany({ where: same(expenseNames), data: { supplierId: partyId } }),
      tx.recurringCost.updateMany({ where: same(costNames), data: { supplierId: partyId } }),
    ]);
    return { expenses: expenses.count, recurringCosts: recurringCosts.count };
  }

  create(access: Access, dto: CreatePartyDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { id: true, name: true, archivedAt: true } });
      if (!business) throw new NotFoundException('İşletme bulunamadı.');
      if (!(await coversAnyBranch(tx, access, dto.businessId, PARTY_WRITERS))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
      if (business.archivedAt) throw new BadRequestException('Arşivlenmiş işletmeye kart açılamaz.');
      const isSupplier = dto.isSupplier ?? !dto.isCustomer;
      const isCustomer = dto.isCustomer ?? false;
      if (!isSupplier && !isCustomer) throw new BadRequestException('Kart tedarikçi, müşteri ya da ikisi birden olmalı.');
      const data = this.normalize(dto);
      const name = data.name as string;
      const taxId = (data.taxId as string | null | undefined) ?? null;
      await this.assertNoDuplicate(tx, dto.businessId, name, taxId);
      const actor = await actorName(tx, access);
      let row: PartyRow;
      try {
        row = await tx.ledgerParty.create({
          data: {
            ...(data as Prisma.LedgerPartyUncheckedCreateInput),
            accountId: access.accountId,
            businessId: dto.businessId,
            name,
            isSupplier,
            isCustomer,
            createdById: access.membershipId,
            createdByName: actor,
          },
          include: PARTY_INCLUDE,
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException({ statusCode: 409, code: 'TAX_ID_IN_USE', message: 'Bu vergi numarasıyla kayıtlı bir kart var.' });
        throw e;
      }
      await setTags(tx, access.accountId, dto.businessId, 'PARTY', row.id, dto.tagIds);
      const linked = isSupplier ? await this.linkByName(tx, dto.businessId, row.id, name) : { expenses: 0, recurringCosts: 0 };
      await audit(tx, access, {
        action: 'ledger.party_created',
        entityType: 'LEDGER_PARTY',
        entityId: row.id,
        meta: { name, businessName: business.name, isSupplier, isCustomer, taxId, linkedExpenses: linked.expenses, linkedRecurringCosts: linked.recurringCosts },
      });
      const tags = await tagsOf(tx, 'PARTY', [row.id]);
      return { ...this.view(row, undefined, tags.get(row.id) ?? [], true), linked };
    });
  }

  private async load(tx: Tx, access: Access, id: string, perms: readonly (typeof LEDGER_READERS)[number][] | typeof PARTY_WRITERS) {
    const row = await tx.ledgerParty.findUnique({ where: { id }, include: PARTY_INCLUDE });
    if (!row) throw new NotFoundException('Cari kart bulunamadı.');
    if (!(await coversAnyBranch(tx, access, row.businessId, perms))) throw new ForbiddenException('Bu kart yetki alanınızda değil.');
    return row;
  }

  /** Hediye kartı grubunun carisi yalnız kartlarla değişir; satış ekranında cari olarak açılamaz, arşivlenemez. */
  private async refuseGiftParty(tx: Tx, id: string) {
    if (await tx.posGiftCardGroup.count({ where: { partyId: id } })) {
      throw new ConflictException({ statusCode: 409, code: 'GIFT_CARD_PARTY', message: tmsg('Bu cari kart bir hediye kartı grubuna ait. Hediye kartları ekranından yönetilir.') });
    }
  }

  update(access: Access, id: string, dto: UpdatePartyDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, id, PARTY_WRITERS);
      if (dto.posAccount || dto.isCustomer === false) await this.refuseGiftParty(tx, id);
      const data = this.normalize(dto, row);
      const name = (data.name as string | undefined) ?? row.name;
      const taxId = data.taxId !== undefined ? (data.taxId as string | null) : row.taxId;
      const isSupplier = dto.isSupplier ?? row.isSupplier;
      const isCustomer = dto.isCustomer ?? row.isCustomer;
      if (!isSupplier && !isCustomer) throw new BadRequestException('Kart tedarikçi, müşteri ya da ikisi birden olmalı.');
      // Belgesi olan rol kaldırılamaz: belgeler kartın o rolüne bağlıdır.
      if (row.isSupplier && !isSupplier) {
        const used = await tx.ledgerInvoice.count({ where: { partyId: id, partyType: 'SUPPLIER', deletedAt: null } });
        if (used) throw new ConflictException(tmsg('Bu kartın tedarikçi olarak {count} belgesi var; tedarikçi işareti kaldırılamaz.', { count: used }));
      }
      if (row.isCustomer && !isCustomer) {
        const used = await tx.ledgerInvoice.count({ where: { partyId: id, partyType: 'CUSTOMER', deletedAt: null } });
        if (used) throw new ConflictException(tmsg('Bu kartın müşteri olarak {count} belgesi var; müşteri işareti kaldırılamaz.', { count: used }));
      }
      if (name !== row.name || taxId !== row.taxId) await this.assertNoDuplicate(tx, row.businessId, name, taxId, id);
      let updated: PartyRow;
      try {
        updated = await tx.ledgerParty.update({ where: { id }, data, include: PARTY_INCLUDE });
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException({ statusCode: 409, code: 'TAX_ID_IN_USE', message: 'Bu vergi numarasıyla kayıtlı bir kart var.' });
        throw e;
      }
      await setTags(tx, access.accountId, row.businessId, 'PARTY', id, dto.tagIds);
      const linked = isSupplier && (name !== row.name || !row.isSupplier) ? await this.linkByName(tx, row.businessId, id, name) : { expenses: 0, recurringCosts: 0 };
      if (name !== row.name) {
        // Bağlı gider ve sabit maliyetlerdeki yedek ad da güncel kalsın.
        await tx.expense.updateMany({ where: { supplierId: id }, data: { supplierName: name } });
        await tx.recurringCost.updateMany({ where: { supplierId: id }, data: { supplierName: name } });
      }
      const changed = Object.keys(data).filter((k) => (row as Record<string, unknown>)[k] !== (updated as Record<string, unknown>)[k]);
      await audit(tx, access, {
        action: 'ledger.party_updated',
        entityType: 'LEDGER_PARTY',
        entityId: id,
        meta: { name: updated.name, previousName: row.name, changed, linkedExpenses: linked.expenses, linkedRecurringCosts: linked.recurringCosts },
      });
      const tags = await tagsOf(tx, 'PARTY', [id]);
      return { ...this.view(updated, undefined, tags.get(id) ?? [], true), linked };
    });
  }

  /**
   * Arşivler ya da geri alır. Kart silinmez: belgeleri ve ekstresi durur,
   * yalnızca yeni belgede seçilemez. Bakiyesi olan kart da arşivlenebilir;
   * bakiye yanıtta döner ki arayüz onayda uyarabilsin.
   */
  setArchived(access: Access, id: string, archived: boolean) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, id, PARTY_WRITERS);
      if (archived) await this.refuseGiftParty(tx, id);
      const branches = await tx.branch.findMany({ where: { businessId: row.businessId }, select: { id: true } });
      const today = dayIn(this.now(), 'Europe/Istanbul');
      const balance = (await partyBalances(tx, [id], branches.map((b) => b.id), today)).get(id);
      const open = await tx.ledgerInvoice.count({ where: { partyId: id, deletedAt: null, status: { in: ['DRAFT', 'PENDING'] } } });
      const updated = await tx.ledgerParty.update({ where: { id }, data: { archivedAt: archived ? this.now() : null }, include: PARTY_INCLUDE });
      await audit(tx, access, {
        action: 'ledger.party_archived',
        entityType: 'LEDGER_PARTY',
        entityId: id,
        meta: { name: row.name, archived, payable: balance?.payable ?? 0, receivable: balance?.receivable ?? 0, unapprovedDocuments: open },
      });
      const tags = await tagsOf(tx, 'PARTY', [id]);
      return { ...this.view(updated, balance, tags.get(id) ?? [], true), unapprovedDocuments: open };
    });
  }

  /** Kart ayrıntısı: bilgiler, bakiye özeti, belge sayıları, bağlı sabit maliyetler. */
  detail(access: Access, id: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, id, LEDGER_READERS);
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: row.businessId });
      const today = dayIn(this.now(), scope.branches[0]?.tz ?? 'Europe/Istanbul');
      const inScope = { partyId: id, branchId: { in: scope.branchIds }, deletedAt: null };
      const [balances, tags, byKind, lastPayment, recurring, expenses, branchCount] = await Promise.all([
        partyBalances(tx, [id], scope.branchIds, today),
        tagsOf(tx, 'PARTY', [id]),
        tx.ledgerInvoice.groupBy({ by: ['kind', 'status'], where: inScope, _count: { _all: true }, _sum: { grandTotal: true } }),
        tx.ledgerInvoice.findFirst({
          where: { ...inScope, status: 'APPROVED', kind: { in: ['PAYMENT', 'COLLECTION'] } },
          orderBy: [{ documentDate: 'desc' }, { createdAt: 'desc' }],
          select: { id: true, kind: true, documentDate: true, grandTotal: true },
        }),
        tx.recurringCost.findMany({
          where: { supplierId: id, archivedAt: null, branchId: { in: scope.branchIds } },
          select: { id: true, name: true, amount: true, schedule: true, branch: { select: { name: true } } },
          orderBy: { name: 'asc' },
          take: 50,
        }),
        tx.expense.aggregate({ where: { supplierId: id, deletedAt: null, branchId: { in: scope.branchIds }, source: { not: 'INVOICE' } }, _sum: { amount: true }, _count: { _all: true } }),
        tx.branch.count({ where: { businessId: row.businessId } }),
      ]);
      const counts = byKind.map((g) => ({
        kind: g.kind,
        kindLabel: labelText(INVOICE_KIND_LABEL[g.kind as InvoiceKind]),
        status: g.status,
        statusLabel: labelText(INVOICE_STATUS_LABEL[g.status as InvoiceStatus]),
        count: g._count._all,
        amount: g._sum.grandTotal ?? 0,
      }));
      const unapproved = counts.filter((c) => c.status === 'DRAFT' || c.status === 'PENDING');
      return {
        ...this.view(row, balances.get(id), tags.get(id) ?? [], this.canManage(access, row.businessId, scope.branches)),
        partialScope: scope.branchIds.length < branchCount,
        today,
        counts,
        /** Onaylanmadığı için bakiyeye girmeyen belgeler. */
        unapproved: { count: unapproved.reduce((a, c) => a + c.count, 0), amount: unapproved.reduce((a, c) => a + c.amount, 0) },
        lastPayment: lastPayment
          ? { id: lastPayment.id, kind: lastPayment.kind, kindLabel: labelText(INVOICE_KIND_LABEL[lastPayment.kind as InvoiceKind]), date: dayOf(lastPayment.documentDate), amount: lastPayment.grandTotal }
          : null,
        recurringCosts: recurring.map((c) => ({ id: c.id, name: c.name, amount: c.amount, schedule: c.schedule, branchName: c.branch.name })),
        /** Faturasız girilen giderler (47. aşama gider kayıtları): cari bakiyeye girmez, bilgi içindir. */
        directExpenses: { count: expenses._count._all, amount: expenses._sum.amount ?? 0 },
        /** POS-5: satış ekranı cari hesabı (veresiye) özeti: bakiye (eksi: borç), kalan limit, vadesi geçmiş. */
        pos: await posAccountSummary(tx, row),
      };
    });
  }

  private async statementData(tx: Tx, access: Access, id: string, q: StatementQueryDto) {
    const row = await this.load(tx, access, id, LEDGER_READERS);
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: row.businessId });
    const side: LedgerSide = q.side ?? (row.isSupplier ? 'PAYABLE' : 'RECEIVABLE');
    const kinds: InvoiceKind[] = side === 'PAYABLE' ? ['PURCHASE', 'PAYMENT'] : ['SALES', 'COLLECTION'];
    const range = openRange(q.from, q.to);
    const base = { partyId: id, branchId: { in: scope.branchIds }, deletedAt: null, kind: { in: kinds } };
    let opening = 0;
    if (range.from) {
      const before = await tx.ledgerInvoice.groupBy({
        by: ['kind', 'isReturn'],
        where: { ...base, status: 'APPROVED', documentDate: { lt: dbDate(range.from) } },
        _sum: { grandTotal: true, settlementDiscount: true },
      });
      opening = before.reduce(
        (a, g) => a + balanceEffect({ kind: g.kind as InvoiceKind, isReturn: g.isReturn, grandTotal: g._sum.grandTotal ?? 0, settlementDiscount: g._sum.settlementDiscount ?? 0 }),
        0,
      );
    }
    const found = await tx.ledgerInvoice.findMany({
      where: { ...base, status: { in: ['APPROVED', 'DRAFT', 'PENDING'] }, ...(dateWhere(range) ? { documentDate: dateWhere(range) } : {}) },
      select: {
        id: true,
        kind: true,
        status: true,
        isReturn: true,
        documentNo: true,
        documentDate: true,
        dueDate: true,
        description: true,
        grandTotal: true,
        settlementDiscount: true,
        createdAt: true,
        branch: { select: { name: true } },
      },
      orderBy: [{ documentDate: 'asc' }, { createdAt: 'asc' }],
      take: STATEMENT_LIMIT + 1,
    });
    const docs = found.slice(0, STATEMENT_LIMIT).map((d) => ({
      id: d.id,
      date: dayOf(d.documentDate),
      createdAt: d.createdAt,
      kind: d.kind as InvoiceKind,
      isReturn: d.isReturn,
      status: d.status as InvoiceStatus,
      grandTotal: d.grandTotal,
      settlementDiscount: d.settlementDiscount,
      documentNo: d.documentNo,
      dueDate: d.dueDate ? dayOf(d.dueDate) : null,
      description: d.description,
      branchName: d.branch.name,
    }));
    const st = buildStatement(docs, side, opening);
    const rows = st.rows.map((r) => ({
      id: r.doc.id,
      date: r.doc.date,
      kind: r.doc.kind,
      kindLabel: `${labelText(INVOICE_KIND_LABEL[r.doc.kind])}${r.doc.isReturn ? ` (${labelText('iade')})` : ''}`,
      isReturn: r.doc.isReturn,
      status: r.doc.status,
      statusLabel: labelText(INVOICE_STATUS_LABEL[r.doc.status]),
      documentNo: r.doc.documentNo,
      dueDate: r.doc.dueDate,
      description: r.doc.description,
      branchName: r.doc.branchName,
      debit: r.debit,
      credit: r.credit,
      /** cari2: alacak sütununa giren iskonto (kasaya giren = credit - settlementDiscount). */
      settlementDiscount: r.doc.settlementDiscount ?? 0,
      balance: r.balance,
      counted: r.counted,
    }));
    const waiting = rows.filter((r) => !r.counted);
    // POS-5: satış ekranı cari hareketleri (fişe bağlı; fiş no tıklanınca `/panel/fisler?saleId=`).
    const posRows = await posStatementRows(tx, id, range, scope.branchIds);
    return {
      party: { id: row.id, name: row.name, taxId: row.taxId, taxOffice: row.taxOffice, isSupplier: row.isSupplier, isCustomer: row.isCustomer, businessName: row.business.name },
      side,
      sideLabel: labelText(side === 'PAYABLE' ? 'Tedarikçi hesabı (borcumuz)' : 'Müşteri hesabı (alacağımız)'),
      from: range.from,
      to: range.to,
      opening,
      debit: st.debit,
      credit: st.credit,
      closing: st.closing,
      /** Onaylı satırlardaki iskonto toplamı (alacak toplamının içinde). */
      discount: rows.reduce((a, r) => a + (r.counted ? r.settlementDiscount : 0), 0),
      rows,
      truncated: found.length > STATEMENT_LIMIT,
      /** Onay bekleyen ya da taslak belgeler: listede görünür, bakiyeyi değiştirmez. */
      unapproved: { count: waiting.length, amount: waiting.reduce((a, r) => a + r.debit - r.credit, 0) },
      pos: posRows,
    };
  }

  /** Cari ekstre: açılış bakiyesi, belgeler, yürüyen bakiye. Yalnızca onaylı belge bakiyeyi değiştirir. */
  statement(access: Access, id: string, q: StatementQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, (tx) => this.statementData(tx, access, id, q));
  }

  async statementExport(access: Access, id: string, q: StatementQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    requireAny(access, LEDGER_READERS);
    const s = await this.db.run(access, (tx) => this.statementData(tx, access, id, q));
    type Row = (typeof s.rows)[number] | { opening: true };
    const isOpening = (r: Row): r is { opening: true } => 'opening' in r;
    const slug = fileSlug(s.party.name);
    return tableFile<Row>(
      q.format,
      `cari-ekstre-${slug || 'kart'}${s.from ? `-${s.from}` : ''}${s.to ? `_${s.to}` : ''}`,
      t(lang, 'Cari ekstre'),
      [
        { header: t(lang, 'Tarih'), value: (r) => (isOpening(r) ? s.from : r.date), width: 12 },
        { header: t(lang, 'Belge'), value: (r) => (isOpening(r) ? 'Devreden bakiye' : r.kindLabel), width: 20 },
        { header: t(lang, 'Belge no'), value: (r) => (isOpening(r) ? null : r.documentNo), width: 18 },
        { header: t(lang, 'Şube'), value: (r) => (isOpening(r) ? null : r.branchName), width: 18 },
        { header: t(lang, 'Açıklama'), value: (r) => (isOpening(r) ? null : r.description), width: 30 },
        { header: t(lang, 'Durum'), value: (r) => (isOpening(r) ? null : r.statusLabel), width: 16 },
        { header: t(lang, 'Vade'), value: (r) => (isOpening(r) ? null : r.dueDate), width: 12 },
        { header: t(lang, 'Borç (TL)'), value: (r) => (isOpening(r) ? null : r.debit ? tl(r.debit) : null), width: 14 },
        { header: t(lang, 'Alacak (TL)'), value: (r) => (isOpening(r) ? null : r.credit ? tl(r.credit) : null), width: 14 },
        { header: t(lang, 'İskonto (TL)'), value: (r) => (isOpening(r) ? null : r.settlementDiscount ? tl(r.settlementDiscount) : null), width: 14 },
        { header: t(lang, 'Bakiye (TL)'), value: (r) => (isOpening(r) ? tl(s.opening) : tl(r.balance)), width: 14 },
      ],
      [...(s.from ? [{ opening: true as const }] : []), ...s.rows],
      { partyId: id, partyName: s.party.name, side: s.side, from: s.from, to: s.to, rows: s.rows.length },
      ['', t(lang, 'Toplam'), '', '', '', '', '', tl(s.debit), tl(s.credit), tl(s.discount), tl(s.closing)],
    );
  }

  private async productData(tx: Tx, access: Access, id: string, q: PartyProductsQueryDto) {
    const row = await this.load(tx, access, id, LEDGER_READERS);
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: row.businessId });
    const { from, to } = openRange(q.from, q.to);
    return { party: { id: row.id, name: row.name }, from, to, dropped: await seesAllBranches(tx, row.businessId, scope.branchIds), ...await accountProducts(tx, id, { from, to }, scope.branchIds) };
  }

  /** Carinin aldığı ürünler; toplam, dönemin cari hareketlerindeki satışa eşittir. */
  products(access: Access, id: string, q: PartyProductsQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, (tx) => this.productData(tx, access, id, q), { timeoutMs: 30_000 });
  }

  /** Düzenli alırken bıraktığı ürünler; başka şubeden alıyor olabileceği için yalnız bütün şubeleri görene. */
  droppedProducts(access: Access, id: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, access, id, LEDGER_READERS);
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: row.businessId });
      if (!(await seesAllBranches(tx, row.businessId, scope.branchIds))) throw new ForbiddenException('Bu özet için bütün şubeleri görme yetkisi gerekir.');
      const from = new Date(Date.now() - DROPPED_DAYS * 86_400_000).toISOString().slice(0, 10);
      return { days: DROPPED_DAYS, items: await accountDropped(tx, id, from, scope.branchIds) };
    }, { timeoutMs: 30_000 });
  }

  async productsExport(access: Access, id: string, q: PartyProductsQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    const s = await this.products(access, id, q);
    const name = { PRODUCT: '', SERVICE: t(lang, 'Servis ücreti'), UNLISTED: t(lang, 'Ürünü kayıtlı olmayan satış') };
    return tableFile<(typeof s.items)[number]>(
      q.format,
      `cari-urunler-${fileSlug(s.party.name) || 'kart'}${s.from ? `-${s.from}` : ''}${s.to ? `_${s.to}` : ''}`,
      t(lang, 'Carinin aldığı ürünler'),
      [
        { header: t(lang, 'Ürün'), value: (r) => r.name ?? name[r.kind], width: 34 },
        { header: t(lang, 'Miktar'), value: (r) => r.quantity, width: 12 },
        { header: t(lang, 'Tutar (TL)'), value: (r) => tl(r.amount), width: 16 },
        { header: t(lang, 'Son alış tarihi'), value: (r) => r.lastPurchase, width: 16 },
      ],
      s.items,
      { partyId: id, partyName: s.party.name, from: s.from, to: s.to, rows: s.items.length },
      [t(lang, 'Toplam'), '', tl(s.total), ''],
    );
  }
}
