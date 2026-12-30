import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { assertPeriodOpen } from '../accounting/period-lock';
import { activeBranches, coversPerson, expandUnits } from '../workforce/workplace';
import { actorName, businessToday, coveredBranch, dbDate, ensureCategories, requireAny } from '../finance/finance-common';
import { clean, coversAnyBranch, dayOf, ledgerScope, returnedAmounts, tableFile, tl } from '../finance/ledger-common';
import { ChequesService } from './cheques.service';
import { MoneyDocs } from './money-docs';
import {
  autoConfirmable,
  ChequeFacts,
  dayStr,
  ExpenseFacts,
  fingerprint,
  ibansIn,
  INSTRUMENT_LABEL,
  Instrument,
  LineFacts,
  MAX_LINE_LIST,
  normalizeIban,
  OpenDocFacts,
  rowError,
  rowKey,
  StatementRowInput,
  SuggestContext,
  suggestFor,
  Suggestion,
  tlText,
  TREASURY_READERS,
  IBAN_INVALID,
  validIban,
  fxText,
  rateText,
  toTry,
} from './treasury';
import {
  BankAccountQueryDto,
  BankLineQueryDto,
  ConfirmLinesDto,
  CreateBankAccountDto,
  ImportStatementDto,
  KnownIbanDto,
  LineExpenseDto,
  MatchLineDto,
  UpdateBankAccountDto,
} from './treasury.dto';
import { assertExpenseTillOpen } from '../pos/drawer/days';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { escapeLike, trContains } from '../db/tr-search';
import { replyText } from '../i18n/label-text';

type LineRow = Prisma.BankStatementLineGetPayload<object>;

