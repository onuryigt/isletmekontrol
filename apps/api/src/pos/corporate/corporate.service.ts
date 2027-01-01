/**
 * Anlaşmalı şirketler (panel): şirket kartı, çalışan kartı, aylık kullanım
 * özeti ve ay sonu ekstresi. Şirket bir satış ekranı carisine bağlıdır; borç
 * cari hareketinde, kullanım `corporate_meal_usages` satırlarındadır.
 *
 * Görmek: cari okuma izinlerinden biri (FINANCE_VIEW, INVOICE_*); düzenlemek:
 * cari kart yazma izinleri (INVOICE_CREATE, FINANCE_MANAGE). FINANCE modülü
 * kapalıysa 403 MODULE_DISABLED. Kullanım satırları görülen şubelerle sınırlı.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { type CorporateCompany, type CorporateEmployee, Prisma } from '@prisma/client';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import type { Lang } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { actorName, requireAny } from '../../finance/finance-common';
import { assertTaxId, coversAnyBranch, LEDGER_READERS, LedgerFile, ledgerScope, nameKey, PARTY_WRITERS } from '../../finance/ledger-common';
import { fileSlug, PDF_MIME, pdfDate, pdfMoney, PdfReport } from '../../pdf/pdf';
import { csvCell } from '../../reports/csv';
import { buildXlsx, type XlsxCell } from '../../timesheet/xlsx';
import { accountBalances, accountsEnabled } from '../accounts';
import type { StaffCtx } from '../pos-auth.service';
import { assertTicketsVisible } from '../ticket-visibility';
import { assertUsable, businessDayOf, resolveEmployee, usageRows, usageState, type UsageRow } from './corporate-db';
import { corporateTrends } from './corporate-trend';
import { addMonths, companyShareCap, contractCovers, corporateCheck, dayIn, dbDay, employeeLimitOf, type EmployeeRole, fillPercent, isValidCode, monthBounds, monthIn, monthsBetween, normalizeCode, remainingOf, type SubsidyType } from './corporate';
import type { CompanyFieldsDto, CompanyListQueryDto, CreateCompanyDto, CreateEmployeeDto, EmployeeDto, LookupDto, StatementQueryDto, TrendQueryDto, UsageQueryDto } from './corporate.dto';
import { escapeLike, trContains } from '../../db/tr-search';

const tlNum = (k: number) => k / 100;
const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const MAX_EMPLOYEES = 5000;

export type ContractState = 'ACTIVE' | 'NOT_STARTED' | 'EXPIRED' | 'PASSIVE';

export function contractState(c: { active: boolean; contractStart: string | null; contractEnd: string | null }, today: string): ContractState {
  if (!c.active) return 'PASSIVE';
  if (c.contractStart && today < c.contractStart) return 'NOT_STARTED';
  if (!contractCovers(c, today)) return 'EXPIRED';
  return 'ACTIVE';
}

@Injectable()
export class CorporateService {
  constructor(private readonly db: PrismaService) {}

  // ---------------------------------------------------------------- yardımcılar

  private async timezoneOf(tx: Tx, businessId: string) {
    const b = await tx.business.findUnique({ where: { id: businessId }, select: { timezone: true } });
    return b?.timezone || 'Europe/Istanbul';
  }

  private async canManage(tx: Tx, access: Access, businessId: string) {
    return coversAnyBranch(tx, access, businessId, PARTY_WRITERS);
  }

  private async mustManage(tx: Tx, access: Access, businessId: string) {
    if (!(await this.canManage(tx, access, businessId))) throw new ForbiddenException('Anlaşmalı şirketleri düzenleme yetkiniz yok.');
  }

  private async loadCompany(tx: Tx, access: Access, id: string) {
    const c = await tx.corporateCompany.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Anlaşmalı şirket bulunamadı.');
    if (!(await coversAnyBranch(tx, access, c.businessId, LEDGER_READERS))) throw new ForbiddenException('Bu şirket yetki alanınızda değil.');
    return c;
  }

  private companyView(c: CorporateCompany, extra: { partyName: string | null; balance: number; today: string; used: number; employees: number; activeEmployees: number; meals: number }) {
    const contractStart = c.contractStart ? dbDay(c.contractStart) : null;
    const contractEnd = c.contractEnd ? dbDay(c.contractEnd) : null;
    return {
      id: c.id,
      businessId: c.businessId,
      partyId: c.partyId,
      partyName: extra.partyName,
      title: c.title,
      taxId: c.taxId,
      taxOffice: c.taxOffice,
      contactName: c.contactName,
      contactPhone: c.contactPhone,
      contactEmail: c.contactEmail,
      contractStart,
      contractEnd,
      contractState: contractState({ active: c.active, contractStart, contractEnd }, extra.today),
      monthlyLimit: c.monthlyLimit,
      employeeMonthlyLimit: c.employeeMonthlyLimit,
      dailyMealLimit: c.dailyMealLimit,
      subsidyType: c.subsidyType as SubsidyType,
      subsidyValue: c.subsidyValue,
      maxPerMeal: c.maxPerMeal,
      maxEmployees: c.maxEmployees,
      earnPoints: c.earnPoints,
      overLimit: c.overLimit,
      active: c.active,
      note: c.note,
      /** Cari bakiye (eksi: şirketin borcu). */
      balance: extra.balance,
      used: extra.used,
      remaining: remainingOf(extra.used, c.monthlyLimit),
      fill: fillPercent(extra.used, c.monthlyLimit),
      meals: extra.meals,
      employees: extra.employees,
      activeEmployees: extra.activeEmployees,
    };
  }

  /** Görülen şubelerin kullanımı (şubesiz satırlar da). */
  private scoped(rows: UsageRow[], branchIds: string[]) {
    const set = new Set(branchIds);
    return rows.filter((r) => !r.branchId || set.has(r.branchId));
  }

  private fields(dto: CompanyFieldsDto, currentTaxId: string | null = null): Prisma.CorporateCompanyUncheckedUpdateInput {
    const out: Prisma.CorporateCompanyUncheckedUpdateInput = {};
    if (dto.title !== undefined) out.title = dto.title.replace(/\s+/g, ' ');
    if (dto.taxId !== undefined) {
      out.taxId = dto.taxId || null;
      assertTaxId(out.taxId, currentTaxId);
    }
    if (dto.taxOffice !== undefined) out.taxOffice = dto.taxOffice || null;
    if (dto.contactName !== undefined) out.contactName = dto.contactName || null;
    if (dto.contactPhone !== undefined) out.contactPhone = dto.contactPhone || null;
    if (dto.contactEmail !== undefined) out.contactEmail = dto.contactEmail?.trim().toLowerCase() || null;
    if (dto.contractStart !== undefined) out.contractStart = dto.contractStart ? dbDate(dto.contractStart) : null;
    if (dto.contractEnd !== undefined) out.contractEnd = dto.contractEnd ? dbDate(dto.contractEnd) : null;
    if (dto.monthlyLimit !== undefined) out.monthlyLimit = dto.monthlyLimit;
    if (dto.employeeMonthlyLimit !== undefined) out.employeeMonthlyLimit = dto.employeeMonthlyLimit;
    if (dto.dailyMealLimit !== undefined) out.dailyMealLimit = dto.dailyMealLimit;
    if (dto.subsidyType !== undefined) out.subsidyType = dto.subsidyType;
    if (dto.subsidyValue !== undefined) out.subsidyValue = dto.subsidyValue;
    if (dto.maxPerMeal !== undefined) out.maxPerMeal = dto.maxPerMeal;
    if (dto.maxEmployees !== undefined) out.maxEmployees = dto.maxEmployees;
    if (dto.earnPoints !== undefined) out.earnPoints = dto.earnPoints;
    if (dto.overLimit !== undefined) out.overLimit = dto.overLimit;
    if (dto.active !== undefined) out.active = dto.active;
    if (dto.note !== undefined) out.note = dto.note || null;
    return out;
  }

  private validate(merged: { contractStart: Date | null; contractEnd: Date | null; subsidyType: string; subsidyValue: number }) {
    if (merged.contractStart && merged.contractEnd && merged.contractEnd < merged.contractStart) throw new BadRequestException('Sözleşme bitişi başlangıçtan önce olamaz.');
    if (merged.subsidyType === 'PERCENT' && (merged.subsidyValue < 1 || merged.subsidyValue > 10_000)) throw new BadRequestException('Şirketin karşıladığı oran %0,01 ile %100 arasında olmalı.');
    if (merged.subsidyType === 'FIXED' && merged.subsidyValue < 1) throw new BadRequestException('Şirketin karşıladığı tutarı yazın.');
  }

  // ---------------------------------------------------------------- şirketler

  list(access: Access, q: CompanyListQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const businessId = q.businessId ?? scope.businessIds[0];
      if (!businessId) return { month: null, items: [], canManage: false, accountsEnabled: false };
      const tz = await this.timezoneOf(tx, businessId);
      const today = dayIn(new Date(), tz);
      const month = q.month ?? today.slice(0, 7);
      const term = q.q?.trim();
      const status = q.status ?? 'all';
      const companies = await tx.corporateCompany.findMany({
        where: {
          businessId,
          ...(status === 'active' ? { active: true } : status === 'passive' ? { active: false } : {}),
          ...(term ? { OR: [trContains('title', term), { taxId: { contains: escapeLike(term) } }, trContains('contactName', term)] } : {}),
        },
        orderBy: [{ active: 'desc' }, { title: 'asc' }],
        take: 500,
      });
      const ids = companies.map((c) => c.id);
      const [rows, employees, parties, balances] = await Promise.all([
        usageRows(tx, { companyId: { in: ids }, month }),
        tx.corporateEmployee.groupBy({ by: ['companyId', 'active'], where: { companyId: { in: ids } }, _count: { _all: true } }),
        tx.ledgerParty.findMany({ where: { id: { in: companies.map((c) => c.partyId) } }, select: { id: true, name: true } }),
        accountBalances(tx, companies.map((c) => c.partyId)),
      ]);
      const seen = this.scoped(rows, scope.branchIds);
      const partyName = new Map(parties.map((p) => [p.id, p.name]));
      const items = companies.map((c) => {
        const mine = seen.filter((r) => r.companyId === c.id);
        const emp = employees.filter((e) => e.companyId === c.id);
        return this.companyView(c, {
          partyName: partyName.get(c.partyId) ?? null,
          balance: balances.get(c.partyId) ?? 0,
          today,
          used: mine.reduce((a, r) => a + r.effective, 0),
          meals: new Set(mine.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size,
          employees: emp.reduce((a, e) => a + e._count._all, 0),
          activeEmployees: emp.filter((e) => e.active).reduce((a, e) => a + e._count._all, 0),
        });
      });
      return {
        month,
        businessId,
        items,
        totals: { used: items.reduce((a, i) => a + i.used, 0), companies: items.length, active: items.filter((i) => i.contractState === 'ACTIVE').length },
        canManage: await this.canManage(tx, access, businessId),
        accountsEnabled: await accountsEnabled(tx, businessId),
        /** Son dört hafta özeti sorulabilir. */
        trend: await this.seesAll(tx, businessId, scope.branchIds),
      };
    });
  }

  /** Çalışan başka şubede yiyor olabilir: özet yalnız bütün şubeleri görene verilir. */
  private async seesAll(tx: Tx, businessId: string, branchIds: string[]) {
    return (await tx.branch.count({ where: { businessId, id: { notIn: branchIds } } })) === 0;
  }

  /** Son dört haftada yemeği azalan ya da düzenli çalışanı gelmeyen geçerli anlaşmalar. */
  trend(access: Access, q: TrendQueryDto) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      if (!(await this.seesAll(tx, q.businessId, scope.branchIds))) throw new ForbiddenException('Bu özet için bütün şubeleri görme yetkisi gerekir.');
      const today = dayIn(new Date(), await this.timezoneOf(tx, q.businessId));
      const companies = (await tx.corporateCompany.findMany({ where: { businessId: q.businessId, active: true }, orderBy: { title: 'asc' }, take: 500 }))
        .filter((c) => contractState({ active: c.active, contractStart: c.contractStart && dbDay(c.contractStart), contractEnd: c.contractEnd && dbDay(c.contractEnd) }, today) === 'ACTIVE');
      const trends = await corporateTrends(tx, q.businessId, today, companies.map((c) => c.id));
      const items = companies.flatMap((c) => {
        const t = trends.of(c.id);
        return t ? [{ companyId: c.id, title: c.title, contactName: c.contactName, contactPhone: c.contactPhone, ...t }] : [];
      });
      const lost = (x: (typeof items)[number]) => x.before.amount - x.last.amount;
      return { from: trends.from, to: trends.to, days: trends.days, items: items.sort((a, b) => Number(b.falling) - Number(a.falling) || lost(b) - lost(a)) };
    }, { timeoutMs: 20_000 });
  }

  create(access: Access, dto: CreateCompanyDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId }, select: { id: true, archivedAt: true } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await this.mustManage(tx, access, dto.businessId);
      const by = await actorName(tx, access);
      const data = this.fields(dto);
      this.validate({ contractStart: (data.contractStart as Date | null) ?? null, contractEnd: (data.contractEnd as Date | null) ?? null, subsidyType: (data.subsidyType as string) ?? 'NONE', subsidyValue: (data.subsidyValue as number) ?? 0 });
      let partyId = dto.partyId;
      if (partyId) {
        const p = await tx.ledgerParty.findUnique({ where: { id: partyId } });
        if (!p || p.businessId !== dto.businessId) throw new NotFoundException('Cari kart bulunamadı.');
        if (p.archivedAt) throw new ConflictException('Cari kart arşivde.');
        if (await tx.posGiftCardGroup.count({ where: { partyId } })) throw new ConflictException({ statusCode: 409, code: 'GIFT_CARD_PARTY', message: tmsg('Bu cari kart bir hediye kartı grubuna ait. Hediye kartları ekranından yönetilir.') });
        const linked = await tx.corporateCompany.findUnique({ where: { partyId } });
        if (linked) throw new ConflictException({ statusCode: 409, code: 'CORPORATE_PARTY_IN_USE', message: 'Bu cari başka bir anlaşmalı şirkete bağlı.', companyId: linked.id });
        if (!p.posAccount || !p.allowNegative || !p.isCustomer) {
          // Kurumsal harcama cariye borç yazar: satış ekranında cari ve eksi bakiye açılır.
          await tx.ledgerParty.update({ where: { id: p.id }, data: { posAccount: true, allowNegative: true, isCustomer: true } });
          await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ledger.party_updated', entityType: 'LEDGER_PARTY', entityId: p.id, meta: { posAccount: true, allowNegative: true, via: 'CORPORATE' } });
        }
      } else {
        const name = dto.title.replace(/\s+/g, ' ');
        const others = await tx.ledgerParty.findMany({ where: { businessId: dto.businessId }, select: { id: true, name: true, taxId: true } });
        const same = others.find((o) => nameKey(o.name) === nameKey(name));
        if (same) throw new ConflictException({ statusCode: 409, code: 'PARTY_NAME_IN_USE', message: 'Bu adla bir cari kart var; şirketi o cariye bağlayın.', partyId: same.id });
        const taxClash = dto.taxId ? others.find((o) => o.taxId === dto.taxId) : undefined;
        if (taxClash) throw new ConflictException({ statusCode: 409, code: 'PARTY_TAX_ID_IN_USE', message: 'Bu vergi numarasıyla bir cari kart var; şirketi o cariye bağlayın.', partyId: taxClash.id });
        const party = await tx.ledgerParty.create({
          data: {
            accountId: access.accountId,
            businessId: dto.businessId,
            name,
            isCustomer: true,
            isSupplier: false,
            posAccount: true,
            allowNegative: true,
            contactName: dto.contactName || null,
            phone: dto.contactPhone || null,
            email: dto.contactEmail?.toLowerCase() || null,
            taxId: dto.taxId || null,
            taxOffice: dto.taxOffice || null,
            createdById: access.membershipId,
            createdByName: by,
          },
        });
        partyId = party.id;
        await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ledger.party_created', entityType: 'LEDGER_PARTY', entityId: party.id, meta: { name, isCustomer: true, posAccount: true, via: 'CORPORATE' } });
      }
      const row = await tx.corporateCompany.create({
        data: { ...(data as Prisma.CorporateCompanyUncheckedCreateInput), accountId: access.accountId, businessId: dto.businessId, partyId: partyId!, title: dto.title.replace(/\s+/g, ' '), createdByName: by },
      });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'corporate.company_saved', entityType: 'CORPORATE_COMPANY', entityId: row.id, meta: { created: true, title: row.title, partyId: row.partyId, monthlyLimit: row.monthlyLimit, employeeMonthlyLimit: row.employeeMonthlyLimit, subsidyType: row.subsidyType, overLimit: row.overLimit } });
      return { id: row.id, partyId: row.partyId };
    });
  }

  update(access: Access, id: string, dto: CompanyFieldsDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const c = await this.loadCompany(tx, access, id);
      await this.mustManage(tx, access, c.businessId);
      const data = this.fields(dto, c.taxId);
      const merged = { ...c, ...data } as CorporateCompany;
      this.validate(merged);
      const row = await tx.corporateCompany.update({ where: { id }, data });
      const changed = Object.keys(data).filter((k) => !['contactName', 'contactPhone', 'contactEmail', 'note'].includes(k));
      await audit(tx, { accountId: access.accountId, userId: access.userId }, {
        action: 'corporate.company_saved',
        entityType: 'CORPORATE_COMPANY',
        entityId: id,
        meta: { title: row.title, changed, before: Object.fromEntries(changed.map((k) => [k, (c as Record<string, unknown>)[k]])), after: Object.fromEntries(changed.map((k) => [k, (row as Record<string, unknown>)[k]])) },
      });
      return { id };
    });
  }

  /** Şirket ayrıntısı: kart, çalışanlar (ay kullanımıyla) ve son 12 ayın özeti. */
  detail(access: Access, id: string, monthQ?: string) {
    requireAny(access, LEDGER_READERS);
    return this.db.run(access, async (tx) => {
      const c = await this.loadCompany(tx, access, id);
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: c.businessId });
      const tz = await this.timezoneOf(tx, c.businessId);
      const today = dayIn(new Date(), tz);
      const month = monthQ ?? today.slice(0, 7);
      const first = addMonths(month, -11);
      const [rows, employees, party, balances] = await Promise.all([
        usageRows(tx, { companyId: id, month: { gte: first, lte: month } }),
        tx.corporateEmployee.findMany({ where: { companyId: id }, orderBy: [{ active: 'desc' }, { fullName: 'asc' }], take: MAX_EMPLOYEES }),
        tx.ledgerParty.findUnique({ where: { id: c.partyId }, select: { name: true } }),
        accountBalances(tx, [c.partyId]),
      ]);
      const apps = await this.appStatus(tx, c.businessId, employees.map((e) => e.email));
      const seen = this.scoped(rows, scope.branchIds);
      const ofMonth = seen.filter((r) => r.month === month);
      const months = monthsBetween(first, month).map((m) => {
        const list = seen.filter((r) => r.month === m);
        const used = list.reduce((a, r) => a + r.effective, 0);
        return { month: m, used, limit: c.monthlyLimit, fill: fillPercent(used, c.monthlyLimit), meals: new Set(list.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size, employees: new Set(list.filter((r) => r.effective > 0).map((r) => r.employeeId)).size };
      });
      return {
        month,
        company: this.companyView(c, {
          partyName: party?.name ?? null,
          balance: balances.get(c.partyId) ?? 0,
          today,
          used: ofMonth.reduce((a, r) => a + r.effective, 0),
          meals: new Set(ofMonth.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size,
          employees: employees.length,
          activeEmployees: employees.filter((e) => e.active).length,
        }),
        employees: employees.map((e) => ({ ...this.employeeView(e, c, ofMonth), app: (e.email && apps.get(e.email)) || null })),
        months,
        canManage: await this.canManage(tx, access, c.businessId),
      };
    });
  }

  /** E-postasıyla müşteri uygulamasına kayıtlı mı; doğrulanmamış e-postayı başkası da yazmış olabilir. */
  private async appStatus(tx: Tx, businessId: string, emails: (string | null)[]) {
    const wanted = [...new Set(emails.filter((e): e is string => !!e))];
    const out = new Map<string, 'VERIFIED' | 'UNVERIFIED'>();
    if (!wanted.length) return out;
    const rows = await tx.$queryRaw<{ email: string; verified: boolean }[]>(Prisma.sql`
      SELECT lower(w.email) AS email, bool_or(w.verified_at IS NOT NULL) AS verified
      FROM pos_member_wallets w JOIN loyalty_members m ON m.account_id = w.account_id AND m.id = w.member_id
      WHERE m.business_id = ${businessId}::uuid AND m.archived_at IS NULL AND m.deleted_at IS NULL AND lower(w.email) = ANY(${wanted}::text[])
      GROUP BY 1`);
    for (const r of rows) out.set(r.email, r.verified ? 'VERIFIED' : 'UNVERIFIED');
    return out;
  }

  private employeeView(e: CorporateEmployee, c: CorporateCompany, monthRows: UsageRow[]) {
    const mine = monthRows.filter((r) => r.employeeId === e.id);
    const used = mine.reduce((a, r) => a + r.effective, 0);
    const limit = employeeLimitOf(e, c);
    return {
      id: e.id,
      fullName: e.fullName,
      code: e.code,
      email: e.email,
      role: e.role as EmployeeRole,
      monthlyLimit: e.monthlyLimit,
      effectiveLimit: limit,
      usesCompanyLimit: e.monthlyLimit === null,
      active: e.active,
      used,
      remaining: remainingOf(used, limit),
      fill: fillPercent(used, limit),
      meals: new Set(mine.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size,
    };
  }

  // ---------------------------------------------------------------- çalışanlar

  private async uniqueCode(tx: Tx, businessId: string, raw: string, exceptId?: string) {
    const code = normalizeCode(raw);
    if (!isValidCode(code)) throw new BadRequestException('Kod 2-40 karakter olmalı; yalnız harf, rakam, nokta, tire ve alt çizgi.');
    const other = await tx.corporateEmployee.findUnique({ where: { businessId_code: { businessId, code } }, select: { id: true } });
    if (other && other.id !== exceptId) throw new ConflictException({ statusCode: 409, code: 'CORPORATE_CODE_IN_USE', message: 'Bu kart/sicil kodu başka bir çalışanda kayıtlı.' });
    return code;
  }

  /** Etkin çalışan sınırı. Şirket satırı kilitlenir: aynı anda iki ekleme sınırı birlikte aşamaz. */
  private async assertRoom(tx: Tx, companyId: string) {
    const [c] = await tx.$queryRaw<{ max: number | null }[]>(Prisma.sql`SELECT max_employees AS max FROM corporate_companies WHERE id = ${companyId}::uuid FOR UPDATE`);
    if (c.max === null || (await tx.corporateEmployee.count({ where: { companyId, active: true } })) < c.max) return;
    throw new ConflictException({ statusCode: 409, code: 'CORPORATE_EMPLOYEE_LIMIT', message: tmsg('Bu şirketle en çok {sayi} çalışan için anlaşıldı. Ayrılan çalışanı pasif yapın ya da sınırı artırın.', { sayi: c.max }), maxEmployees: c.max });
  }

  addEmployee(access: Access, companyId: string, dto: CreateEmployeeDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const c = await this.loadCompany(tx, access, companyId);
      await this.mustManage(tx, access, c.businessId);
      const code = await this.uniqueCode(tx, c.businessId, dto.code);
      if ((await tx.corporateEmployee.count({ where: { companyId } })) >= MAX_EMPLOYEES) throw new ConflictException(tmsg('Bir şirkette en çok {sayi} çalışan olabilir.', { sayi: MAX_EMPLOYEES }));
      if (dto.active !== false) await this.assertRoom(tx, companyId);
      const row = await tx.corporateEmployee.create({
        data: { accountId: access.accountId, businessId: c.businessId, companyId, fullName: dto.fullName.replace(/\s+/g, ' '), code, email: dto.email ?? null, role: dto.role ?? 'EMPLOYEE', monthlyLimit: dto.monthlyLimit ?? null, active: dto.active ?? true },
      });
      // Kişisel veri (ad, kod) günlüğe yazılmaz.
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'corporate.employee_saved', entityType: 'CORPORATE_EMPLOYEE', entityId: row.id, meta: { created: true, companyId, role: row.role, monthlyLimit: row.monthlyLimit, active: row.active } });
      return { id: row.id, code };
    });
  }

  updateEmployee(access: Access, id: string, dto: EmployeeDto) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const e = await tx.corporateEmployee.findUnique({ where: { id } });
      if (!e) throw new NotFoundException('Çalışan bulunamadı.');
      const c = await this.loadCompany(tx, access, e.companyId);
      await this.mustManage(tx, access, c.businessId);
      const data: Prisma.CorporateEmployeeUncheckedUpdateInput = {};
      if (dto.fullName !== undefined) data.fullName = dto.fullName.replace(/\s+/g, ' ');
      if (dto.code !== undefined) data.code = await this.uniqueCode(tx, c.businessId, dto.code, id);
      if (dto.monthlyLimit !== undefined) data.monthlyLimit = dto.monthlyLimit;
      if (dto.active !== undefined) data.active = dto.active;
      if (dto.email !== undefined) data.email = dto.email;
      if (dto.role !== undefined) data.role = dto.role;
      if (dto.active && !e.active) await this.assertRoom(tx, c.id);
      const row = await tx.corporateEmployee.update({ where: { id }, data });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, {
        action: 'corporate.employee_saved',
        entityType: 'CORPORATE_EMPLOYEE',
        entityId: id,
        meta: { companyId: c.id, nameChanged: dto.fullName !== undefined && dto.fullName !== e.fullName, codeChanged: data.code !== undefined && data.code !== e.code, emailChanged: row.email !== e.email, role: row.role, monthlyLimit: row.monthlyLimit, active: row.active },
      });
      return { id };
    });
  }

  // ---------------------------------------------------------------- özet ve ekstre

  /** Şirket × ay kullanım tablosu (işletmenin bütün şirketleri). */
  usage(access: Access, q: UsageQueryDto) {
    requireAny(access, LEDGER_READERS);
    if (q.to < q.from) throw new BadRequestException('Bitiş ayı başlangıçtan önce olamaz.');
    const months = monthsBetween(q.from, q.to, 24);
    if (months[months.length - 1] !== q.to) throw new BadRequestException('En çok 24 aylık aralık seçin.');
    return this.db.run(access, async (tx) => {
      const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: q.businessId });
      const companies = await tx.corporateCompany.findMany({ where: { businessId: q.businessId }, orderBy: { title: 'asc' }, take: 500 });
      const rows = this.scoped(await usageRows(tx, { companyId: { in: companies.map((c) => c.id) }, month: { gte: q.from, lte: q.to } }), scope.branchIds);
      const items = companies.flatMap((c) =>
        months.map((m) => {
          const list = rows.filter((r) => r.companyId === c.id && r.month === m);
          const used = list.reduce((a, r) => a + r.effective, 0);
          return { companyId: c.id, title: c.title, month: m, used, limit: c.monthlyLimit, fill: fillPercent(used, c.monthlyLimit), meals: new Set(list.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size, employees: new Set(list.filter((r) => r.effective > 0).map((r) => r.employeeId)).size };
        }),
      );
      return { months, items: items.filter((i) => i.used > 0 || i.limit !== null) };
    });
  }

  private async statementData(tx: Tx, access: Access, id: string, monthQ?: string) {
    const c = await this.loadCompany(tx, access, id);
    const scope = await ledgerScope(tx, access, LEDGER_READERS, { businessId: c.businessId });
    const tz = await this.timezoneOf(tx, c.businessId);
    const month = monthQ ?? addMonths(monthIn(new Date(), tz), -1);
    const rows = this.scoped(await usageRows(tx, { companyId: id, month }), scope.branchIds);
    const employees = await tx.corporateEmployee.findMany({ where: { companyId: id }, orderBy: { fullName: 'asc' }, take: MAX_EMPLOYEES });
    const branches = await tx.branch.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))] } }, select: { id: true, name: true } });
    const business = await tx.business.findUnique({ where: { id: c.businessId }, select: { name: true } });
    const empOf = new Map(employees.map((e) => [e.id, e]));
    const branchOf = new Map(branches.map((b) => [b.id, b.name]));
    const lines = rows.map((r) => ({
      date: r.businessDate,
      ticketNumber: r.ticketNumber,
      branch: r.branchId ? (branchOf.get(r.branchId) ?? '') : '',
      employee: empOf.get(r.employeeId)?.fullName ?? '',
      code: empOf.get(r.employeeId)?.code ?? '',
      amount: r.amount,
      effective: r.effective,
      status: r.reversed ? tmsg('Geri alındı') : r.effective < r.amount ? tmsg('Kısmi iade') : '',
    }));
    const perEmployee = employees
      .map((e) => {
        const mine = rows.filter((r) => r.employeeId === e.id);
        const used = mine.reduce((a, r) => a + r.effective, 0);
        const limit = employeeLimitOf(e, c);
        return { name: e.fullName, code: e.code, meals: new Set(mine.filter((r) => r.effective > 0).map((r) => r.ticketId ?? r.paymentId)).size, used, limit, fill: fillPercent(used, limit) };
      })
      .filter((e) => e.used > 0 || e.meals > 0);
    const total = rows.reduce((a, r) => a + r.effective, 0);
    return { company: c, business: business?.name ?? '', tz, month, bounds: monthBounds(month), lines, perEmployee, total, fill: fillPercent(total, c.monthlyLimit) };
  }

  /** Ay sonu ekstresi: XLSX (özet + satırlar), CSV (satırlar) ya da PDF. */
  async statement(access: Access, id: string, q: StatementQueryDto, lang: Lang = 'tr'): Promise<LedgerFile> {
    const T = (key: string, vars?: Record<string, string | number>) => t(lang, key, vars);
    requireAny(access, LEDGER_READERS);
    const s = await this.db.run(access, (tx) => this.statementData(tx, access, id, q.month));
    const base = `kurumsal-ekstre-${fileSlug(s.company.title) || 'sirket'}-${s.month}`;
    const meta = { companyId: id, month: s.month, rows: s.lines.length, format: q.format ?? 'xlsx' };
    if (q.format === 'pdf') {
      const pdf = new PdfReport({
        title: T('Kurumsal yemek ekstresi: {sirket}', { sirket: s.company.title }),
        subtitle: `${pdfDate(s.bounds.from, true, lang)} – ${pdfDate(s.bounds.to, true, lang)}`,
        meta: [
          [T('İşletme'), s.business],
          ...(s.company.taxId ? ([[T('Vergi no'), s.company.taxId]] as [string, string][]) : []),
        ],
        generatedAt: new Date(),
        timeZone: s.tz,
        lang,
      });
      pdf.stats(
        [
          { label: T('Toplam'), value: pdfMoney(s.total) },
          { label: T('Aylık limit'), value: s.company.monthlyLimit ? pdfMoney(s.company.monthlyLimit) : T('Sınırsız'), note: s.fill !== null ? T('%{oran} dolu', { oran: s.fill }) : undefined },
          { label: T('Çalışan'), value: String(s.perEmployee.length) },
          { label: T('Harcama'), value: String(s.lines.filter((l) => l.effective > 0).length) },
        ],
        4,
      );
      pdf.heading(T('Çalışan bazında'));
      type E = (typeof s.perEmployee)[number];
      pdf.table<E>(
        [
          { header: T('Çalışan'), width: 140, value: (x) => x.name },
          { header: T('Kod'), width: 70, value: (x) => x.code },
          { header: T('Öğün'), width: 40, align: 'right', value: (x) => String(x.meals) },
          { header: T('Tutar'), width: 70, align: 'right', value: (x) => pdfMoney(x.used) },
          { header: T('Limit'), width: 70, align: 'right', value: (x) => (x.limit ? pdfMoney(x.limit) : '–') },
          { header: T('Doluluk'), width: 50, align: 'right', value: (x) => (x.fill !== null ? `%${x.fill}` : '') },
        ],
        s.perEmployee,
        { empty: T('Bu ay harcama yok.'), totals: [T('Toplam'), '', String(s.perEmployee.reduce((a, e) => a + e.meals, 0)), pdfMoney(s.total), '', ''] },
      );
      pdf.heading(T('Harcamalar'));
      type L = (typeof s.lines)[number];
      pdf.table<L>(
        [
          { header: T('Tarih'), width: 60, value: (x) => pdfDate(x.date, true, lang) },
          { header: T('Adisyon'), width: 50, align: 'right', value: (x) => (x.ticketNumber ? String(x.ticketNumber) : '') },
          { header: T('Şube'), width: 90, value: (x) => x.branch },
          { header: T('Çalışan'), width: 120, value: (x) => x.employee },
          { header: T('Tutar'), width: 70, align: 'right', value: (x) => pdfMoney(x.effective) },
          { header: T('Not'), width: 70, value: (x) => (x.status ? T(x.status) : x.status) },
        ],
        s.lines,
        { empty: T('Bu ay harcama yok.') },
      );
      return { filename: `${base}.pdf`, mime: PDF_MIME, body: await pdf.toBuffer(), meta };
    }
    const header = [T('Tarih'), T('Adisyon'), T('Şube'), T('Çalışan'), T('Kod'), T('Yazılan (TL)'), T('Etkin (TL)'), T('Not')];
    const detail: XlsxCell[][] = s.lines.map((l) => [l.date, l.ticketNumber, l.branch, l.employee, l.code, tlNum(l.amount), tlNum(l.effective), l.status ? T(l.status) : l.status]);
    if (q.format === 'csv') {
      const csv = [header, ...detail, ['', '', '', T('Toplam'), '', '', tlNum(s.total), '']].map((r) => r.map((v) => csvCell(v as string | number | null)).join(';')).join('\r\n') + '\r\n';
      return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: '\uFEFF' + csv, meta };
    }
    const summary: XlsxCell[][] = [
      [T('Şirket'), s.company.title],
      [T('Vergi no'), s.company.taxId ?? ''],
      [T('Dönem'), `${s.bounds.from} – ${s.bounds.to}`],
      [T('Toplam (TL)'), tlNum(s.total)],
      [T('Aylık limit (TL)'), s.company.monthlyLimit ? tlNum(s.company.monthlyLimit) : T('Sınırsız')],
      [T('Doluluk (%)'), s.fill ?? ''],
      [],
      [T('Çalışan'), T('Kod'), T('Öğün'), T('Tutar (TL)'), T('Limit (TL)'), T('Doluluk (%)')],
      ...s.perEmployee.map((e) => [e.name, e.code, e.meals, tlNum(e.used), e.limit ? tlNum(e.limit) : '', e.fill ?? ''] as XlsxCell[]),
    ];
    return {
      filename: `${base}.xlsx`,
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: buildXlsx([
        { name: T('Özet'), rows: summary, widths: [28, 18, 10, 14, 14, 12] },
        { name: T('Harcamalar'), rows: [header, ...detail, ['', '', '', T('Toplam'), '', '', tlNum(s.total), '']], widths: [12, 10, 18, 26, 14, 14, 14, 14] },
      ]),
      meta,
    };
  }

  // ---------------------------------------------------------------- satış ekranı

  /**
   * Ödeme ekranında çalışan kodu okutulunca: çalışan, şirket, kalan limitler,
   * bugünkü öğün ve (adisyon verildiyse) şirketin karşılayacağı pay. Kodu
   * URL'ye koymamak için gövdede gelir.
   */
  lookup(ctx: StaffCtx, dto: LookupDto) {
    if (!ctx.access.coversBranch('POS_TAKE_PAYMENT', { id: ctx.branchId, businessId: ctx.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_PAYMENT_NOT_ALLOWED', message: 'Ödeme almaya yetkiniz yok.' });
    }
    return this.db.run({ accountId: ctx.accountId }, async (tx) => {
      await assertTicketsVisible(tx, ctx, [dto.ticketId]);
      const r = await resolveEmployee(tx, ctx.businessId, dto.code);
      const ticket = dto.ticketId ? await tx.posTicket.findUnique({ where: { id: dto.ticketId }, select: { id: true, branchId: true, businessDate: true, total: true, paidTotal: true } }) : null;
      if (dto.ticketId && (!ticket || ticket.branchId !== ctx.branchId)) throw new NotFoundException('Adisyon bulunamadı.');
      const day = businessDayOf(ticket?.businessDate ?? null, ctx.timezone);
      let problem: { code: string; message: string } | null = null;
      try {
        assertUsable(r, day);
      } catch (e) {
        const body = (e as { getResponse?: () => unknown }).getResponse?.() as { code: string; message: string } | undefined;
        problem = body ? { code: body.code, message: body.message } : { code: 'CORPORATE_UNUSABLE', message: 'Kullanılamaz.' };
      }
      const s = await usageState(tx, r, day, ticket?.id ?? null);
      const open = ticket ? Math.max(0, ticket.total - ticket.paidTotal) : null;
      const cap = ticket ? companyShareCap(ticket.total, r.company) : null;
      const shareLeft = cap === null ? open : Math.max(0, cap - s.chargedOnTicket);
      const companyShare = open === null ? null : Math.min(open, shareLeft ?? open);
      const amount = dto.amount ?? companyShare ?? 0;
      const check = corporateCheck(s, amount);
      return {
        usable: !problem,
        problem,
        partyId: r.company.partyId,
        company: { id: r.company.id, title: r.company.title, overLimit: r.company.overLimit, subsidyType: r.company.subsidyType, subsidyValue: r.company.subsidyValue, maxPerMeal: r.company.maxPerMeal },
        employee: { id: r.employee.id, fullName: r.employee.fullName },
        month: s.month,
        employeeUsed: s.employeeUsed,
        employeeLimit: s.employeeLimit,
        employeeRemaining: check.employeeRemaining,
        companyUsed: s.companyUsed,
        companyLimit: s.companyLimit,
        companyRemaining: check.companyRemaining,
        mealsToday: s.mealsToday,
        dailyMealLimit: s.dailyMealLimit,
        /** Bu adisyonda şirkete yazılabilecek tutar (sübvansiyon payı ve kalan adisyon). */
        companyShare,
        /** Çalışanın kendi ödeyeceği (adisyonun kalanı). */
        employeeShare: open === null || companyShare === null ? null : open - companyShare,
        withinLimits: check.ok,
        limitReasons: check.reasons,
      };
    });
  }
}
