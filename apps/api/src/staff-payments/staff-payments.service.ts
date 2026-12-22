/**
 * Personel ödemeleri (46. aşama): kişiye yazılan hak edişler (maaş, prim,
 * BES, fazla mesai, yol, diğer) ve yapılan ödemeler (maaş, avans, ...).
 *
 * Yetki, ücret ekranıyla (8. aşama) aynıdır:
 *  - görmek için PAYROLL_VIEW, girmek/değiştirmek/silmek için PAYROLL_MANAGE;
 *  - yetkili yalnızca kapsadığı şubelerde çalışan kişilerin kayıtlarını görür
 *    (bütün hesapta çalışan kişiyi yalnızca hesap kapsamındaki yetkili);
 *  - hesap sahibi dışında kimse kendi kayıtlarını değiştiremez.
 * İşlem kaydına tutar yazılmaz; türü, kalemi ve günü yazılır.
 *
 * Silme geri alınabilir: kayıt "Silinenler"de kalır ve geri getirilebilir.
 * Personel ödemesi gider (47. aşama) olarak yazılmaz; gerekçesi
 * docs/asama-46.md'de.
 */
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { randomUUID } from 'node:crypto';

import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StaffLedgerEntry } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { oncePerRequest, RequestKeyInfo, requestRecordRemoved } from '../common/request-key';
import { PrismaService, Tx } from '../db/prisma.service';
import { detectDocument, maxDocumentBytes } from '../finance/finance-document-storage';
import { CsvColumn, toCsv } from '../reports/csv';
import { buildXlsx, XlsxCell } from '../timesheet/xlsx';
import { parseDay } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import { BONUS_SHARE_LOCKED_MESSAGE, CATEGORY_LABEL, isBonusShareEntry, KIND_LABEL, ledgerSource, MAX_STAFF_DOCUMENTS, METHOD_LABEL, SOURCE_LABEL } from './staff-payments';
import { CreateStaffPaymentDto, StaffBalanceQueryDto, StaffPaymentListQueryDto, UpdateStaffPaymentDto } from './staff-payments.dto';
import { StaffPaymentStorage } from './staff-payment-storage';

export const PAYROLL_VIEW = 'PAYROLL_VIEW';
export const PAYROLL_MANAGE = 'PAYROLL_MANAGE';
const LIST_LIMIT = 2000;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export interface UploadedDocument {
  buffer: Buffer;
  size: number;
  mimetype?: string;
  originalname?: string;
}

export interface StaffExportFile {
  filename: string;
  mime: string;
  body: string | Buffer;
  meta: Record<string, unknown>;
}

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const dbDay = (s: string) => new Date(`${s}T00:00:00.000Z`);
const tl = (kurus: number) => Math.round(kurus) / 100;

export interface StaffPerson {
  id: string;
  name: string;
  status: string;
  hiredOn: string | null;
  leftOn: string | null;
  workplaces: { all: boolean; branches: WorkBranch[] };
}

/** Defter rakamları: hak ediş, ödeme ve kalan (kuruş). */
export interface LedgerFigures {
  accrued: number;
  paid: number;
  balance: number;
}

type DocRow = { id: string; entryId: string; mimeType: string; sizeBytes: number; uploadedByName: string; createdAt: Date };

/**
 * Yetkilinin verilen izinle kapsadığı kişiler (ayrılanlar dahil). İşletme ya
 * da şube verilirse yalnızca orada çalışanlar; yetkili o birimi kapsamıyorsa
 * 403.
 */
export async function peopleInScope(tx: Tx, access: Access, permission: string, unit: { businessId?: string; branchId?: string } = {}): Promise<Map<string, StaffPerson>> {
  const branches = await activeBranches(tx);
  if (unit.branchId) {
    const b = branches.find((x) => x.id === unit.branchId) ?? (await tx.branch.findUnique({ where: { id: unit.branchId }, select: { id: true, businessId: true } }));
    if (!b) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch(permission, b)) throw new ForbiddenException('Bu şube yetki alanınızda değil.');
  }
  if (unit.businessId) {
    const exists = await tx.business.findUnique({ where: { id: unit.businessId }, select: { id: true } });
    if (!exists) throw new NotFoundException('İşletme bulunamadı.');
    const visible = access.visibleBusinessIds(permission);
    if (!visible || (visible !== 'ALL' && !visible.includes(unit.businessId))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }
  const members = await tx.membership.findMany({
    include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
  });
  const out = new Map<string, StaffPerson>();
  for (const m of members) {
    const wp = expandUnits(m.units, branches);
    if (!coversPerson(access, permission, wp)) continue;
    if (unit.branchId && !wp.branches.some((b) => b.id === unit.branchId)) continue;
    if (unit.businessId && !wp.branches.some((b) => b.businessId === unit.businessId)) continue;
    out.set(m.id, { id: m.id, name: m.user.fullName, status: m.status, hiredOn: day(m.hiredOn), leftOn: day(m.leftOn), workplaces: wp });
  }
  return out;
}