/** Banka hesapları, ekstre içe aktarma ve eşleme. Tutarlar kuruş. */
@Injectable()
export class BankService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly docs: MoneyDocs,
    private readonly cheques: ChequesService,
  ) {}

  // -------------------------------------------------------------------------
  // Hesaplar
  // -------------------------------------------------------------------------

  private ibanOf(raw: string | null | undefined): string | null {
    const iban = normalizeIban(raw);
    if (iban && !validIban(iban)) throw new BadRequestException(IBAN_INVALID);
    return iban;
  }

  private async accountViews(tx: Tx, access: Access, rows: Prisma.BankAccountGetPayload<object>[]) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const [branches, sums, open, last] = await Promise.all([
      tx.branch.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.branchId))] } }, select: { id: true, name: true, business: { select: { name: true } } } }),
      tx.bankStatementLine.groupBy({ by: ['bankAccountId'], where: { bankAccountId: { in: ids } }, _count: { _all: true } }),
      tx.bankStatementLine.groupBy({ by: ['bankAccountId'], where: { bankAccountId: { in: ids }, status: 'OPEN' }, _count: { _all: true } }),
      tx.bankStatementLine.groupBy({ by: ['bankAccountId'], where: { bankAccountId: { in: ids } }, _max: { txnDate: true } }),
    ]);
    // Bakiye: açılış + açılış gününden sonraki hareketler (her hesabın kendi açılış günü).
    const moves = await Promise.all(rows.map((r) => tx.bankStatementLine.aggregate({ where: { bankAccountId: r.id, txnDate: { gt: r.openingDate } }, _sum: { amount: true } })));
    const br = new Map(branches.map((b) => [b.id, b]));
    const count = new Map(sums.map((s) => [s.bankAccountId, s._count._all]));
    const openOf = new Map(open.map((s) => [s.bankAccountId, s._count._all]));
    const lastOf = new Map(last.map((s) => [s.bankAccountId, s._max.txnDate]));
    return rows.map((r, i) => {
      const ref = { id: r.branchId, businessId: r.businessId };
      const lastDate = lastOf.get(r.id);
      return {
        id: r.id,
        businessId: r.businessId,
        businessName: br.get(r.branchId)?.business.name ?? '',
        branchId: r.branchId,
        branchName: br.get(r.branchId)?.name ?? '',
        name: r.name,
        bankName: r.bankName,
        iban: r.iban,
        currency: r.currency,
        /** s-finans: döviz hesabında elle kur (1 birim = kaç TL) ve günü. */
        fxRate: r.fxRate === null ? null : Number(r.fxRate),
        fxRateDate: r.fxRateDate ? dayOf(r.fxRateDate) : null,
        openingBalance: r.openingBalance,
        openingDate: dayOf(r.openingDate),
        /** Hesabın kendi para biriminde (kuruş karşılığı alt birim). */
        balance: r.openingBalance + (moves[i]._sum.amount ?? 0),
        /** TL karşılığı; döviz hesabında kur girilmemişse null. */
        balanceTry: toTry(r.openingBalance + (moves[i]._sum.amount ?? 0), r.currency, r.fxRate === null ? null : Number(r.fxRate)),
        lastLineDate: lastDate ? dayOf(lastDate) : null,
        lineCount: count.get(r.id) ?? 0,
        openCount: openOf.get(r.id) ?? 0,
        archived: !!r.archivedAt,
        canManage: access.coversBranch('FINANCE_MANAGE', ref),
        canApprove: access.coversBranch('INVOICE_APPROVE', ref),
      };
    });
  }

  /** Banka hesaplarının bakiyeleri (hazine görünümü de kullanır). */
  async balances(tx: Tx, access: Access, businessIds: string[], branchIds: string[]) {
    const rows = await tx.bankAccount.findMany({ where: { businessId: { in: businessIds }, branchId: { in: branchIds }, archivedAt: null }, orderBy: { createdAt: 'asc' } });
    return this.accountViews(tx, access, rows);
  }

  listAccounts(access: Access, q: BankAccountQueryDto) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, TREASURY_READERS, q.businessId ? { businessId: q.businessId } : {});
      const rows = await tx.bankAccount.findMany({
        where: { businessId: { in: scope.businessIds }, branchId: { in: scope.branchIds }, ...(q.includeArchived ? {} : { archivedAt: null }) },
        orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'asc' }],
      });
      return this.accountViews(tx, access, rows);
    });
  }

  private async loadAccount(tx: Tx, access: Access, id: string, perms: readonly Parameters<Access['has']>[0][]) {
    const row = await tx.bankAccount.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Banka hesabı bulunamadı.');
    const branch = await coveredBranch(tx, access, row.branchId, perms as never);
    return { row, branch };
  }

  private async oneView(tx: Tx, access: Access, id: string) {
    const row = await tx.bankAccount.findUniqueOrThrow({ where: { id } });
    return (await this.accountViews(tx, access, [row]))[0];
  }

  createAccount(access: Access, dto: CreateBankAccountDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const branch = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
      const iban = this.ibanOf(dto.iban);
      if (iban && (await tx.bankAccount.findFirst({ where: { businessId: branch.businessId, iban, archivedAt: null }, select: { id: true } }))) {
        throw new ConflictException('Bu IBAN ile açılmış bir banka hesabı zaten var.');
      }
      const actor = await actorName(tx, access);
      const currency = dto.currency ?? 'TRY';
      if (currency === 'TRY' && dto.fxRate) throw new BadRequestException('TL hesabına kur girilmez.');
      const row = await tx.bankAccount.create({
        data: {
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          name: clean(dto.name) as string,
          bankName: clean(dto.bankName ?? null),
          iban,
          currency,
          fxRate: currency === 'TRY' ? null : (dto.fxRate ?? null),
          fxRateDate: currency === 'TRY' || !dto.fxRate ? null : dbDate(dto.fxRateDate ?? businessToday(branch, this.now())),
          openingBalance: dto.openingBalance ?? 0,
          openingDate: dbDate(dto.openingDate ?? '2000-01-01'),
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      await audit(tx, access, { action: 'bank.account_saved', entityType: 'BANK_ACCOUNT', entityId: row.id, meta: { name: row.name, bankName: row.bankName, iban, branchName: branch.name, openingBalance: row.openingBalance, currency, fxRate: dto.fxRate ?? null, created: true } });
      return this.oneView(tx, access, row.id);
    });
  }

  updateAccount(access: Access, id: string, dto: UpdateBankAccountDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { row } = await this.loadAccount(tx, access, id, ['FINANCE_MANAGE']);
      const data: Prisma.BankAccountUpdateInput = {};
      const changes: Record<string, unknown> = {};
      if (dto.branchId && dto.branchId !== row.branchId) {
        const b = await coveredBranch(tx, access, dto.branchId, ['FINANCE_MANAGE'], { active: true });
        if (b.businessId !== row.businessId) throw new BadRequestException('Hesap başka işletmenin şubesine taşınamaz.');
        data.branchId = b.id;
        changes.branchName = b.name;
      }
      if (dto.name !== undefined) data.name = changes.name = clean(dto.name) as string;
      if (dto.bankName !== undefined) data.bankName = changes.bankName = clean(dto.bankName);
      if (dto.iban !== undefined) {
        const iban = this.ibanOf(dto.iban);
        if (iban && iban !== row.iban && (await tx.bankAccount.findFirst({ where: { businessId: row.businessId, iban, archivedAt: null, id: { not: id } }, select: { id: true } }))) {
          throw new ConflictException('Bu IBAN ile açılmış bir banka hesabı zaten var.');
        }
        data.iban = changes.iban = iban;
      }
      if (dto.openingBalance !== undefined) data.openingBalance = changes.openingBalance = dto.openingBalance;
      const currency = dto.currency ?? row.currency;
      if (dto.currency !== undefined && dto.currency !== row.currency) {
        if (await tx.bankStatementLine.findFirst({ where: { bankAccountId: id }, select: { id: true } })) {
          throw new ConflictException('Ekstre satırı olan hesabın para birimi değiştirilemez; yeni hesap açın.');
        }
        data.currency = changes.currency = dto.currency;
        if (dto.currency === 'TRY') {
          data.fxRate = null;
          data.fxRateDate = null;
        }
      }
      if (dto.fxRate !== undefined) {
        if (currency === 'TRY' && dto.fxRate !== null) throw new BadRequestException('TL hesabına kur girilmez.');
        if (currency !== 'TRY') {
          const old = row.fxRate === null ? null : Number(row.fxRate);
          data.fxRate = dto.fxRate;
          const branch = await coveredBranch(tx, access, row.branchId, ['FINANCE_MANAGE']);
          data.fxRateDate = dto.fxRate === null ? null : dbDate(dto.fxRateDate ?? businessToday(branch, this.now()));
          changes.fxRate = { from: old, to: dto.fxRate };
        }
      }
      if (dto.openingDate !== undefined) {
        data.openingDate = dbDate(dto.openingDate);
        changes.openingDate = dto.openingDate;
      }
      await tx.bankAccount.update({ where: { id }, data: data as Prisma.BankAccountUncheckedUpdateInput });
      await audit(tx, access, { action: 'bank.account_saved', entityType: 'BANK_ACCOUNT', entityId: id, meta: { name: row.name, changes } });
      return this.oneView(tx, access, id);
    });
  }

  archiveAccount(access: Access, id: string, archived: boolean) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { row } = await this.loadAccount(tx, access, id, ['FINANCE_MANAGE']);
      await tx.bankAccount.update({ where: { id }, data: { archivedAt: archived ? (row.archivedAt ?? this.now()) : null } });
      await audit(tx, access, { action: 'bank.account_archived', entityType: 'BANK_ACCOUNT', entityId: id, meta: { name: row.name, archived } });
      return this.oneView(tx, access, id);
    });
  }

  // -------------------------------------------------------------------------
  // İçe aktarma
  // -------------------------------------------------------------------------

  importStatement(access: Access, id: string, dto: ImportStatementDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { row: bank, branch } = await this.loadAccount(tx, access, id, ['FINANCE_MANAGE']);
      if (bank.archivedAt) throw new ConflictException('Arşivdeki hesaba ekstre yüklenemez.');
      const today = businessToday(branch, this.now());
      const skipped: { row: number; reason: string }[] = [];
      const ordinals = new Map<string, number>();
      const good: { r: StatementRowInput; fp: string }[] = [];
      dto.rows.forEach((raw, i) => {
        const r = (raw ?? {}) as StatementRowInput;
        const e = rowError(r);
        if (e) return skipped.push({ row: i + 1, reason: replyText(e) });
        if (r.date > today) return skipped.push({ row: i + 1, reason: replyText('Tarih bugünden sonra.') });
        const key = rowKey(r);
        const n = (ordinals.get(key) ?? 0) + 1;
        ordinals.set(key, n);
        good.push({ r, fp: fingerprint(r, n) });
      });
      const actor = await actorName(tx, access);
      const imp = await tx.bankStatementImport.create({ data: { accountId: access.accountId, bankAccountId: id, fileName: dto.fileName.slice(0, 200), createdById: access.membershipId, createdByName: actor } });
      const res = good.length
        ? await tx.bankStatementLine.createMany({
            data: good.map(({ r, fp }) => {
              const iban = normalizeIban(r.counterpartyIban);
              return {
                accountId: access.accountId,
                businessId: bank.businessId,
                bankAccountId: id,
                importId: imp.id,
                txnDate: dbDate(r.date),
                description: (r.description ?? '').trim().slice(0, 500),
                amount: r.amount,
                balance: r.balance ?? null,
                counterpartyIban: iban && validIban(iban) ? iban : null,
                counterpartyName: clean(r.counterpartyName ?? null)?.slice(0, 160) ?? null,
                reference: clean(r.reference ?? null)?.slice(0, 80) ?? null,
                fingerprint: fp,
              };
            }),
            skipDuplicates: true,
          })
        : { count: 0 };
      const duplicates = good.length - res.count;
      await tx.bankStatementImport.update({ where: { id: imp.id }, data: { created: res.count, duplicates } });
      if (!res.count) await tx.bankStatementImport.delete({ where: { id: imp.id } });
      await audit(tx, access, {
        action: 'bank.statement_imported',
        entityType: 'BANK_ACCOUNT',
        entityId: id,
        meta: { name: bank.name, fileName: dto.fileName, rows: dto.rows.length, created: res.count, duplicates, skipped: skipped.length },
      });
      return { importId: res.count ? imp.id : null, created: res.count, duplicates, skipped: skipped.slice(0, 200) };
    });
  }

  listImports(access: Access, id: string) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      await this.loadAccount(tx, access, id, TREASURY_READERS);
      const rows = await tx.bankStatementImport.findMany({ where: { bankAccountId: id }, orderBy: { createdAt: 'desc' }, take: 100 });
      const matched = rows.length
        ? await tx.bankStatementLine.groupBy({ by: ['importId'], where: { importId: { in: rows.map((r) => r.id) }, status: 'MATCHED' }, _count: { _all: true } })
        : [];
      const m = new Map(matched.map((x) => [x.importId, x._count._all]));
      return rows.map((r) => ({
        id: r.id,
        fileName: r.fileName,
        created: r.created,
        duplicates: r.duplicates,
        createdByName: r.createdByName,
        createdAt: r.createdAt.toISOString(),
        matchedCount: m.get(r.id) ?? 0,
        undoable: !(m.get(r.id) ?? 0),
      }));
    });
  }

  undoImport(access: Access, importId: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const imp = await tx.bankStatementImport.findUnique({ where: { id: importId } });
      if (!imp) throw new NotFoundException('İçe aktarma bulunamadı.');
      const { row: bank } = await this.loadAccount(tx, access, imp.bankAccountId, ['FINANCE_MANAGE']);
      const matched = await tx.bankStatementLine.count({ where: { importId, status: 'MATCHED' } });
      if (matched) throw new ConflictException(tmsg('Bu dosyadan {count} satır eşlenmiş. Önce eşlemeleri geri alın.', { count: matched }));
      const removed = await tx.bankStatementLine.deleteMany({ where: { importId } });
      await tx.bankStatementImport.delete({ where: { id: importId } });
      await audit(tx, access, { action: 'bank.import_undone', entityType: 'BANK_ACCOUNT', entityId: bank.id, meta: { name: bank.name, fileName: imp.fileName, removed: removed.count } });
      return { removed: removed.count };
    });
  }

  // -------------------------------------------------------------------------
  // Satırlar ve öneriler
  // -------------------------------------------------------------------------

  /** Bir işletmenin öneri bağlamı: cariler, açık faturalar, bilinen IBAN'lar, giderler, açık çekler. */
  private async context(tx: Tx, businessId: string, lines: LineRow[]): Promise<SuggestContext> {
    const open = lines.filter((l) => l.status === 'OPEN');
    if (!open.length) return { parties: [], openDocs: [], knownIbans: new Map(), expenses: [], cheques: [] };
    const dates = open.map((l) => dayOf(l.txnDate)).sort();
    const lo = dbDate(dayStr(new Date(dbDate(dates[0]).getTime() - 10 * 86_400_000)));
    const hi = dbDate(dayStr(new Date(dbDate(dates[dates.length - 1]).getTime() + 10 * 86_400_000)));
    const amounts = [...new Set(open.map((l) => Math.abs(l.amount)))];
    const [parties, invoices, known, expenses, linkedExpenses, cheques] = await Promise.all([
      tx.ledgerParty.findMany({ where: { businessId, archivedAt: null }, select: { id: true, name: true, isSupplier: true, isCustomer: true, iban: true }, take: 5000 }),
      tx.ledgerInvoice.findMany({
        where: { businessId, kind: { in: ['SALES', 'PURCHASE'] }, status: 'APPROVED', isReturn: false, deletedAt: null, partyId: { not: null } },
        select: { id: true, partyId: true, kind: true, documentNo: true, dueDate: true, grandTotal: true },
        orderBy: { documentDate: 'desc' },
        take: 5000,
      }),
      tx.knownIban.findMany({ where: { businessId }, select: { iban: true, partyId: true } }),
      tx.expense.findMany({
        where: { businessId, deletedAt: null, amount: { in: amounts }, businessDate: { gte: lo, lte: hi } },
        select: { id: true, businessDate: true, amount: true, description: true, supplierName: true, category: { select: { name: true } } },
        take: 2000,
      }),
      tx.bankStatementLine.findMany({ where: { businessId, expenseId: { not: null } }, select: { expenseId: true } }),
      tx.cheque.findMany({ where: { businessId, status: { in: ['PORTFOLIO', 'ISSUED'] }, amount: { in: amounts } }, select: { id: true, direction: true, amount: true, dueDate: true, serialNo: true, instrument: true, partyId: true } }),
    ]);
    const used = invoices.length
      ? await tx.ledgerAllocation.groupBy({ by: ['invoiceId'], where: { invoiceId: { in: invoices.map((i) => i.id) }, payment: { status: 'APPROVED', deletedAt: null } }, _sum: { amount: true } })
      : [];
    const usedOf = new Map(used.map((u) => [u.invoiceId, u._sum.amount ?? 0]));
    const returned = await returnedAmounts(tx, invoices.map((i) => i.id));
    const openDocs: OpenDocFacts[] = invoices
      .map((i) => ({ id: i.id, partyId: i.partyId as string, kind: i.kind as 'SALES' | 'PURCHASE', documentNo: i.documentNo, open: i.grandTotal - (usedOf.get(i.id) ?? 0) - (returned.get(i.id) ?? 0), dueDate: i.dueDate ? dayOf(i.dueDate) : null }))
      .filter((d) => d.open > 0);
    const linked = new Set(linkedExpenses.map((e) => e.expenseId));
    const partyName = new Map(parties.map((p) => [p.id, p.name]));
    return {
      parties,
      openDocs,
      knownIbans: new Map(known.map((k) => [k.iban, k.partyId])),
      expenses: expenses
        .filter((e) => !linked.has(e.id))
        .map((e): ExpenseFacts => ({ id: e.id, date: dayOf(e.businessDate), amount: e.amount, label: `${dayOf(e.businessDate)} · ${e.category.name}${e.description ? ` · ${e.description}` : ''}`.slice(0, 120), supplierName: e.supplierName })),
      cheques: cheques.map((c): ChequeFacts => ({
        id: c.id,
        direction: c.direction as 'RECEIVED' | 'ISSUED',
        amount: c.amount,
        dueDate: dayOf(c.dueDate),
        serialNo: c.serialNo,
        label: `${INSTRUMENT_LABEL[c.instrument as Instrument]} ${c.serialNo} · vade ${dayOf(c.dueDate)}`,
        partyName: partyName.get(c.partyId) ?? '',
      })),
    };
  }

  private facts(l: LineRow): LineFacts {
    return { date: dayOf(l.txnDate), amount: l.amount, description: l.description, counterpartyIban: l.counterpartyIban, counterpartyName: l.counterpartyName, reference: l.reference };
  }

  private async lineViews(tx: Tx, access: Access, lines: LineRow[], withSuggestions: boolean) {
    if (!lines.length) return [];
    const bankIds = [...new Set(lines.map((l) => l.bankAccountId))];
    const banks = await tx.bankAccount.findMany({ where: { id: { in: bankIds } }, select: { id: true, name: true, branchId: true, currency: true, fxRate: true } });
    const bank = new Map(banks.map((b) => [b.id, b]));
    // s-finans: döviz hesabında öneriler TL karşılığıyla aranır; kur yoksa öneri yok.
    const tryOf = (l: LineRow) => {
      const b = bank.get(l.bankAccountId);
      return b ? toTry(l.amount, b.currency, b.fxRate === null ? null : Number(b.fxRate)) : l.amount;
    };
    const partyIds = [...new Set(lines.map((l) => l.partyId).filter(Boolean) as string[])];
    const docIds = [...new Set(lines.map((l) => l.documentId).filter(Boolean) as string[])];
    const expIds = [...new Set(lines.map((l) => l.expenseId).filter(Boolean) as string[])];
    const chqIds = [...new Set(lines.map((l) => l.chequeId).filter(Boolean) as string[])];
    const staffIds = [...new Set(lines.map((l) => l.staffEntryId).filter(Boolean) as string[])];
    const [parties, docs, exps, chqs, staff] = await Promise.all([
      partyIds.length ? tx.ledgerParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, name: true } }) : [],
      docIds.length ? tx.ledgerInvoice.findMany({ where: { id: { in: docIds } }, select: { id: true, documentNo: true } }) : [],
      expIds.length ? tx.expense.findMany({ where: { id: { in: expIds } }, select: { id: true, businessDate: true, category: { select: { name: true } } } }) : [],
      chqIds.length ? tx.cheque.findMany({ where: { id: { in: chqIds } }, select: { id: true, serialNo: true, instrument: true } }) : [],
      staffIds.length ? tx.staffLedgerEntry.findMany({ where: { id: { in: staffIds } }, select: { id: true, entryDate: true, membership: { select: { user: { select: { fullName: true } } } } } }) : [],
    ]);
    // k5-finans A13: personel ödemesine eşlenen satırda kişi ve ödeme günü.
    const sn = new Map(staff.map((s) => [s.id, `${dayOf(s.entryDate)} · ${s.membership.user.fullName}`]));
    const pn = new Map(parties.map((p) => [p.id, p.name]));
    const dn = new Map(docs.map((d) => [d.id, d.documentNo]));
    const en = new Map(exps.map((e) => [e.id, `${dayOf(e.businessDate)} · ${e.category.name}`]));
    const cn = new Map(chqs.map((c) => [c.id, `${INSTRUMENT_LABEL[c.instrument as Instrument]} ${c.serialNo}`]));
    const suggestions = new Map<string, Suggestion[]>();
    if (withSuggestions) {
      const byBusiness = new Map<string, LineRow[]>();
      for (const l of lines) {
        if (l.status !== 'OPEN') continue;
        const amount = tryOf(l);
        if (amount === null) continue;
        byBusiness.set(l.businessId, [...(byBusiness.get(l.businessId) ?? []), { ...l, amount }]);
      }
      for (const [businessId, ls] of byBusiness) {
        const ctx = await this.context(tx, businessId, ls);
        for (const l of ls) suggestions.set(l.id, suggestFor(this.facts(l), ctx));
      }
    }
    return lines.map((l) => {
      const b = bank.get(l.bankAccountId);
      return {
        id: l.id,
        bankAccountId: l.bankAccountId,
        bankAccountName: b?.name ?? '',
        branchId: b?.branchId ?? '',
        date: dayOf(l.txnDate),
        description: l.description,
        amount: l.amount,
        currency: b?.currency ?? 'TRY',
        /** TL karşılığı (döviz hesabında eşlenmişse eşleme kuruyla, değilse hesabın güncel kuruyla). */
        amountTry: l.fxRate !== null ? Math.round(l.amount * Number(l.fxRate)) : tryOf(l),
        fxRate: l.fxRate === null ? null : Number(l.fxRate),
        balance: l.balance,
        counterpartyIban: l.counterpartyIban,
        counterpartyName: l.counterpartyName,
        reference: l.reference,
        status: l.status as 'OPEN' | 'MATCHED' | 'IGNORED',
        match:
          l.status === 'OPEN'
            ? null
            : {
                kind: (l.matchKind ?? 'IGNORED') as 'PARTY' | 'EXPENSE' | 'CHEQUE' | 'STAFF' | 'IGNORED',
                partyId: l.partyId,
                partyName: l.partyId ? (pn.get(l.partyId) ?? null) : null,
                documentId: l.documentId,
                documentNo: l.documentId ? (dn.get(l.documentId) ?? null) : null,
                expenseId: l.expenseId,
                expenseLabel: l.expenseId ? (en.get(l.expenseId) ?? null) : null,
                expenseCreated: l.expenseCreated,
                chequeId: l.chequeId,
                chequeLabel: l.chequeId ? (cn.get(l.chequeId) ?? null) : null,
                staffEntryId: l.staffEntryId,
                staffLabel: l.staffEntryId ? (sn.get(l.staffEntryId) ?? null) : null,
                note: l.matchNote,
                byName: l.matchedByName ?? '',
                at: (l.matchedAt ?? l.createdAt).toISOString(),
              },
        suggestions: (suggestions.get(l.id) ?? []).map((s) => ({ ...s, reasons: s.reasons.map((r) => replyText(r)) })),
      };
    });
  }

  private async lineWhere(tx: Tx, access: Access, q: BankLineQueryDto): Promise<Prisma.BankStatementLineWhereInput> {
    const scope = await ledgerScope(tx, access, TREASURY_READERS, q.businessId ? { businessId: q.businessId } : {});
    if (q.bankAccountId) await this.loadAccount(tx, access, q.bankAccountId, TREASURY_READERS);
    const banks = await tx.bankAccount.findMany({ where: { businessId: { in: scope.businessIds }, branchId: { in: scope.branchIds } }, select: { id: true } });
    const text = clean(q.q);
    const asAmount = text && /^-?[\d.,]+$/.test(text) ? Math.round(Number(text.replace(/\./g, '').replace(',', '.')) * 100) : null;
    return {
      bankAccountId: q.bankAccountId ? q.bankAccountId : { in: banks.map((b) => b.id) },
      ...(q.status && q.status !== 'ALL' ? { status: q.status } : {}),
      ...(q.direction === 'IN' ? { amount: { gt: 0 } } : q.direction === 'OUT' ? { amount: { lt: 0 } } : {}),
      ...(q.from || q.to ? { txnDate: { ...(q.from ? { gte: dbDate(q.from) } : {}), ...(q.to ? { lte: dbDate(q.to) } : {}) } } : {}),
      ...(text
        ? {
            OR: [
              trContains('description', text),
              trContains('counterpartyName', text),
              { counterpartyIban: { contains: escapeLike(text.replace(/\s/g, '').toUpperCase()) } },
              trContains('reference', text),
              ...(asAmount && Number.isFinite(asAmount) ? [{ amount: { in: [Math.abs(asAmount), -Math.abs(asAmount)] } }] : []),
            ],
          }
        : {}),
    };
  }

  listLines(access: Access, q: BankLineQueryDto) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const where = await this.lineWhere(tx, access, q);
      const [rows, inflow, outflow, byStatus] = await Promise.all([
        tx.bankStatementLine.findMany({ where, orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }], take: MAX_LINE_LIST + 1 }),
        tx.bankStatementLine.aggregate({ where: { AND: [where, { amount: { gt: 0 } }] }, _sum: { amount: true } }),
        tx.bankStatementLine.aggregate({ where: { AND: [where, { amount: { lt: 0 } }] }, _sum: { amount: true } }),
        tx.bankStatementLine.groupBy({ by: ['status'], where, _count: { _all: true } }),
      ]);
      const truncated = rows.length > MAX_LINE_LIST;
      const items = await this.lineViews(tx, access, rows.slice(0, MAX_LINE_LIST), true);
      const st = new Map(byStatus.map((s) => [s.status, s._count._all]));
      return {
        items,
        totals: {
          count: byStatus.reduce((a, s) => a + s._count._all, 0),
          inflow: inflow._sum.amount ?? 0,
          outflow: -(outflow._sum.amount ?? 0),
          open: st.get('OPEN') ?? 0,
          matched: st.get('MATCHED') ?? 0,
          ignored: st.get('IGNORED') ?? 0,
        },
        truncated,
      };
    });
  }

  async exportLines(access: Access, q: BankLineQueryDto, lang: Lang = 'tr') {
    requireAny(access, TREASURY_READERS);
    const items = await this.db.run(access, async (tx) => {
      const where = await this.lineWhere(tx, access, q);
      const rows = await tx.bankStatementLine.findMany({ where, orderBy: [{ txnDate: 'desc' }, { createdAt: 'desc' }], take: 20_000 });
      return this.lineViews(tx, access, rows, false);
    });
    const STATUS = { OPEN: t(lang, 'Eşlenmedi'), MATCHED: t(lang, 'Eşlendi'), IGNORED: t(lang, 'Yok sayıldı') } as const;
    return tableFile(
      q.format,
      `banka-hareketleri-${dayStr(this.now())}`,
      t(lang, 'Banka hareketleri'),
      [
        { header: t(lang, 'Hesap'), value: (r: (typeof items)[number]) => r.bankAccountName, width: 20 },
        { header: t(lang, 'Tarih'), value: (r) => r.date, width: 12 },
        { header: t(lang, 'Açıklama'), value: (r) => r.description, width: 48 },
        { header: t(lang, 'Karşı taraf'), value: (r) => r.counterpartyName ?? '', width: 24 },
        { header: t(lang, 'Karşı IBAN'), value: (r) => r.counterpartyIban ?? '', width: 30 },
        { header: t(lang, 'Giriş (TL)'), value: (r) => (r.amount > 0 ? tl(r.amount) : null), width: 14 },
        { header: t(lang, 'Çıkış (TL)'), value: (r) => (r.amount < 0 ? tl(-r.amount) : null), width: 14 },
        { header: t(lang, 'Bakiye (TL)'), value: (r) => (r.balance == null ? null : tl(r.balance)), width: 14 },
        { header: t(lang, 'Durum'), value: (r) => STATUS[r.status], width: 12 },
        { header: t(lang, 'Eşleşen'), value: (r) => r.match?.partyName ?? r.match?.expenseLabel ?? r.match?.chequeLabel ?? '', width: 24 },
        { header: t(lang, 'Belge'), value: (r) => r.match?.documentNo ?? '', width: 20 },
        { header: t(lang, 'Not'), value: (r) => r.match?.note ?? '', width: 24 },
      ],
      items,
      { rows: items.length, bankAccountId: q.bankAccountId ?? null },
    );
  }

  // -------------------------------------------------------------------------
  // Eşleme
  // -------------------------------------------------------------------------

  private async loadLine(tx: Tx, access: Access, id: string, perms: readonly string[]) {
    const line = await tx.bankStatementLine.findUnique({ where: { id } });
    if (!line) throw new NotFoundException('Ekstre satırı bulunamadı.');
    const bank = await tx.bankAccount.findUniqueOrThrow({ where: { id: line.bankAccountId } });
    const ref = { id: bank.branchId, businessId: bank.businessId };
    await coveredBranch(tx, access, bank.branchId, TREASURY_READERS);
    if (!perms.some((p) => access.coversBranch(p, ref))) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
    return { line, bank };
  }

  private async rememberIban(tx: Tx, access: Access, line: LineRow, partyId: string, actor: string) {
    const iban = line.counterpartyIban ?? ibansIn(line.description)[0] ?? null;
    if (!iban) return;
    await tx.knownIban.upsert({
      where: { businessId_iban: { businessId: line.businessId, iban } },
      create: { accountId: access.accountId, businessId: line.businessId, iban, partyId, label: line.counterpartyName, createdById: access.membershipId, createdByName: actor },
      update: { partyId },
    });
  }

  /** Eşlemeyi uygular; çağıranın işlemi içinde. */
  private async applyMatch(tx: Tx, access: Access, line: LineRow, bank: { id: string; name: string; branchId: string; businessId: string }, dto: MatchLineDto, source: string) {
    if (line.status !== 'OPEN') throw new ConflictException('Satır zaten eşlenmiş ya da yok sayılmış.');
    const actor = await actorName(tx, access);
    // s-finans: döviz hesabında cari belgesi, gider ve çek TL'dir: satır hesabın güncel kuruyla çevrilir ve kur satıra yazılır.
    const fx = await tx.bankAccount.findUniqueOrThrow({ where: { id: bank.id }, select: { currency: true, fxRate: true } });
    const rate = fx.fxRate === null ? null : Number(fx.fxRate);
    const converted = toTry(Math.abs(line.amount), fx.currency, rate);
    if (converted === null) throw new BadRequestException(tmsg('Bu hesap {currency}: eşlemeden önce banka hesabına güncel kuru girin.', { currency: fx.currency }));
    const abs = converted;
    const fxNote = fx.currency === 'TRY' ? '' : ` (${fxText(Math.abs(line.amount), fx.currency)} × ${rateText(rate!)})`;
    const incoming = line.amount > 0;
    const date = dayOf(line.txnDate);
    const note = clean(dto.note ?? null);
    const data: Prisma.BankStatementLineUncheckedUpdateManyInput = { status: 'MATCHED', matchKind: dto.kind, matchNote: note, matchedById: access.membershipId, matchedByName: actor, matchedAt: this.now(), fxRate: fx.currency === 'TRY' ? null : rate };
    let summary = '';
    if (dto.kind === 'PARTY') {
      const party = await tx.ledgerParty.findFirst({ where: { id: dto.partyId, businessId: line.businessId } });
      if (!party) throw new BadRequestException('Cari bu işletmede bulunamadı.');
      if (party.archivedAt) throw new ConflictException(tmsg('{name} arşivde.', { name: party.name }));
      if (incoming && !party.isCustomer) throw new BadRequestException('Giriş satırı yalnız müşteri carisine tahsilat olarak eşlenir.');
      if (!incoming && !party.isSupplier) throw new BadRequestException('Çıkış satırı yalnız tedarikçi carisine ödeme olarak eşlenir.');
      const doc = await this.docs.create(tx, access, {
        kind: incoming ? 'COLLECTION' : 'PAYMENT',
        branchId: bank.branchId,
        businessId: bank.businessId,
        partyId: party.id,
        partyName: party.name,
        amount: abs,
        date,
        description: `${bank.name}: ${line.description}${fxNote}`,
        invoiceIds: dto.invoiceIds,
        prefix: 'BNK',
        actor,
      });
      data.partyId = party.id;
      data.documentId = doc.id;
      if (dto.rememberIban) await this.rememberIban(tx, access, line, party.id, actor);
      summary = `${party.name} carisine ${tlText(abs)}${fxNote} ${incoming ? 'tahsilat' : 'ödeme'} (${doc.documentNo})`;
    } else if (dto.kind === 'EXPENSE') {
      if (incoming) throw new BadRequestException('Giriş satırı gidere eşlenmez.');
      const exp = await tx.expense.findFirst({ where: { id: dto.expenseId, businessId: line.businessId, deletedAt: null } });
      if (!exp) throw new BadRequestException('Gider kaydı bulunamadı.');
      if (exp.amount !== abs) throw new BadRequestException(tmsg('Gider tutarı ({amount}) satır tutarına ({line}) eşit değil.', { amount: tlText(exp.amount), line: tlText(abs) }));
      if (await tx.bankStatementLine.findFirst({ where: { expenseId: exp.id }, select: { id: true } })) throw new ConflictException('Bu gider başka bir ekstre satırına eşlenmiş.');
      data.expenseId = exp.id;
      summary = `gider kaydı ${dayOf(exp.businessDate)} (${tlText(exp.amount)})`;
    } else if (dto.kind === 'STAFF') {
      // k5-finans A13: havale ile yapılan personel ödemesi. Yeni hareket yazılmaz;
      // ekstre satırı ödemeye bağlanır (çift kayıt olmaz).
      if (incoming) throw new BadRequestException('Giriş satırı personel ödemesine eşlenmez.');
      if (!access.has('PAYROLL_VIEW')) throw new ForbiddenException('Personel ödemesine eşlemek için personel ödemelerini görme yetkisi gerekir.');
      const entry = await tx.staffLedgerEntry.findUnique({ where: { id: dto.staffEntryId }, include: { membership: { include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } } } } });
      if (!entry || entry.deletedAt) throw new BadRequestException('Personel ödemesi bulunamadı.');
      if (!coversPerson(access, 'PAYROLL_VIEW', expandUnits(entry.membership.units, await activeBranches(tx)))) throw new ForbiddenException('Bu kişinin ödemelerini görme yetkiniz yok.');
      if (entry.kind !== 'PAYMENT') throw new BadRequestException('Yalnız ödeme kaydı eşlenir (hak ediş değil).');
      if (entry.method !== null && entry.method !== 'BANK_TRANSFER') throw new BadRequestException('Bu ödeme havale / EFT ile yapılmamış.');
      if (entry.bankAccountId && entry.bankAccountId !== bank.id) throw new BadRequestException('Bu ödeme başka bir banka hesabından yapılmış.');
      if (entry.amount !== abs) throw new BadRequestException(tmsg('Ödeme tutarı ({amount}) satır tutarına ({line}) eşit değil.', { amount: tlText(entry.amount), line: tlText(abs) }));
      if (await tx.bankStatementLine.findFirst({ where: { staffEntryId: entry.id, status: 'MATCHED' }, select: { id: true } })) throw new ConflictException('Bu personel ödemesi başka bir ekstre satırına eşlenmiş.');
      if (entry.bankAccountId !== bank.id || entry.method !== 'BANK_TRANSFER') {
        await tx.staffLedgerEntry.update({ where: { id: entry.id }, data: { bankAccountId: bank.id, method: 'BANK_TRANSFER', updatedById: access.membershipId, updatedByName: actor } });
      }
      data.staffEntryId = entry.id;
      summary = `personel ödemesi ${dayOf(entry.entryDate)} · ${entry.membership.user.fullName} (${tlText(entry.amount)})`;
    } else {
      const chq = await tx.cheque.findFirst({ where: { id: dto.chequeId, businessId: line.businessId } });
      if (!chq) throw new BadRequestException('Çek ya da senet bulunamadı.');
      if (chq.amount !== abs) throw new BadRequestException(tmsg('Çek tutarı ({amount}) satır tutarına ({line}) eşit değil.', { amount: tlText(chq.amount), line: tlText(abs) }));
      if (incoming !== (chq.direction === 'RECEIVED')) throw new BadRequestException(incoming ? 'Giriş satırı yalnız alınan çeke eşlenir.' : 'Çıkış satırı yalnız verilen çeke eşlenir.');
      await this.cheques.applyTransition(tx, access, chq, incoming ? 'COLLECTED' : 'PAID', { bankAccountId: bank.id, date, today: date, note: null, source: `Banka: ${bank.name}` });
      data.chequeId = chq.id;
      data.partyId = chq.partyId;
      summary = `${INSTRUMENT_LABEL[chq.instrument as Instrument]} ${chq.serialNo} ${incoming ? 'tahsil edildi' : 'ödendi'}`;
    }
    const moved = await tx.bankStatementLine.updateMany({ where: { id: line.id, status: 'OPEN' }, data });
    if (!moved.count) throw new ConflictException('Satır bu arada değişti; sayfayı yenileyin.');
    await audit(tx, access, {
      action: 'bank.line_matched',
      entityType: 'BANK_LINE',
      entityId: line.id,
      meta: { bankAccount: bank.name, date, amount: line.amount, description: line.description.slice(0, 120), kind: dto.kind, summary, note, source },
    });
  }

  private permsFor(kind: string) {
    return kind === 'EXPENSE' || kind === 'STAFF' ? ['FINANCE_MANAGE', 'INVOICE_APPROVE'] : ['INVOICE_APPROVE'];
  }

  match(access: Access, id: string, dto: MatchLineDto) {
    requireAny(access, dto.kind === 'EXPENSE' || dto.kind === 'STAFF' ? ['FINANCE_MANAGE', 'INVOICE_APPROVE'] : ['INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const { line, bank } = await this.loadLine(tx, access, id, this.permsFor(dto.kind));
      await this.applyMatch(tx, access, line, bank, dto, 'MANUAL');
      return (await this.lineViews(tx, access, [await tx.bankStatementLine.findUniqueOrThrow({ where: { id } })], false))[0];
    });
  }

  /**
   * s-finans: eşleşmeyen çıkış satırından gider kaydı açar ve satırı bu gidere eşlenmiş sayar.
   * Gider banka havalesiyle ödenmiş yazılır; döviz hesabında hesabın güncel kuruyla TL'ye çevrilir.
   * Eşleme geri alınırsa bu yolla açılan gider de silinir (silinme izi kalır).
   */
  createExpense(access: Access, id: string, dto: LineExpenseDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { line, bank } = await this.loadLine(tx, access, id, ['FINANCE_MANAGE']);
      if (line.status !== 'OPEN') throw new ConflictException('Satır zaten eşlenmiş ya da yok sayılmış.');
      if (line.amount >= 0) throw new BadRequestException('Yalnız çıkış satırından gider açılır.');
      const branch = await coveredBranch(tx, access, dto.branchId ?? bank.branchId, ['FINANCE_MANAGE'], { active: true });
      if (branch.businessId !== bank.businessId) throw new BadRequestException('Gider, banka hesabının işletmesindeki bir şubeye yazılır.');
      const rate = bank.fxRate === null ? null : Number(bank.fxRate);
      const amount = toTry(-line.amount, bank.currency, rate);
      if (amount === null) throw new BadRequestException(tmsg('Bu hesap {currency}: gider açmadan önce banka hesabına güncel kuru girin.', { currency: bank.currency }));
      const day = dayOf(line.txnDate);
      await assertPeriodOpen(tx, branch.businessId, day);
      await ensureCategories(tx, access.accountId, branch.businessId);
      const category = await tx.expenseCategory.findFirst({ where: { id: dto.categoryId, businessId: branch.businessId } });
      if (!category) throw new BadRequestException('Kategori bu işletmeye ait değil.');
      if (category.archivedAt) throw new BadRequestException('Arşivlenmiş kategoriye gider yazılamaz.');
      const actor = await actorName(tx, access);
      const fxNote = bank.currency === 'TRY' ? '' : ` (${fxText(-line.amount, bank.currency)} × ${rateText(rate!)})`;
      const description = (clean(dto.description ?? null) ?? `${bank.name}: ${line.description}`).slice(0, 280) + fxNote;
      const exp = await tx.expense.create({
        data: {
          accountId: access.accountId,
          businessId: branch.businessId,
          branchId: branch.id,
          categoryId: category.id,
          businessDate: dbDate(day),
          description,
          amount,
          paymentMethod: 'BANK_TRANSFER',
          supplierName: clean(dto.supplierName ?? null) ?? line.counterpartyName ?? null,
          source: 'MANUAL',
          createdById: access.membershipId,
          createdByName: actor,
        },
      });
      await audit(tx, access, { action: 'finance.expense_created', entityType: 'EXPENSE', entityId: exp.id, meta: { branchName: branch.name, businessDate: day, category: category.name, amount, paymentMethod: 'BANK_TRANSFER', source: 'BANK_LINE' } });
      const note = clean(dto.note ?? null);
      const moved = await tx.bankStatementLine.updateMany({
        where: { id: line.id, status: 'OPEN' },
        data: { status: 'MATCHED', matchKind: 'EXPENSE', expenseId: exp.id, expenseCreated: true, matchNote: note, fxRate: bank.currency === 'TRY' ? null : rate, matchedById: access.membershipId, matchedByName: actor, matchedAt: this.now() },
      });
      if (!moved.count) throw new ConflictException('Satır bu arada değişti; sayfayı yenileyin.');
      await audit(tx, access, {
        action: 'bank.line_expense_created',
        entityType: 'BANK_LINE',
        entityId: line.id,
        meta: { bankAccount: bank.name, date: day, amount: line.amount, amountTry: amount, expenseId: exp.id, category: category.name, branchName: branch.name, note },
      });
      return (await this.lineViews(tx, access, [await tx.bankStatementLine.findUniqueOrThrow({ where: { id } })], false))[0];
    });
  }

  ignore(access: Access, id: string, note: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const { line, bank } = await this.loadLine(tx, access, id, ['FINANCE_MANAGE']);
      if (line.status !== 'OPEN') throw new ConflictException('Yalnız eşlenmemiş satır yok sayılır.');
      const actor = await actorName(tx, access);
      const text = clean(note) as string;
      await tx.bankStatementLine.update({ where: { id }, data: { status: 'IGNORED', matchKind: 'IGNORED', matchNote: text, matchedById: access.membershipId, matchedByName: actor, matchedAt: this.now() } });
      await audit(tx, access, { action: 'bank.line_ignored', entityType: 'BANK_LINE', entityId: id, meta: { bankAccount: bank.name, date: dayOf(line.txnDate), amount: line.amount, note: text } });
      return (await this.lineViews(tx, access, [await tx.bankStatementLine.findUniqueOrThrow({ where: { id } })], true))[0];
    });
  }

  unmatch(access: Access, id: string, reasonRaw: string) {
    requireAny(access, ['FINANCE_MANAGE', 'INVOICE_APPROVE']);
    return this.db.run(access, async (tx) => {
      const pre = await tx.bankStatementLine.findUnique({ where: { id }, select: { matchKind: true } });
      const perms = pre?.matchKind === 'IGNORED' ? ['FINANCE_MANAGE', 'INVOICE_APPROVE'] : this.permsFor(pre?.matchKind ?? 'PARTY');
      const { line, bank } = await this.loadLine(tx, access, id, perms);
      if (line.status === 'OPEN') throw new ConflictException('Satır zaten eşlenmemiş.');
      const reason = clean(reasonRaw) as string;
      const actor = await actorName(tx, access);
      let effect: string | null = null;
      if (line.documentId) effect = await this.docs.cancel(tx, access, line.documentId, `Banka eşlemesi geri alındı: ${reason}`, actor);
      if (line.chequeId) await this.cheques.undoSettlement(tx, access, line.chequeId, reason);
      if (line.expenseId && line.expenseCreated) {
        if (!access.coversBranch('FINANCE_MANAGE', { id: bank.branchId, businessId: bank.businessId })) throw new ForbiddenException('Satırdan açılan gideri silmek için gider yönetme yetkisi gerekir.');
        // s-finans: satırdan açılan gider eşlemeyle birlikte silinir (kayıt kalır, raporlara girmez).
        const exp = await tx.expense.findUnique({ where: { id: line.expenseId }, select: { id: true, accountId: true, branchId: true, businessId: true, businessDate: true, deletedAt: true, amount: true, paymentMethod: true } });
        if (exp && !exp.deletedAt) {
          await assertPeriodOpen(tx, exp.businessId, dayOf(exp.businessDate));
          if (exp.paymentMethod === 'CASH_REGISTER') await assertExpenseTillOpen(tx, exp);
          await tx.expense.update({ where: { id: line.expenseId }, data: { deletedAt: this.now(), deletedById: access.membershipId, deletedByName: actor } });
          await audit(tx, access, { action: 'finance.expense_deleted', entityType: 'EXPENSE', entityId: line.expenseId, meta: { businessDate: dayOf(exp.businessDate), amount: exp.amount, reason: `Banka eşlemesi geri alındı: ${reason}` } });
          effect = 'Satırdan açılan gider silindi.';
        }
      }
      await tx.bankStatementLine.update({
        where: { id },
        data: { status: 'OPEN', matchKind: null, partyId: null, documentId: null, expenseId: null, chequeId: null, staffEntryId: null, matchNote: null, matchedById: null, matchedByName: null, matchedAt: null, fxRate: null, expenseCreated: false },
      });
      await audit(tx, access, { action: 'bank.line_unmatched', entityType: 'BANK_LINE', entityId: id, meta: { bankAccount: bank.name, date: dayOf(line.txnDate), amount: line.amount, kind: line.matchKind, reason, effect } });
      return (await this.lineViews(tx, access, [await tx.bankStatementLine.findUniqueOrThrow({ where: { id } })], true))[0];
    });
  }

  /**
   * Toplu onay: her satırın en iyi önerisi yüksek güvenliyse uygulanır.
   * Her satır kendi işleminde çalışır: biri hata verirse ötekiler etkilenmez.
   */
  async confirm(access: Access, dto: ConfirmLinesDto) {
    requireAny(access, ['INVOICE_APPROVE', 'FINANCE_MANAGE']);
    const ids = [...new Set(dto.lineIds)];
    const plan = await this.db.run(access, async (tx) => {
      const lines = await tx.bankStatementLine.findMany({ where: { id: { in: ids } } });
      const views = await this.lineViews(tx, access, lines, true);
      return views.map((v) => ({ id: v.id, status: v.status, best: autoConfirmable(v.suggestions) }));
    });
    const skipped: { lineId: string; reason: string }[] = [];
    let confirmed = 0;
    const found = new Set(plan.map((p) => p.id));
    for (const id of ids) if (!found.has(id)) skipped.push({ lineId: id, reason: replyText('Satır bulunamadı.') });
    for (const p of plan) {
      if (p.status !== 'OPEN') {
        skipped.push({ lineId: p.id, reason: replyText('Satır zaten eşlenmiş ya da yok sayılmış.') });
        continue;
      }
      if (!p.best) {
        skipped.push({ lineId: p.id, reason: replyText('Güçlü bir öneri yok; elle eşleyin.') });
        continue;
      }
      const s = p.best;
      const dto2: MatchLineDto =
        s.kind === 'PARTY'
          ? { kind: 'PARTY', partyId: s.partyId, invoiceIds: s.invoiceId ? [s.invoiceId] : undefined, rememberIban: dto.rememberIban ?? false }
          : s.kind === 'EXPENSE'
            ? { kind: 'EXPENSE', expenseId: s.expenseId }
            : { kind: 'CHEQUE', chequeId: s.chequeId };
      try {
        await this.db.run(access, async (tx) => {
          const { line, bank } = await this.loadLine(tx, access, p.id, this.permsFor(s.kind));
          await this.applyMatch(tx, access, line, bank, dto2, 'BULK');
        });
        confirmed += 1;
      } catch (e) {
        skipped.push({ lineId: p.id, reason: replyText((e as Error).message) });
      }
    }
    return { confirmed, skipped };
  }

  // -------------------------------------------------------------------------
  // Bilinen IBAN
  // -------------------------------------------------------------------------

  listKnown(access: Access, businessId?: string) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, TREASURY_READERS, businessId ? { businessId } : {});
      const rows = await tx.knownIban.findMany({ where: { businessId: { in: scope.businessIds } }, orderBy: { createdAt: 'desc' }, take: 2000 });
      const parties = rows.length ? await tx.ledgerParty.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.partyId))] } }, select: { id: true, name: true } }) : [];
      const pn = new Map(parties.map((p) => [p.id, p.name]));
      const manage = new Map<string, boolean>();
      for (const b of scope.businessIds) manage.set(b, await coversAnyBranch(tx, access, b, ['FINANCE_MANAGE']));
      return rows.map((r) => ({ id: r.id, businessId: r.businessId, iban: r.iban, partyId: r.partyId, partyName: pn.get(r.partyId) ?? '', label: r.label, createdByName: r.createdByName, createdAt: r.createdAt.toISOString(), canManage: !!manage.get(r.businessId) }));
    });
  }

  saveKnown(access: Access, dto: KnownIbanDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      // Satır güvenliği altında başka hesabın işletmesi görünmez: önce varlığı denetlenir.
      if (!(await tx.business.findUnique({ where: { id: dto.businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
      if (!(await coversAnyBranch(tx, access, dto.businessId, ['FINANCE_MANAGE']))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
      const iban = this.ibanOf(dto.iban) as string;
      const party = await tx.ledgerParty.findFirst({ where: { id: dto.partyId, businessId: dto.businessId } });
      if (!party) throw new BadRequestException('Cari bu işletmede bulunamadı.');
      const actor = await actorName(tx, access);
      const row = await tx.knownIban.upsert({
        where: { businessId_iban: { businessId: dto.businessId, iban } },
        create: { accountId: access.accountId, businessId: dto.businessId, iban, partyId: party.id, label: clean(dto.label ?? null), createdById: access.membershipId, createdByName: actor },
        update: { partyId: party.id, label: clean(dto.label ?? null) },
      });
      await audit(tx, access, { action: 'bank.known_iban_saved', entityType: 'KNOWN_IBAN', entityId: row.id, meta: { iban, partyName: party.name } });
      return { id: row.id, businessId: row.businessId, iban, partyId: party.id, partyName: party.name, label: row.label, createdByName: row.createdByName, createdAt: row.createdAt.toISOString(), canManage: true };
    });
  }

  removeKnown(access: Access, id: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const row = await tx.knownIban.findUnique({ where: { id } });
      if (!row) throw new NotFoundException('Kayıt bulunamadı.');
      if (!(await coversAnyBranch(tx, access, row.businessId, ['FINANCE_MANAGE']))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
      await tx.knownIban.delete({ where: { id } });
      await audit(tx, access, { action: 'bank.known_iban_removed', entityType: 'KNOWN_IBAN', entityId: id, meta: { iban: row.iban } });
    });
  }
}
