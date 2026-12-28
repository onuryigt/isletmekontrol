/**
 * Anlaşmalı şirket / kurumsal yemek: veritabanı yardımcıları. Satış
 * ekranındaki cari ödemesine (`prepareAccountPayment`) çalışan koduyla
 * girilen harcamanın kuralları ve panelin kullanım özetleri buradan okunur.
 *
 * Kişisel veri (çalışan adı, kodu) denetim günlüğüne ve olay yüküne yazılmaz;
 * yalnız kimlikler ve tutarlar yazılır.
 */
import { BadRequestException, ForbiddenException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import type { CorporateCompany, CorporateEmployee, Prisma } from '@prisma/client';

import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { tmsg } from '../../i18n/msg';
import type { KindInput } from '../payment-kinds';
import { companyShareCap, contractCovers, corporateCheck, dayIn, dbDay, effectiveAmount, employeeLimitOf, isValidCode, monthOfDay, normalizeCode, REASON_LABEL } from './corporate';

const tl = (k: number) => `${(k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ₺`;

export interface UsageRow {
  id: string;
  companyId: string;
  employeeId: string;
  branchId: string | null;
  ticketId: string | null;
  ticketNumber: number | null;
  paymentId: string;
  businessDate: string;
  month: string;
  createdAt: Date;
  /** Yazıldığı tutar. */
  amount: number;
  /** Geri alma ve iadeler düşülmüş tutar. */
  effective: number;
  reversed: boolean;
}

/** Kullanım satırları ve etkin tutarları (cari hareketlerinden). */
export async function usageRows(tx: Tx, where: Prisma.CorporateMealUsageWhereInput): Promise<UsageRow[]> {
  const rows = await tx.corporateMealUsage.findMany({ where, orderBy: { createdAt: 'asc' }, take: 20_000 });
  if (!rows.length) return [];
  const paymentIds = rows.map((r) => r.paymentId);
  const entries = await tx.posAccountEntry.findMany({ where: { paymentId: { in: paymentIds } }, select: { paymentId: true, kind: true, amount: true, reversedAt: true } });
  const charge = new Map<string, { reversed: boolean }>();
  const adjusted = new Map<string, number>();
  for (const e of entries) {
    if (!e.paymentId) continue;
    if (e.kind === 'CHARGE') charge.set(e.paymentId, { reversed: !!e.reversedAt });
    else if (e.kind === 'ADJUST' && !e.reversedAt) adjusted.set(e.paymentId, (adjusted.get(e.paymentId) ?? 0) + e.amount);
  }
  return rows.map((r) => {
    const effective = effectiveAmount(r, charge.get(r.paymentId), adjusted.get(r.paymentId) ?? 0);
    return {
      id: r.id,
      companyId: r.companyId,
      employeeId: r.employeeId,
      branchId: r.branchId,
      ticketId: r.ticketId,
      ticketNumber: r.ticketNumber,
      paymentId: r.paymentId,
      businessDate: dbDay(r.businessDate),
      month: r.month,
      createdAt: r.createdAt,
      amount: r.amount,
      effective,
      reversed: effective === 0,
    };
  });
}

const sum = (rows: UsageRow[]) => rows.reduce((a, r) => a + r.effective, 0);

export interface Resolved {
  employee: CorporateEmployee;
  company: CorporateCompany;
}

const corpError = (code: string, message: string, extra: Record<string, unknown> = {}) => new UnprocessableEntityException({ statusCode: 422, code, message, ...extra });

/** Çalışan kodundan çalışan ve şirket. Bulunamazsa 404; geçersiz kodda 400. */
export async function resolveEmployee(tx: Tx, businessId: string, rawCode: string): Promise<Resolved> {
  const code = normalizeCode(rawCode);
  if (!isValidCode(code)) throw new BadRequestException({ statusCode: 400, code: 'CORPORATE_CODE_INVALID', message: 'Çalışan kodu geçersiz.' });
  const employee = await tx.corporateEmployee.findUnique({ where: { businessId_code: { businessId, code } } });
  if (!employee) throw new NotFoundException({ statusCode: 404, code: 'CORPORATE_EMPLOYEE_NOT_FOUND', message: 'Bu kodla anlaşmalı şirket çalışanı bulunamadı.' });
  const company = await tx.corporateCompany.findUnique({ where: { id: employee.companyId } });
  if (!company || company.businessId !== businessId) throw new NotFoundException({ statusCode: 404, code: 'CORPORATE_EMPLOYEE_NOT_FOUND', message: 'Bu kodla anlaşmalı şirket çalışanı bulunamadı.' });
  return { employee, company };
}

/** Şirket ve çalışan bugün kullanılabilir mi (etkinlik, sözleşme). Değilse 422. */
export function assertUsable(r: Resolved, day: string) {
  if (!r.company.active) throw corpError('CORPORATE_INACTIVE', tmsg('{sirket} anlaşması pasif.', { sirket: r.company.title }));
  if (!contractCovers({ contractStart: r.company.contractStart ? dbDay(r.company.contractStart) : null, contractEnd: r.company.contractEnd ? dbDay(r.company.contractEnd) : null }, day)) {
    throw corpError('CORPORATE_CONTRACT_EXPIRED', tmsg('{sirket} sözleşmesi bu tarihte geçerli değil.', { sirket: r.company.title }));
  }
  if (!r.employee.active) throw corpError('CORPORATE_EMPLOYEE_INACTIVE', tmsg('Bu çalışan kartı pasif.'));
}

/** Çalışanın ve şirketin bu ayki durumu (ödeme ekranı ve limit denetimi için). */
export async function usageState(tx: Tx, r: Resolved, day: string, ticketId: string | null) {
  const month = monthOfDay(day);
  const companyRows = await usageRows(tx, { companyId: r.company.id, month });
  const employeeRows = companyRows.filter((x) => x.employeeId === r.employee.id);
  // Öğün = adisyon: aynı adisyondaki ikinci ödeme yeni öğün sayılmaz; geri alınan harcama sayılmaz.
  const meals = new Set(employeeRows.filter((x) => x.businessDate === day && x.effective > 0).map((x) => x.ticketId ?? x.paymentId));
  const onTicket = ticketId ? employeeRows.filter((x) => x.ticketId === ticketId) : [];
  return {
    month,
    employeeUsed: sum(employeeRows),
    employeeLimit: employeeLimitOf(r.employee, r.company),
    companyUsed: sum(companyRows),
    companyLimit: r.company.monthlyLimit,
    mealsToday: meals.size,
    dailyMealLimit: r.company.dailyMealLimit,
    sameMeal: !!ticketId && meals.has(ticketId),
    /** Bu adisyonda bu çalışan için şirkete yazılmış tutar. */
    chargedOnTicket: sum(onTicket),
  };
}

/** İş günü: adisyonun iş günü, yoksa şubenin saat dilimindeki bugün. */
export function businessDayOf(ticketDate: Date | null, timeZone: string, now = new Date()): string {
  return ticketDate ? dbDay(ticketDate) : dayIn(now, timeZone);
}

export interface CorporateGate {
  resolved: Resolved;
  day: string;
  month: string;
  approvalId: string | null;
}

type RecordApproval = (i: { action: string; amount: number; reasons: string[]; approver: { membershipId: string; fullName: string }; summary: string }) => Promise<string>;

/**
 * Cari ödemesinde çalışan kodu verildiyse: şirket kuralları (sözleşme,
 * sübvansiyon payı, çalışan/şirket aylık limiti, günlük öğün). Limit aşımı
 * şirketin ayarına göre ret ya da cari yetkilisinin (POS_ACCOUNT_MANAGE)
 * PIN onayı. Cari kilitlendikten sonra çağrılır (aynı şirkete eşzamanlı
 * iki harcama limiti birlikte aşamaz).
 */
export async function corporateGate(i: KindInput, r: Resolved, record: RecordApproval): Promise<CorporateGate> {
  const { tx, ctx, ticket } = i;
  const day = businessDayOf(ticket.businessDate, ctx.timezone);
  assertUsable(r, day);
  const s = await usageState(tx, r, day, ticket.id);
  const t = await tx.posTicket.findUnique({ where: { id: ticket.id }, select: { total: true } });
  const cap = companyShareCap(t?.total ?? i.amount, r.company);
  if (cap !== null && s.chargedOnTicket + i.amount > cap) {
    const left = Math.max(0, cap - s.chargedOnTicket);
    throw corpError('CORPORATE_SHARE_EXCEEDED', tmsg('Şirket bu adisyonda en çok {tutar} karşılar; kalanını başka yöntemle alın.', { tutar: tl(left) }), { companyShare: left, amount: i.amount, approvable: false });
  }
  const check = corporateCheck(s, i.amount);
  let approvalId: string | null = null;
  if (!check.ok) {
    const what = check.reasons.map((x) => REASON_LABEL[x]).join(', ');
    const body = {
      reasons: check.reasons,
      employeeRemaining: check.employeeRemaining,
      companyRemaining: check.companyRemaining,
      mealsLeft: check.mealsLeft,
      amount: i.amount,
      companyId: r.company.id,
    };
    if (r.company.overLimit === 'REJECT') throw corpError('CORPORATE_LIMIT', tmsg('Aşılıyor: {neler}. Bu şirkette limit aşımı kabul edilmiyor.', { neler: what }), { ...body, approvable: false });
    const a = i.approver;
    if (!a) throw corpError('CORPORATE_LIMIT', tmsg('Aşılıyor: {neler}. Cari yetkilisinin onayıyla aşılabilir.', { neler: what }), { ...body, approvable: true, permission: 'POS_ACCOUNT_MANAGE' });
    if (!a.access.coversBranch('POS_ACCOUNT_MANAGE', { id: ctx.branchId, businessId: ctx.businessId })) {
      throw new ForbiddenException({ statusCode: 403, code: 'POS_APPROVER_INVALID', message: tmsg('{kisi} şirket limitini onaylayamaz (cari yönetme yetkisi yok).', { kisi: a.fullName }) });
    }
    approvalId = await record({ action: 'CORPORATE_LIMIT', amount: i.amount, reasons: ['LIMIT'], approver: a, summary: `Anlaşmalı şirket limiti aşıldı: ${r.company.title} · ${tl(i.amount)} (${what})` });
  }
  return { resolved: r, day, month: s.month, approvalId };
}

/** Cari harcaması yazıldıktan sonra kullanım satırı (aynı işlemde). */
export async function recordUsage(i: KindInput, g: CorporateGate) {
  const { tx, ctx, ticket } = i;
  const { company, employee } = g.resolved;
  await tx.corporateMealUsage.create({
    data: {
      accountId: ctx.accountId,
      businessId: ticket.businessId,
      companyId: company.id,
      employeeId: employee.id,
      partyId: company.partyId,
      branchId: ticket.branchId,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      paymentId: i.paymentId,
      amount: i.amount,
      businessDate: new Date(`${g.day}T00:00:00.000Z`),
      month: g.month,
      approvalId: g.approvalId,
      byName: ctx.staffName,
    },
  });
  await audit(tx, { accountId: ctx.accountId, userId: ctx.userId }, {
    action: 'corporate.meal_charged',
    entityType: 'CORPORATE_COMPANY',
    entityId: company.id,
    meta: { employeeId: employee.id, amount: i.amount, ticketNumber: ticket.number, month: g.month, approved: !!g.approvalId, terminalId: ctx.terminalId },
  });
}

/** Puan kazandırmayan şirketlerin ödediği ödemeler (`CorporateCompany.earnPoints`). */
export async function pointlessPayments(tx: Tx, accountId: string, payments: { id: string; kind: string; status: string }[]): Promise<Set<string>> {
  const ids = payments.filter((p) => p.kind === 'ACCOUNT' && p.status === 'SUCCESS').map((p) => p.id);
  if (!ids.length) return new Set();
  const used = await tx.corporateMealUsage.findMany({ where: { accountId, paymentId: { in: ids } }, select: { paymentId: true, companyId: true } });
  if (!used.length) return new Set();
  const silent = new Set((await tx.corporateCompany.findMany({ where: { accountId, id: { in: used.map((u) => u.companyId) }, earnPoints: false }, select: { id: true } })).map((c) => c.id));
  return new Set(used.filter((u) => silent.has(u.companyId)).map((u) => u.paymentId));
}

/** Kod verildiyse çalışanı çözer ve seçili cariyle tutarlılığı denetler. */
export async function corporateFor(i: KindInput): Promise<Resolved | null> {
  const code = i.dto.employeeCode?.trim();
  if (!code) return null;
  const r = await resolveEmployee(i.tx, i.ticket.businessId, code);
  if (i.dto.partyId && i.dto.partyId !== r.company.partyId) {
    throw new BadRequestException({ statusCode: 400, code: 'CORPORATE_PARTY_MISMATCH', message: 'Çalışanın şirketi seçili cariyle uyuşmuyor.' });
  }
  return r;
}