/** Kişi başına defter rakamları (silinmemiş kayıtlar). `from` verilirse dönem içi, verilmezse başından. */
export async function ledgerFigures(tx: Tx, membershipIds: string[], range: { from?: string; to?: string } = {}): Promise<Map<string, LedgerFigures>> {
  const out = new Map<string, LedgerFigures>();
  if (membershipIds.length === 0) return out;
  const date: Prisma.DateTimeFilter = {};
  if (range.from) date.gte = dbDay(range.from);
  if (range.to) date.lte = dbDay(range.to);
  const rows = await tx.staffLedgerEntry.groupBy({
    by: ['membershipId', 'kind'],
    where: { membershipId: { in: membershipIds }, deletedAt: null, ...(range.from || range.to ? { entryDate: date } : {}) },
    _sum: { amount: true },
  });
  for (const r of rows) {
    const f = out.get(r.membershipId) ?? { accrued: 0, paid: 0, balance: 0 };
    if (r.kind === 'ACCRUAL') f.accrued += r._sum.amount ?? 0;
    else f.paid += r._sum.amount ?? 0;
    f.balance = f.accrued - f.paid;
    out.set(r.membershipId, f);
  }
  return out;
}

@Injectable()
export class StaffPaymentsService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StaffPaymentStorage,
  ) {}

  private requireView(access: Access) {
    if (!access.has(PAYROLL_VIEW)) throw new ForbiddenException('Personel ödemelerini görme yetkiniz yok.');
  }

  private requireManage(access: Access) {
    if (!access.has(PAYROLL_MANAGE)) throw new ForbiddenException('Personel ödemesi girme yetkiniz yok.');
  }

  /** Kişi kaydı ve kapsam denetimi. */
  private async person(tx: Tx, access: Access, permission: string, membershipId: string) {
    const m = await tx.membership.findUnique({
      where: { id: membershipId },
      include: { user: { select: { fullName: true } }, units: { select: { businessId: true, branchId: true } } },
    });
    if (!m) throw new NotFoundException('Kişi bulunamadı.');
    const wp = expandUnits(m.units, await activeBranches(tx));
    if (!coversPerson(access, permission, wp)) {
      throw new ForbiddenException(permission === PAYROLL_MANAGE ? 'Bu kişiye ödeme girme yetkiniz yok.' : 'Bu kişinin ödemelerini görme yetkiniz yok.');
    }
    return m;
  }

  private assertNotSelf(access: Access, membershipId: string) {
    if (membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi ödeme kayıtlarınızı değiştiremezsiniz.');
  }

  private canManage(access: Access, p: StaffPerson | undefined): boolean {
    if (!p || !access.has(PAYROLL_MANAGE)) return false;
    if (p.id === access.membershipId && !access.isOwner) return false;
    return coversPerson(access, PAYROLL_MANAGE, p.workplaces);
  }

  private async actorName(tx: Tx, access: Access): Promise<string> {
    const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return me?.user.fullName ?? '';
  }

  /**
   * k5-finans A13: havale ödemesinde seçilen banka hesabını denetler. Yalnız
   * ödeme + havale/EFT'de seçilir; hesap arşivde olmamalı ve yetkilinin
   * kapsadığı bir işletmenin olmalı.
   */
  private async bankAccountFor(tx: Tx, access: Access, id: string | null | undefined, kind: string, method: string | null): Promise<string | null> {
    if (!id) return null;
    if (kind !== 'PAYMENT' || method !== 'BANK_TRANSFER') throw new BadRequestException('Banka hesabı yalnız havale / EFT ödemesinde seçilir.');
    const bank = await tx.bankAccount.findUnique({ where: { id }, select: { id: true, businessId: true, archivedAt: true } });
    if (!bank) throw new BadRequestException('Banka hesabı bulunamadı.');
    const visible = access.visibleBusinessIds(PAYROLL_MANAGE);
    if (!visible || (visible !== 'ALL' && !visible.includes(bank.businessId))) throw new ForbiddenException('Bu banka hesabının işletmesi yetki alanınızda değil.');
    if (bank.archivedAt) throw new BadRequestException('Arşivlenmiş banka hesabı seçilemez.');
    return bank.id;
  }

  /** k5-finans A13: kayıtların banka hesabı adları ve eşlendikleri ekstre satırları. */
  private async bankExtras(tx: Tx, rows: { id: string; bankAccountId: string | null }[]) {
    const bankIds = [...new Set(rows.map((r) => r.bankAccountId).filter((x): x is string => !!x))];
    const [banks, lines] = await Promise.all([
      bankIds.length ? tx.bankAccount.findMany({ where: { id: { in: bankIds } }, select: { id: true, name: true } }) : [],
      rows.length ? tx.bankStatementLine.findMany({ where: { staffEntryId: { in: rows.map((r) => r.id) }, status: 'MATCHED' }, select: { id: true, staffEntryId: true } }) : [],
    ]);
    return { names: new Map(banks.map((b) => [b.id, b.name])), lines: new Map(lines.map((l) => [l.staffEntryId!, l.id])) };
  }

  /** k5-finans A13: ödeme bir ekstre satırına eşlendiyse satır kimliği. */
  private async matchedLine(tx: Tx, entryId: string): Promise<string | null> {
    const l = await tx.bankStatementLine.findFirst({ where: { staffEntryId: entryId, status: 'MATCHED' }, select: { id: true } });
    return l?.id ?? null;
  }

  private bankMatchedConflict() {
    return new ConflictException({ statusCode: 409, code: 'STAFF_PAYMENT_BANK_MATCHED', message: 'Bu ödeme banka ekstresindeki bir satıra eşlenmiş. Tutarı, türü, ödeme şeklini ya da hesabı değiştirmek veya silmek için önce eşlemeyi geri alın.' });
  }

  /** k5-finans A13: personel ödemesinde seçilebilecek banka hesapları (yetkilinin işletmeleri). */
  async bankAccounts(access: Access) {
    this.requireView(access);
    return this.db.run(access, async (tx) => {
      const visible = access.visibleBusinessIds(PAYROLL_VIEW);
      if (!visible) return { items: [] };
      const rows = await tx.bankAccount.findMany({
        where: visible === 'ALL' ? {} : { businessId: { in: visible } },
        orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
        select: { id: true, name: true, bankName: true, businessId: true, currency: true, archivedAt: true },
      });
      return { items: rows.map((b) => ({ id: b.id, name: b.name, bankName: b.bankName, businessId: b.businessId, currency: b.currency, archived: !!b.archivedAt })) };
    });
  }

  private view(e: StaffLedgerEntry, personName: string, docs: DocRow[], canManage: boolean, bank: { name: string | null; lineId: string | null } = { name: null, lineId: null }) {
    return {
      id: e.id,
      membershipId: e.membershipId,
      personName,
      kind: e.kind,
      category: e.category,
      amount: e.amount,
      entryDate: day(e.entryDate)!,
      periodStart: day(e.periodStart),
      periodEnd: day(e.periodEnd),
      method: e.method,
      bankName: e.bankName,
      bankAccountId: e.bankAccountId,
      bankAccountName: bank.name,
      /** k5-finans: ödeme banka ekstresindeki bu satıra eşlendi. */
      bankLineId: bank.lineId,
      description: e.description,
      source: ledgerSource(e),
      locked: isBonusShareEntry(e.sourceKey),
      createdByName: e.createdByName,
      createdAt: e.createdAt,
      updatedByName: e.updatedByName,
      updatedAt: e.updatedAt,
      deletedAt: e.deletedAt,
      deletedByName: e.deletedByName,
      documents: docs.map((d) => ({ id: d.id, mimeType: d.mimeType, sizeBytes: d.sizeBytes, uploadedByName: d.uploadedByName, createdAt: d.createdAt })),
      canManage: canManage && !isBonusShareEntry(e.sourceKey),
    };
  }

  private async docsOf(tx: Tx, entryIds: string[]): Promise<Map<string, DocRow[]>> {
    const out = new Map<string, DocRow[]>();
    if (entryIds.length === 0) return out;
    const rows = await tx.staffLedgerDocument.findMany({ where: { entryId: { in: entryIds } }, orderBy: { createdAt: 'asc' } });
    for (const r of rows) {
      const list = out.get(r.entryId) ?? [];
      list.push(r);
      out.set(r.entryId, list);
    }
    return out;
  }

  private checkRange(from?: string, to?: string) {
    if (from && !parseDay(from)) throw new BadRequestException('Başlangıç günü geçersiz.');
    if (to && !parseDay(to)) throw new BadRequestException('Bitiş günü geçersiz.');
    if (from && to && from > to) throw new BadRequestException('Bitiş günü başlangıçtan önce olamaz.');
  }

  // ---------------------------------------------------------------------------
  // Liste
  // ---------------------------------------------------------------------------

  async list(access: Access, q: StaffPaymentListQueryDto) {
    this.requireView(access);
    this.checkRange(q.from, q.to);
    return this.db.run(access, async (tx) => {
      const people = await peopleInScope(tx, access, PAYROLL_VIEW, q);
      if (q.membershipId && !people.has(q.membershipId)) {
        const exists = await tx.membership.findUnique({ where: { id: q.membershipId }, select: { id: true } });
        if (!exists) throw new NotFoundException('Kişi bulunamadı.');
        throw new ForbiddenException('Bu kişinin ödemelerini görme yetkiniz yok.');
      }
      const ids = q.membershipId ? [q.membershipId] : [...people.keys()];
      const date: Prisma.DateTimeFilter = {};
      if (q.from) date.gte = dbDay(q.from);
      if (q.to) date.lte = dbDay(q.to);
      const term = q.q?.trim();
      // k5-finans A13: ekstreye eşlenmemiş havale ödemeleri (ekstre eşleme ekranı için).
      const matchedIds = q.bankUnmatched
        ? (await tx.bankStatementLine.findMany({ where: { staffEntryId: { not: null }, status: 'MATCHED' }, select: { staffEntryId: true } })).map((l) => l.staffEntryId!)
        : [];
      const base: Prisma.StaffLedgerEntryWhereInput = {
        membershipId: { in: ids },
        ...(q.from || q.to ? { entryDate: date } : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(q.method ? { method: q.method } : {}),
        ...(q.bankAccountId ? { bankAccountId: q.bankAccountId } : {}),
        ...(q.bankUnmatched ? { kind: 'PAYMENT' as const, method: 'BANK_TRANSFER' as const, ...(matchedIds.length ? { id: { notIn: matchedIds } } : {}) } : {}),
        ...(term
          ? {
              OR: [
                { description: { contains: term, mode: 'insensitive' } },
                { bankName: { contains: term, mode: 'insensitive' } },
                { membership: { user: { fullName: { contains: term, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      };
      const where: Prisma.StaffLedgerEntryWhereInput = { ...base, ...(q.kind ? { kind: q.kind } : {}), deletedAt: q.deleted ? { not: null } : null };
      const dir = q.dir ?? 'desc';
      const orderBy: Prisma.StaffLedgerEntryOrderByWithRelationInput[] =
        q.sort === 'amount'
          ? [{ amount: dir }, { entryDate: 'desc' }]
          : q.sort === 'person'
            ? [{ membership: { user: { fullName: dir } } }, { entryDate: 'desc' }]
            : q.sort === 'category'
              ? [{ category: dir }, { entryDate: 'desc' }]
              : [{ entryDate: dir }, { createdAt: dir }];
      const [rows, sums] = await Promise.all([
        tx.staffLedgerEntry.findMany({ where, orderBy, take: LIST_LIMIT + 1 }),
        // Toplamlar tür süzgecinden bağımsızdır: hak ediş, ödeme ve kalan birlikte görünür.
        tx.staffLedgerEntry.groupBy({ by: ['kind', 'category'], where: { ...base, deletedAt: q.deleted ? { not: null } : null }, _sum: { amount: true }, _count: true }),
      ]);
      const truncated = rows.length > LIST_LIMIT;
      const items = rows.slice(0, LIST_LIMIT);
      const docs = await this.docsOf(tx, items.map((e) => e.id));
      const bx = await this.bankExtras(tx, items);
      const totals = { accrued: 0, paid: 0, balance: 0, count: 0 };
      const byCategory = new Map<string, { category: string; accrued: number; paid: number }>();
      for (const s of sums) {
        const amount = s._sum.amount ?? 0;
        const c = byCategory.get(s.category) ?? { category: s.category, accrued: 0, paid: 0 };
        if (s.kind === 'ACCRUAL') {
          totals.accrued += amount;
          c.accrued += amount;
        } else {
          totals.paid += amount;
          c.paid += amount;
        }
        if (!q.kind || q.kind === s.kind) totals.count += s._count;
        byCategory.set(s.category, c);
      }
      totals.balance = totals.accrued - totals.paid;
      return {
        items: items.map((e) =>
          this.view(e, people.get(e.membershipId)?.name ?? '', docs.get(e.id) ?? [], this.canManage(access, people.get(e.membershipId)), {
            name: e.bankAccountId ? (bx.names.get(e.bankAccountId) ?? null) : null,
            lineId: bx.lines.get(e.id) ?? null,
          }),
        ),
        truncated,
        totals,
        byCategory: [...byCategory.values()].sort((a, b) => b.accrued + b.paid - (a.accrued + a.paid)),
        people: [...people.values()]
          .map((p) => ({ membershipId: p.id, personName: p.name, left: p.status !== 'ACTIVE' || p.leftOn !== null }))
          .sort((a, b) => a.personName.localeCompare(b.personName, 'tr')),
        canManage: access.has(PAYROLL_MANAGE),
      };
    });
  }

  exportFile(r: Awaited<ReturnType<StaffPaymentsService['list']>>, format: 'csv' | 'xlsx', q: StaffPaymentListQueryDto, lang: Lang = 'tr'): StaffExportFile {
    type Row = (typeof r.items)[number];
    const columns: CsvColumn<Row>[] = [
      { header: t(lang, 'Tarih'), value: (x) => x.entryDate },
      { header: t(lang, 'Kişi'), value: (x) => x.personName },
      { header: t(lang, 'Tür'), value: (x) => t(lang, KIND_LABEL[x.kind]) },
      { header: t(lang, 'Kalem'), value: (x) => t(lang, CATEGORY_LABEL[x.category]) },
      { header: t(lang, 'Hak ediş (TL)'), value: (x) => (x.kind === 'ACCRUAL' ? tl(x.amount) : '') },
      { header: t(lang, 'Ödeme (TL)'), value: (x) => (x.kind === 'PAYMENT' ? tl(x.amount) : '') },
      { header: t(lang, 'Dönem'), value: (x) => (x.periodStart ? `${x.periodStart} – ${x.periodEnd}` : '') },
      { header: t(lang, 'Ödeme şekli'), value: (x) => (x.method ? t(lang, METHOD_LABEL[x.method]) : '') },
      { header: t(lang, 'Banka'), value: (x) => x.bankName ?? '' },
      { header: t(lang, 'Hesap'), value: (x) => x.bankAccountName ?? '' },
      { header: t(lang, 'Ekstreye eşlendi'), value: (x) => (x.bankLineId ? t(lang, 'Evet') : '') },
      { header: t(lang, 'Açıklama'), value: (x) => x.description ?? '' },
      { header: t(lang, 'Kaynak'), value: (x) => (SOURCE_LABEL[x.source] ? t(lang, SOURCE_LABEL[x.source]) : x.source) },
      { header: t(lang, 'Giren'), value: (x) => x.createdByName },
      { header: t(lang, 'Belge'), value: (x) => x.documents.length },
      ...(q.deleted ? [{ header: t(lang, 'Silen'), value: (x: Row) => x.deletedByName ?? '' }] : []),
    ];
    const base = `personel-odemeleri${q.deleted ? '-silinenler' : ''}${q.from ? `_${q.from}` : ''}${q.to ? `_${q.to}` : ''}`;
    const meta = { from: q.from ?? null, to: q.to ?? null, membershipId: q.membershipId ?? null, kind: q.kind ?? null, category: q.category ?? null, method: q.method ?? null, bankAccountId: q.bankAccountId ?? null, rows: r.items.length, format };
    if (format === 'xlsx') {
      const table: XlsxCell[][] = [columns.map((c) => c.header), ...r.items.map((x) => columns.map((c) => c.value(x) as XlsxCell))];
      table.push([], [t(lang, 'Toplam hak ediş (TL)'), tl(r.totals.accrued)], [t(lang, 'Toplam ödeme (TL)'), tl(r.totals.paid)], [t(lang, 'Kalan (TL)'), tl(r.totals.balance)]);
      return { filename: `${base}.xlsx`, mime: XLSX_MIME, body: buildXlsx([{ name: t(lang, 'Personel ödemeleri'), rows: table, widths: [12, 24, 11, 13, 14, 14, 24, 14, 18, 22, 18, 36, 13, 20, 8, 20] }]), meta };
    }
    return { filename: `${base}.csv`, mime: 'text/csv; charset=utf-8', body: toCsv(columns, r.items), meta };
  }

  // ---------------------------------------------------------------------------
  // Kişi bakiyeleri ve kişi özeti
  // ---------------------------------------------------------------------------

  async balances(access: Access, q: StaffBalanceQueryDto) {
    this.requireView(access);
    this.checkRange(undefined, q.to);
    return this.db.run(access, async (tx) => {
      const people = await peopleInScope(tx, access, PAYROLL_VIEW, q);
      const ids = [...people.keys()];
      const [figures, last] = await Promise.all([
        ledgerFigures(tx, ids, { to: q.to }),
        ids.length
          ? tx.staffLedgerEntry.groupBy({ by: ['membershipId'], where: { membershipId: { in: ids }, kind: 'PAYMENT', deletedAt: null, ...(q.to ? { entryDate: { lte: dbDay(q.to) } } : {}) }, _max: { entryDate: true } })
          : [],
      ]);
      const lastPaid = new Map(last.map((l) => [l.membershipId, day(l._max.entryDate)]));
      const rows = [...people.values()]
        .filter((p) => q.includeLeft || (p.status === 'ACTIVE' && p.leftOn === null) || figures.has(p.id))
        .map((p) => {
          const f = figures.get(p.id) ?? { accrued: 0, paid: 0, balance: 0 };
          return { membershipId: p.id, personName: p.name, left: p.status !== 'ACTIVE' || p.leftOn !== null, ...f, lastPaymentDate: lastPaid.get(p.id) ?? null };
        })
        .sort((a, b) => a.personName.localeCompare(b.personName, 'tr'));
      const totals = rows.reduce((s, r) => ({ accrued: s.accrued + r.accrued, paid: s.paid + r.paid, balance: s.balance + r.balance }), { accrued: 0, paid: 0, balance: 0 });
      return { to: q.to ?? null, rows, totals };
    });
  }

  /** Kişi kartındaki "Ödemeler" sekmesinin özeti: bakiye, son ödeme, banka bilgisi. */
  async personSummary(access: Access, membershipId: string) {
    this.requireView(access);
    return this.db.run(access, async (tx) => {
      const m = await this.person(tx, access, PAYROLL_VIEW, membershipId);
      const [figures, lastPayment, profile, rate] = await Promise.all([
        ledgerFigures(tx, [membershipId]),
        tx.staffLedgerEntry.findFirst({ where: { membershipId, kind: 'PAYMENT', deletedAt: null }, orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }] }),
        tx.memberProfile.findUnique({ where: { membershipId }, select: { bankName: true, salaryDay: true } }),
        tx.memberPayRate.findFirst({ where: { membershipId }, orderBy: { effectiveFrom: 'desc' }, select: { payType: true } }),
      ]);
      const f = figures.get(membershipId) ?? { accrued: 0, paid: 0, balance: 0 };
      const wp = expandUnits(m.units, await activeBranches(tx));
      return {
        membershipId,
        personName: m.user.fullName,
        ...f,
        lastPayment: lastPayment ? { date: day(lastPayment.entryDate)!, amount: lastPayment.amount, category: lastPayment.category } : null,
        bankName: profile?.bankName ?? null,
        salaryDay: profile?.salaryDay ?? null,
        payType: rate?.payType ?? null,
        canManage: this.canManage(access, { id: m.id, name: m.user.fullName, status: m.status, hiredOn: null, leftOn: null, workplaces: wp }),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Yazma
  // ---------------------------------------------------------------------------

  private period(start: string | null | undefined, end: string | null | undefined): { periodStart: Date | null; periodEnd: Date | null } {
    if (!start && !end) return { periodStart: null, periodEnd: null };
    if (!start || !end) throw new BadRequestException('Dönemin başını ve sonunu birlikte girin.');
    if (!parseDay(start) || !parseDay(end)) throw new BadRequestException('Dönem günü geçersiz.');
    if (start > end) throw new BadRequestException('Dönem sonu başından önce olamaz.');
    return { periodStart: dbDay(start), periodEnd: dbDay(end) };
  }

  async create(access: Access, dto: CreateStaffPaymentDto, request?: RequestKeyInfo) {
    this.requireManage(access);
    this.assertNotSelf(access, dto.membershipId);
    if (!parseDay(dto.entryDate)) throw new BadRequestException('Tarih geçersiz.');
    const period = this.period(dto.periodStart, dto.periodEnd);
    return this.db.run(access, (tx) =>
      oncePerRequest(tx, access, request, (id) => this.createIn(tx, access, dto, period, id), (id) => this.createdBefore(tx, access, id)),
    );
  }

  private async createIn(tx: Tx, access: Access, dto: CreateStaffPaymentDto, period: { periodStart: Date | null; periodEnd: Date | null }, id?: string) {
    const payment = dto.kind === 'PAYMENT';
    const m = await this.person(tx, access, PAYROLL_MANAGE, dto.membershipId);
    const name = await this.actorName(tx, access);
    const bankAccountId = await this.bankAccountFor(tx, access, dto.bankAccountId, dto.kind, payment ? (dto.method ?? null) : null);
    const row = await tx.staffLedgerEntry.create({
      data: {
        id,
        accountId: access.accountId,
        membershipId: dto.membershipId,
        kind: dto.kind,
        category: dto.category,
        amount: dto.amount,
        entryDate: dbDay(dto.entryDate),
        ...period,
        method: payment ? (dto.method ?? null) : null,
        bankName: payment ? (dto.bankName ?? null) : null,
        bankAccountId,
        description: dto.description ?? null,
        source: 'MANUAL',
        createdById: access.membershipId,
        createdByName: name,
      },
    });
    await audit(tx, access, {
      action: 'staff_payment.created',
      entityType: 'STAFF_PAYMENT',
      entityId: row.id,
      meta: { membershipId: dto.membershipId, member: m.user.fullName, kind: dto.kind, category: dto.category, entryDate: dto.entryDate, bankAccountId },
    });
    const bx = await this.bankExtras(tx, [row]);
    return this.view(row, m.user.fullName, [], true, { name: bankAccountId ? (bx.names.get(bankAccountId) ?? null) : null, lineId: null });
  }

  /** Yinelenen istek: ilk kaydın güncel hali. Kişiye ödeme girme yetkisi yeniden aranır. */
  private async createdBefore(tx: Tx, access: Access, id: string) {
    const row = await tx.staffLedgerEntry.findUnique({ where: { id } });
    if (!row) throw requestRecordRemoved();
    const m = await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
    if (row.deletedAt) throw requestRecordRemoved();
    const docs = await this.docsOf(tx, [id]);
    const bx = await this.bankExtras(tx, [row]);
    return this.view(row, m.user.fullName, docs.get(id) ?? [], true, { name: row.bankAccountId ? (bx.names.get(row.bankAccountId) ?? null) : null, lineId: bx.lines.get(id) ?? null });
  }

  private async load(tx: Tx, id: string) {
    const row = await tx.staffLedgerEntry.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Kayıt bulunamadı.');
    return row;
  }

  /** Prim paylaşımından aktarılan kayıt yalnız paylaşım geri alınıp yeniden aktarılarak düzeltilir. */
  private assertEditable(row: { sourceKey: string | null }) {
    if (isBonusShareEntry(row.sourceKey)) throw new ConflictException({ statusCode: 409, code: 'BONUS_SHARE_LOCKED', message: BONUS_SHARE_LOCKED_MESSAGE });
  }

  async update(access: Access, id: string, dto: UpdateStaffPaymentDto) {
    this.requireManage(access);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      this.assertEditable(row);
      this.assertNotSelf(access, row.membershipId);
      const m = await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
      if (row.deletedAt) throw new ConflictException('Silinmiş kayıt değiştirilemez; önce geri alın.');
      const kind = dto.kind ?? row.kind;
      const entryDate = dto.entryDate ?? day(row.entryDate)!;
      if (!parseDay(entryDate)) throw new BadRequestException('Tarih geçersiz.');
      const period = this.period(
        dto.periodStart === undefined ? day(row.periodStart) : dto.periodStart,
        dto.periodEnd === undefined ? day(row.periodEnd) : dto.periodEnd,
      );
      const payment = kind === 'PAYMENT';
      const name = await this.actorName(tx, access);
      const method = payment ? (dto.method === undefined ? row.method : dto.method) : null;
      // k5-finans A13: havale dışına çıkan ödemede hesap kendiliğinden düşer; açıkça verilen hesap denetlenir.
      const bankAccountId =
        dto.bankAccountId !== undefined
          ? await this.bankAccountFor(tx, access, dto.bankAccountId, kind, method)
          : payment && method === 'BANK_TRANSFER'
            ? row.bankAccountId
            : null;
      const amount = dto.amount ?? row.amount;
      if ((kind !== row.kind || amount !== row.amount || method !== row.method || bankAccountId !== row.bankAccountId) && (await this.matchedLine(tx, id))) throw this.bankMatchedConflict();
      const updated = await tx.staffLedgerEntry.update({
        where: { id },
        data: {
          kind,
          category: dto.category ?? row.category,
          amount,
          entryDate: dbDay(entryDate),
          ...period,
          method,
          bankName: payment ? (dto.bankName === undefined ? row.bankName : dto.bankName) : null,
          bankAccountId,
          description: dto.description === undefined ? row.description : dto.description,
          updatedById: access.membershipId,
          updatedByName: name,
        },
      });
      const changed = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
      await audit(tx, access, {
        action: 'staff_payment.updated',
        entityType: 'STAFF_PAYMENT',
        entityId: id,
        meta: { membershipId: row.membershipId, member: m.user.fullName, kind: updated.kind, category: updated.category, entryDate, changed },
      });
      const docs = await this.docsOf(tx, [id]);
      const bx = await this.bankExtras(tx, [updated]);
      return this.view(updated, m.user.fullName, docs.get(id) ?? [], true, { name: updated.bankAccountId ? (bx.names.get(updated.bankAccountId) ?? null) : null, lineId: bx.lines.get(id) ?? null });
    });
  }

  async remove(access: Access, id: string) {
    this.requireManage(access);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      this.assertEditable(row);
      this.assertNotSelf(access, row.membershipId);
      const m = await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
      if (row.deletedAt) return;
      // k5-finans A13: ekstreye eşlenmiş ödeme silinirse banka satırı boşta "eşlendi" kalırdı.
      if (await this.matchedLine(tx, id)) throw this.bankMatchedConflict();
      const name = await this.actorName(tx, access);
      await tx.staffLedgerEntry.update({ where: { id }, data: { deletedAt: new Date(), deletedById: access.membershipId, deletedByName: name } });
      await audit(tx, access, {
        action: 'staff_payment.deleted',
        entityType: 'STAFF_PAYMENT',
        entityId: id,
        meta: { membershipId: row.membershipId, member: m.user.fullName, kind: row.kind, category: row.category, entryDate: day(row.entryDate) },
      });
    });
  }

  async restore(access: Access, id: string) {
    this.requireManage(access);
    return this.db.run(access, async (tx) => {
      const row = await this.load(tx, id);
      this.assertEditable(row);
      this.assertNotSelf(access, row.membershipId);
      const m = await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
      if (!row.deletedAt) throw new ConflictException('Kayıt silinmemiş.');
      const restored = await tx.staffLedgerEntry.update({ where: { id }, data: { deletedAt: null, deletedById: null, deletedByName: null } });
      await audit(tx, access, {
        action: 'staff_payment.restored',
        entityType: 'STAFF_PAYMENT',
        entityId: id,
        meta: { membershipId: row.membershipId, member: m.user.fullName, kind: row.kind, category: row.category, entryDate: day(row.entryDate) },
      });
      const docs = await this.docsOf(tx, [id]);
      return this.view(restored, m.user.fullName, docs.get(id) ?? [], true);
    });
  }

  // ---------------------------------------------------------------------------
  // Belgeler
  // ---------------------------------------------------------------------------

  async addDocument(access: Access, entryId: string, file: UploadedDocument | undefined) {
    this.requireManage(access);
    if (!file || !file.buffer?.length) throw new BadRequestException('Belge seçin.');
    if (file.size > maxDocumentBytes()) throw new BadRequestException(tmsg('Belge en fazla {mb} MB olabilir.', { mb: Math.round(maxDocumentBytes() / 1024 / 1024) }));
    const kind = detectDocument(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'DOCUMENT_TYPE', message: 'Yalnızca JPEG, PNG, WebP görsel ya da PDF yüklenebilir.' });
    const docId = randomUUID();
    const key = StaffPaymentStorage.keyFor(access.accountId, entryId, docId, kind.ext);
    let written = false;
    try {
      return await this.db.run(access, async (tx) => {
        const row = await this.load(tx, entryId);
        this.assertNotSelf(access, row.membershipId);
        await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
        if (row.deletedAt) throw new ConflictException('Silinmiş kayda belge eklenemez.');
        const count = await tx.staffLedgerDocument.count({ where: { entryId } });
        if (count >= MAX_STAFF_DOCUMENTS) throw new BadRequestException(tmsg('Bir kayda en fazla {adet} belge eklenebilir.', { adet: MAX_STAFF_DOCUMENTS }));
        const name = await this.actorName(tx, access);
        const doc = await tx.staffLedgerDocument.create({
          data: { id: docId, accountId: access.accountId, entryId, storageKey: key, mimeType: kind.mime, sizeBytes: file.size, uploadedById: access.membershipId, uploadedByName: name },
        });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = true;
        await audit(tx, access, { action: 'staff_payment.document_added', entityType: 'STAFF_PAYMENT', entityId: entryId, meta: { documentId: docId, mimeType: kind.mime, sizeBytes: file.size } });
        return { id: doc.id, mimeType: doc.mimeType, sizeBytes: doc.sizeBytes, uploadedByName: doc.uploadedByName, createdAt: doc.createdAt };
      });
    } catch (e) {
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  async removeDocument(access: Access, id: string) {
    this.requireManage(access);
    const key = await this.db.run(access, async (tx) => {
      const doc = await tx.staffLedgerDocument.findUnique({ where: { id } });
      if (!doc) throw new NotFoundException('Belge bulunamadı.');
      const row = await this.load(tx, doc.entryId);
      this.assertNotSelf(access, row.membershipId);
      await this.person(tx, access, PAYROLL_MANAGE, row.membershipId);
      await tx.staffLedgerDocument.delete({ where: { id } });
      await audit(tx, access, { action: 'staff_payment.document_removed', entityType: 'STAFF_PAYMENT', entityId: doc.entryId, meta: { documentId: id } });
      return doc.storageKey;
    });
    await this.storage.remove([key]);
  }

  async documentFile(access: Access, id: string): Promise<{ mimeType: string; data: Buffer }> {
    this.requireView(access);
    const doc = await this.db.run(access, async (tx) => {
      const d = await tx.staffLedgerDocument.findUnique({ where: { id } });
      if (!d) throw new NotFoundException('Belge bulunamadı.');
      const row = await this.load(tx, d.entryId);
      await this.person(tx, access, PAYROLL_VIEW, row.membershipId);
      return d;
    });
    try {
      return { mimeType: doc.mimeType, data: await this.storage.read(doc.storageKey) };
    } catch {
      throw new NotFoundException('Belge dosyası bulunamadı.');
    }
  }
}
