/**
 * Merkez ofis muhasebesi ve şube ücret çizelgesi (k-merkez).
 *
 *  - Cari: genel merkez ile her şube arasında hareket. Artı tutar şubenin
 *    merkeze borcu, eksi alacağı. Elle borç/ödeme/düzeltme, şubeler arası
 *    mahsup fişi (bir şubenin alacağı, diğerinin borcu; tek grup), ortak
 *    giderin şubelere eşit ya da ciro payına göre dağıtımı.
 *  - Dönem ekstresi: devir, hareketler, yürüyen bakiye, kapanış; şube ekstreyi
 *    onaylar ya da kendi bakiyesi, hatalı satırlar ve dosyayla itiraz eder
 *    (mutabakat kaydı).
 *  - Ücret çizelgesi: tarihli royalty, hizmet, pazarlama payı ve diğer
 *    kalemler; dönem faturası taslağı, kesme (cariye borç) ve iptal.
 *  - Merkez şubesi (ayar): ücret faturası kesilince merkez şubesinde satış,
 *    şubede alış faturası (fatura defteri, onaylı) açılır. Tek kaynak ücret
 *    faturasıdır: iki belge ondan yönetilir, iptalde birlikte iptal olur.
 *  - Ekstre yanıtı şubenindir: yalnız şubeyi kendi kapsamıyla gören yetkili
 *    (şube düzeyinde ya da merkezin dışındaki işletmede finans izni) yanıtlar;
 *    hesap düzeyindeki merkez kullanıcısı şube adına yanıt veremez.
 *
 * Okuma `FINANCE_VIEW`, yazma `FINANCE_MANAGE` ile ve şube kapsamıyla olur;
 * tek işletmeli hesapta kapalıdır. Hareket silinmez, iptal edilir.
 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { assertPeriodOpen } from '../accounting/period-lock';
import { requireBranches } from '../accounts/business-model';
import { audit } from '../audit/audit';
import { currencyCode, MixedCurrencyException } from '../sales/currency';
import { PrismaService, type Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { caseFiles, CaseFilesService, caseFileView, UploadedCaseFile } from '../finance/case-files';
import { computeInvoice } from '../finance/ledger';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { lockRows } from '../stock/stock-locks';
import { addDays, billNumber, type BillLine, computeBill, type FeeBasis, type FeeItemInput, type FeeKind, isDay, monthBounds, type RoyaltyRate, splitAmount } from './franchise-fees';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

const READ = 'FINANCE_VIEW';
const WRITE = 'FINANCE_MANAGE';
const sql = Prisma.sql;

export const ENTRY_KINDS = ['CHARGE', 'PAYMENT', 'ADJUSTMENT'] as const;
export type ManualEntryKind = (typeof ENTRY_KINDS)[number];

export const KIND_LABELS: Record<string, string> = {
  CHARGE: 'Borç',
  PAYMENT: 'Ödeme',
  TRANSFER: 'Şubeler arası mahsup',
  SHARED_COST: 'Ortak gider payı',
  ADJUSTMENT: 'Düzeltme',
  FEE_BILL: 'Ücret faturası',
};

const toDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayOf = (d: Date) => d.toISOString().slice(0, 10);

interface BranchInfo {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
  currency: string;
}

/**
 * Merkez ofis yazma işi (hareket, mahsup, ücret, fatura) işletme düzeyinde
 * yetki ister: şube düzeyinde finans yönetimi olan şube müdürü kendi ücretini
 * ya da carisini değiştiremez; yalnız görür ve ekstreye yanıt verir.
 */
export function canWrite(access: Access, b: { businessId: string }): boolean {
  return access.coversBusiness(WRITE, b.businessId);
}

/**
 * Ekstreye şube adına yanıt verebilir mi? Şubeyi finans görme izniyle kapsamalı
 * ve merkez kullanıcısı olmamalı: hesap düzeyinde izin ya da merkez şubesinin
 * işletmesini kapsayan işletme düzeyinde izin merkez sayılır.
 */
export function canAnswerStatement(access: Access, b: { id: string; businessId: string }, hq: { businessId: string } | null): boolean {
  if (!access.coversBranch(READ, b)) return false;
  const scope = access.scopeOf(READ);
  if (scope === 'BRANCH') return true;
  if (scope === 'BUSINESS') return !!hq && hq.businessId !== b.businessId;
  return false;
}

export const HQ_MISSING = tmsg('Önce merkez şubesini seçin (Faturalar > Fatura ayarları); ücret faturası merkezde satış, şubede alış faturası olarak yazılır.');

/** Tarih alanı biçim iletileri (alan adıyla birlikte sözlükte). */
const DAY_FORMAT: Record<string, string> = {
  Başlangıç: tmsg('Başlangıç YYYY-AA-GG biçiminde olmalı.'),
  Bitiş: tmsg('Bitiş YYYY-AA-GG biçiminde olmalı.'),
  Tarih: tmsg('Tarih YYYY-AA-GG biçiminde olmalı.'),
  'Geçerlilik başlangıcı': tmsg('Geçerlilik başlangıcı YYYY-AA-GG biçiminde olmalı.'),
  'Geçerlilik bitişi': tmsg('Geçerlilik bitişi YYYY-AA-GG biçiminde olmalı.'),
};

function requireDay(s: string | undefined, label: string): string {
  if (!s || !isDay(s)) throw new BadRequestException(DAY_FORMAT[label] ?? tmsg('{alan} YYYY-AA-GG biçiminde olmalı.', { alan: label }));
  return s;
}

function requireRange(from?: string, to?: string) {
  const f = requireDay(from, 'Başlangıç');
  const t = requireDay(to, 'Bitiş');
  if (f > t) throw new BadRequestException('Başlangıç bitişten sonra olamaz.');
  return { from: f, to: t };
}

@Injectable()
export class FranchiseOfficeService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: CaseFilesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Ortak
  // ---------------------------------------------------------------------------

  private async branches(tx: Tx, access: Access, permission: string): Promise<BranchInfo[]> {
    await requireBranches(tx, access.accountId);
    const where = access.branchWhere(permission);
    if (!where) throw new ForbiddenException('Merkez ofis muhasebesini görme yetkiniz yok.');
    const hq = (await this.settings(tx)).hqBranchId;
    const rows = (await tx.branch.findMany({ where: { AND: [where, { archivedAt: null }] }, select: { id: true, name: true, businessId: true, business: { select: { name: true, currency: true } } }, orderBy: { name: 'asc' } })).filter((b) => b.id !== hq && (permission !== WRITE || canWrite(access, b)));
    return rows.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name, currency: currencyCode(b.business.currency) }));
  }

  private async branch(tx: Tx, access: Access, branchId: string, permission: string): Promise<BranchInfo> {
    await requireBranches(tx, access.accountId);
    const b = await tx.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true, businessId: true, archivedAt: true, business: { select: { name: true, currency: true } } } });
    if (!b) throw new NotFoundException('Şube bulunamadı.');
    if ((await this.settings(tx)).hqBranchId === b.id) throw new BadRequestException('Merkez şubesinin merkez carisi tutulmaz.');
    if (!(permission === WRITE ? canWrite(access, b) : access.coversBranch(permission, { id: b.id, businessId: b.businessId }))) {
      throw new ForbiddenException(permission === WRITE ? 'Bu şubenin merkez carisine yazamazsınız.' : 'Bu şubenin merkez carisini göremezsiniz.');
    }
    return { id: b.id, name: b.name, businessId: b.businessId, businessName: b.business.name, currency: currencyCode(b.business.currency) };
  }

  /** Hesabın merkez ofis ayarı (yoksa varsayılan). */
  private async settings(tx: Tx): Promise<{ hqBranchId: string | null; vatRate: number }> {
    const s = await tx.franchiseOfficeSettings.findFirst({ select: { hqBranchId: true, vatRate: true } });
    return { hqBranchId: s?.hqBranchId ?? null, vatRate: s?.vatRate ?? 20 };
  }

  private async hqBranch(tx: Tx) {
    const { hqBranchId } = await this.settings(tx);
    return hqBranchId ? tx.branch.findUnique({ where: { id: hqBranchId }, select: { id: true, name: true, businessId: true } }) : null;
  }

  getSettings(access: Access) {
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      if (!access.has(READ)) throw new ForbiddenException('Merkez ofis muhasebesini görme yetkiniz yok.');
      const s = await this.settings(tx);
      const hq = await this.hqBranch(tx);
      const all = access.scopeOf(READ) === 'ACCOUNT' ? await tx.branch.findMany({ where: { archivedAt: null }, select: { id: true, name: true, business: { select: { name: true } } }, orderBy: { name: 'asc' } }) : [];
      return {
        hqBranchId: s.hqBranchId,
        hqBranchName: hq?.name ?? null,
        vatRate: s.vatRate,
        canManage: access.scopeOf(WRITE) === 'ACCOUNT',
        branches: all.map((b) => ({ id: b.id, name: b.name, businessName: b.business.name })),
      };
    });
  }

  /** Merkez şubesi ve KDV oranı: yalnız hesap düzeyinde finans yöneticisi. */
  saveSettings(access: Access, dto: { hqBranchId: string | null; vatRate: number }) {
    if (!Number.isInteger(dto.vatRate) || dto.vatRate < 0 || dto.vatRate > 100) throw new BadRequestException('KDV oranı 0 ile 100 arasında tam sayı olmalı.');
    return this.db.run(access, async (tx) => {
      await requireBranches(tx, access.accountId);
      if (access.scopeOf(WRITE) !== 'ACCOUNT') throw new ForbiddenException('Merkez ofis ayarını yalnız hesap düzeyinde finans yöneticisi değiştirir.');
      if (dto.hqBranchId) {
        const b = await tx.branch.findUnique({ where: { id: dto.hqBranchId }, select: { archivedAt: true } });
        if (!b || b.archivedAt) throw new NotFoundException('Şube bulunamadı.');
        const busy = await tx.franchiseFeeItem.count({ where: { branchId: dto.hqBranchId, archivedAt: null } });
        if (busy) throw new ConflictException('Bu şubenin ücret kalemleri var; merkez şubesi kendine ücret faturası kesemez. Önce kalemleri arşivleyin.');
        const entries = await tx.franchiseLedgerEntry.count({ where: { branchId: dto.hqBranchId, voidedAt: null } });
        if (entries) throw new ConflictException('Bu şubenin merkez carisinde hareket var; merkez şubesi seçilemez. Hareketleri ekstreden iptal edin ya da merkez için ayrı bir şube seçin.');
      }
      const updatedByName = await this.myName(tx, access);
      const data = { hqBranchId: dto.hqBranchId, vatRate: dto.vatRate, updatedByName };
      await tx.franchiseOfficeSettings.upsert({ where: { accountId: access.accountId }, create: { ...data, accountId: access.accountId }, update: data });
      await audit(tx, access, { action: 'franchise.settings_saved', entityType: 'ACCOUNT', entityId: access.accountId, meta: { hqBranchId: dto.hqBranchId, vatRate: dto.vatRate } });
      return { ok: true };
    });
  }

  private async myName(tx: Tx, access: Access) {
    const me = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
    return me?.fullName ?? 'Kullanıcı';
  }

  /**
   * Şube başına günlük net ciro (iadeler düşülmüş, ciro dışı satırlar hariç), yalnız işletmenin para biriminde:
   * telif yüzdesi iki birimin toplamından hesaplanmaz. Sayılmayan birimler `other` içindedir.
   */
  private async dailyNet(tx: Tx, branchIds: string[], from: string, to: string) {
    const out = { net: new Map<string, Map<string, number>>(), currency: new Map<string, string>(), other: new Map<string, string[]>() };
    if (!branchIds.length) return out;
    for (const b of await tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, business: { select: { currency: true } } } })) out.currency.set(b.id, currencyCode(b.business.currency));
    const rows = await tx.$queryRaw<{ br: string; d: string; unit: string; net: number }[]>(sql`
      SELECT s.branch_id::text AS br, to_char(s.business_date, 'YYYY-MM-DD') AS d, upper(trim(s.currency)) AS unit,
        COALESCE(SUM(CASE WHEN s.type = 'RETURN' THEN -(s.total - s.non_revenue_total) ELSE (s.total - s.non_revenue_total) END), 0)::float8 AS net
      FROM sales s
      WHERE s.branch_id = ANY(${branchIds}::uuid[]) AND s.status = 'COMPLETED' AND s.business_date >= ${from}::date AND s.business_date <= ${to}::date
      GROUP BY 1, 2, 3`);
    for (const r of rows) {
      if (r.unit !== out.currency.get(r.br)) {
        out.other.set(r.br, [...new Set([...(out.other.get(r.br) ?? []), r.unit])].sort());
        continue;
      }
      if (!out.net.has(r.br)) out.net.set(r.br, new Map());
      out.net.get(r.br)!.set(r.d, Number(r.net));
    }
    return out;
  }

  // ---------------------------------------------------------------------------
  // Bakiyeler ve ekstre
  // ---------------------------------------------------------------------------

  balances(access: Access) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access, READ);
      const ids = branches.map((b) => b.id);
      const [sums, drafts, acks] = await Promise.all([
        ids.length
          ? tx.$queryRaw<{ br: string; balance: number; debit: number; credit: number; last: string | null; n: number }[]>(sql`
              SELECT e.branch_id::text AS br, COALESCE(SUM(e.amount), 0)::float8 AS balance,
                COALESCE(SUM(e.amount) FILTER (WHERE e.amount > 0), 0)::float8 AS debit,
                COALESCE(-SUM(e.amount) FILTER (WHERE e.amount < 0), 0)::float8 AS credit,
                to_char(MAX(e.entry_date), 'YYYY-MM-DD') AS last, COUNT(*)::int AS n
              FROM franchise_ledger_entries e WHERE e.branch_id = ANY(${ids}::uuid[]) AND e.voided_at IS NULL GROUP BY 1`)
          : Promise.resolve([]),
        tx.franchiseFeeBill.groupBy({ by: ['branchId'], where: { branchId: { in: ids }, status: 'DRAFT' }, _count: { _all: true } }),
        tx.franchiseStatementAck.findMany({ where: { branchId: { in: ids } }, orderBy: { toDay: 'desc' }, select: { branchId: true, status: true, fromDay: true, toDay: true, userName: true, createdAt: true } }),
      ]);
      const sum = new Map(sums.map((s) => [s.br, s]));
      const draft = new Map(drafts.map((d) => [d.branchId, d._count._all]));
      const lastAck = new Map<string, (typeof acks)[number]>();
      for (const a of acks) if (!lastAck.has(a.branchId)) lastAck.set(a.branchId, a);
      const rows = branches.map((b) => {
        const s = sum.get(b.id);
        const a = lastAck.get(b.id);
        return {
          branchId: b.id,
          branchName: b.name,
          businessName: b.businessName,
          balance: s ? Number(s.balance) : 0,
          debit: s ? Number(s.debit) : 0,
          credit: s ? Number(s.credit) : 0,
          entryCount: s?.n ?? 0,
          lastEntryDate: s?.last ?? null,
          draftBills: draft.get(b.id) ?? 0,
          lastAck: a ? { status: a.status, fromDay: dayOf(a.fromDay), toDay: dayOf(a.toDay), userName: a.userName, at: a.createdAt } : null,
          canManage: canWrite(access, b),
        };
      });
      return {
        rows,
        totals: {
          receivable: rows.reduce((a, r) => a + Math.max(0, r.balance), 0),
          payable: rows.reduce((a, r) => a + Math.max(0, -r.balance), 0),
          net: rows.reduce((a, r) => a + r.balance, 0),
          disputed: rows.filter((r) => r.lastAck?.status === 'DISPUTED').length,
        },
      };
    });
  }

  statement(access: Access, branchId: string, q: { from?: string; to?: string }) {
    const { from, to } = requireRange(q.from, q.to);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, branchId, READ);
      const [opening, entries, ack] = await Promise.all([
        tx.franchiseLedgerEntry.aggregate({ where: { branchId, voidedAt: null, entryDate: { lt: toDate(from) } }, _sum: { amount: true } }),
        tx.franchiseLedgerEntry.findMany({ where: { branchId, entryDate: { gte: toDate(from), lte: toDate(to) } }, orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }] }),
        tx.franchiseStatementAck.findUnique({ where: { branchId_fromDay_toDay: { branchId, fromDay: toDate(from), toDay: toDate(to) } } }),
      ]);
      const groupIds = [...new Set(entries.map((e) => e.groupId).filter((g): g is string => !!g))];
      const partners = groupIds.length
        ? await tx.franchiseLedgerEntry.findMany({ where: { groupId: { in: groupIds }, branchId: { not: branchId } }, select: { groupId: true, branchId: true } })
        : [];
      const partnerBranches = partners.length ? await tx.branch.findMany({ where: { id: { in: [...new Set(partners.map((p) => p.branchId))] } }, select: { id: true, name: true } }) : [];
      const bname = new Map(partnerBranches.map((b) => [b.id, b.name]));
      const partnerOf = new Map<string, string[]>();
      for (const p of partners) partnerOf.set(p.groupId!, [...(partnerOf.get(p.groupId!) ?? []), bname.get(p.branchId) ?? 'Şube']);
      let balance = opening._sum.amount ?? 0;
      let debit = 0;
      let credit = 0;
      const disputed = new Set(ack?.status === 'DISPUTED' ? (ack.entryIds as string[]) : []);
      const files = ack ? ((await caseFiles(tx, 'STATEMENT', [ack.id])).get(ack.id) ?? []) : [];
      const lines = entries.map((e) => {
        const live = !e.voidedAt;
        if (live) {
          balance += e.amount;
          if (e.amount > 0) debit += e.amount;
          else credit -= e.amount;
        }
        return {
          id: e.id,
          date: dayOf(e.entryDate),
          kind: e.kind,
          kindLabel: labelText(KIND_LABELS[e.kind]) ?? e.kind,
          description: e.description,
          reference: e.reference,
          debit: e.amount > 0 ? e.amount : 0,
          credit: e.amount < 0 ? -e.amount : 0,
          balance: live ? balance : null,
          groupId: e.groupId,
          billId: e.billId,
          partners: e.groupId ? (partnerOf.get(e.groupId) ?? []) : [],
          createdByName: e.createdByName,
          voided: !live,
          /** Şube bu satırı hatalı buldu. */
          disputed: disputed.has(e.id),
          voidReason: e.voidReason,
        };
      });
      return {
        branch: { id: branch.id, name: branch.name, businessName: branch.businessName },
        from,
        to,
        opening: opening._sum.amount ?? 0,
        debit,
        credit,
        closing: balance,
        lines,
        ack: ack ? { status: ack.status, note: ack.note, userName: ack.userName, at: ack.updatedAt, closingBalance: ack.closingBalance, changed: ack.closingBalance !== balance, reportedBalance: ack.reportedBalance, difference: ack.reportedBalance === null ? null : ack.reportedBalance - ack.closingBalance, entryIds: [...disputed], files: files.map(caseFileView) } : null,
        /** İtirazda şubenin kendi bakiyesi, hatalı satırlar ve dosya kabul edilir. */
        acceptsReportedBalance: true,
        canManage: canWrite(access, branch),
        canAnswer: canAnswerStatement(access, branch, await this.hqBranch(tx)),
      };
    });
  }

  answerStatement(access: Access, branchId: string, dto: { from: string; to: string; status: 'CONFIRMED' | 'DISPUTED'; note?: string | null; reportedBalance?: number | null; entryIds?: string[] }) {
    const { from, to } = requireRange(dto.from, dto.to);
    const note = dto.note?.trim() || null;
    const entryIds = [...new Set(dto.entryIds ?? [])];
    const reportedBalance = dto.reportedBalance ?? null;
    if (dto.status === 'DISPUTED' && !note && reportedBalance === null && !entryIds.length) throw new BadRequestException('İtirazın nedenini yazın.');
    if (dto.status === 'CONFIRMED' && (reportedBalance !== null || entryIds.length)) throw new BadRequestException('Onaylanan ekstreye farklı bakiye ya da hatalı satır yazılmaz; itiraz seçin.');
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, branchId, READ);
      if (!canAnswerStatement(access, branch, await this.hqBranch(tx))) {
        throw new ForbiddenException('Ekstreye yalnız şubenin kendi yetkilisi yanıt verir; merkez kullanıcısı şube adına onaylayamaz ya da itiraz edemez.');
      }
      const agg = await tx.franchiseLedgerEntry.aggregate({ where: { branchId, voidedAt: null, entryDate: { lte: toDate(to) } }, _sum: { amount: true } });
      const closing = agg._sum.amount ?? 0;
      if (reportedBalance === closing && !note && !entryIds.length) throw new BadRequestException('Yazdığınız bakiye ekstreyle aynı; itiraz yerine onaylayın.');
      if (entryIds.length && (await tx.franchiseLedgerEntry.count({ where: { id: { in: entryIds }, branchId, voidedAt: null, entryDate: { gte: toDate(from), lte: toDate(to) } } })) !== entryIds.length) throw new BadRequestException('Seçilen satırlardan biri bu ekstrede yok; sayfayı yenileyin.');
      const userName = await this.myName(tx, access);
      const key = { branchId_fromDay_toDay: { branchId, fromDay: toDate(from), toDay: toDate(to) } };
      const saved = await tx.franchiseStatementAck.upsert({
        where: key,
        create: { accountId: access.accountId, branchId, fromDay: toDate(from), toDay: toDate(to), closingBalance: closing, status: dto.status, note, reportedBalance, entryIds, userId: access.userId, userName },
        update: { closingBalance: closing, status: dto.status, note, reportedBalance, entryIds, userId: access.userId, userName },
      });
      await audit(tx, access, { action: 'franchise.statement_answered', entityType: 'BRANCH', entityId: branchId, meta: { branch: branch.name, from, to, status: dto.status, closing, ...(reportedBalance === null ? {} : { reportedBalance }), ...(entryIds.length ? { entries: entryIds.length } : {}) } });
      if (dto.status === 'DISPUTED') {
        const range = `${from} – ${to}`;
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'FINANCE_STATEMENT_DISPUTED',
          title: (l) => t(l, 'Şube ekstreye itiraz etti: {sube}', { sube: branch.name }),
          body: (note ? `${range} · ${note}` : range).slice(0, 300),
          entityType: 'BRANCH',
          entityId: branchId,
          branchId,
          recipients: (await memberAccesses(tx, access.accountId)).filter((a) => canWrite(a, branch)).map((a) => a.membershipId),
          exclude: access.membershipId,
        });
      }
      return { status: saved.status, closingBalance: saved.closingBalance, userName: saved.userName, at: saved.updatedAt };
    });
  }

  /** İtirazın dosyası (şubenin kendi ekstresi): önce itiraz kaydedilir, sonra dosya eklenir. */
  addStatementFile(access: Access, branchId: string, q: { from?: string; to?: string }, file: UploadedCaseFile | undefined) {
    const { from, to } = requireRange(q.from, q.to);
    return this.files.add(access, 'STATEMENT', file, async (tx) => {
      const branch = await this.branch(tx, access, branchId, READ);
      if (!canAnswerStatement(access, branch, await this.hqBranch(tx))) throw new ForbiddenException('Ekstreye dosyayı yalnız şubenin kendi yetkilisi ekler.');
      const ack = await tx.franchiseStatementAck.findUnique({ where: { branchId_fromDay_toDay: { branchId, fromDay: toDate(from), toDay: toDate(to) } } });
      if (ack?.status !== 'DISPUTED') throw new ConflictException('Önce ekstreye itiraz edin, sonra dosyayı ekleyin.');
      return ack.id;
    }, (tx, f) => audit(tx, access, { action: 'finance.document_added', entityType: 'BRANCH', entityId: branchId, meta: { from, to, documentId: f.id, mimeType: f.mimeType, sizeBytes: f.sizeBytes } }));
  }

  async statementFile(access: Access, branchId: string, fileId: string) {
    const f = await this.db.run(access, async (tx) => {
      await this.branch(tx, access, branchId, READ);
      const row = await tx.financeCaseFile.findFirst({ where: { id: fileId, ownerType: 'STATEMENT' } });
      if (!row || !(await tx.franchiseStatementAck.count({ where: { id: row.ownerId, branchId } }))) throw new NotFoundException('Belge bulunamadı.');
      return row;
    });
    return this.files.read(f);
  }

  // ---------------------------------------------------------------------------
  // Hareketler: elle, mahsup, ortak gider, iptal
  // ---------------------------------------------------------------------------

  createEntry(access: Access, dto: { branchId: string; kind: ManualEntryKind; entryDate: string; amount: number; side?: 'DEBIT' | 'CREDIT'; description: string; reference?: string | null; clientRequestId?: string | null }) {
    const day = requireDay(dto.entryDate, 'Tarih');
    const description = dto.description.trim();
    if (!description) throw new BadRequestException('Açıklama boş olamaz.');
    let sign: 1 | -1;
    if (dto.kind === 'CHARGE') sign = 1;
    else if (dto.kind === 'PAYMENT') sign = -1;
    else if (dto.side === 'DEBIT' || dto.side === 'CREDIT') sign = dto.side === 'DEBIT' ? 1 : -1;
    else throw new BadRequestException('Düzeltmede borç ya da alacak tarafını seçin.');
    const request = requestKey(access, ['franchise-entry'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId, WRITE);
      if (request && (await seenRequest(tx, access, request))) {
        const [old] = await this.written(tx, { id: request.id });
        return { id: old.id, amount: old.amount, duplicate: true };
      }
      const createdByName = await this.myName(tx, access);
      const e = await tx.franchiseLedgerEntry.create({
        data: { id: request?.id, accountId: access.accountId, branchId: branch.id, entryDate: toDate(day), kind: dto.kind, amount: sign * dto.amount, description, reference: dto.reference?.trim() || null, createdById: access.userId, createdByName },
      });
      await audit(tx, access, { action: 'franchise.entry_created', entityType: 'FRANCHISE_ENTRY', entityId: e.id, meta: { branch: branch.name, kind: dto.kind, amount: e.amount, date: day }, request });
      return { id: e.id, amount: e.amount };
    }));
  }

  /** İsteğin ilk seferde yazdığı satırlar; sonradan iptal edildiyse tekrar onu geri getirmez. */
  private async written(tx: Tx, where: { id: string } | { groupId: string }) {
    const rows = await tx.franchiseLedgerEntry.findMany({ where: { ...where, voidedAt: null } });
    return rows.length ? rows : requestReused();
  }

  /**
   * Şubeler arası mahsup: `fromBranch` mal ya da hizmeti verdi (merkezden
   * alacaklanır), `toBranch` aldı (merkeze borçlanır). İki satır tek gruptur.
   */
  createTransfer(access: Access, dto: { fromBranchId: string; toBranchId: string; entryDate: string; amount: number; description: string; reference?: string | null; clientRequestId?: string | null }) {
    const day = requireDay(dto.entryDate, 'Tarih');
    if (dto.fromBranchId === dto.toBranchId) throw new BadRequestException('Mahsup iki ayrı şube arasında yapılır.');
    const description = dto.description.trim();
    if (!description) throw new BadRequestException('Açıklama boş olamaz.');
    const request = requestKey(access, ['franchise-transfer'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const from = await this.branch(tx, access, dto.fromBranchId, WRITE);
      const to = await this.branch(tx, access, dto.toBranchId, WRITE);
      if (request && (await seenRequest(tx, access, request))) {
        await this.written(tx, { groupId: request.id });
        return { groupId: request.id, duplicate: true };
      }
      const createdByName = await this.myName(tx, access);
      // Grubun kimliği ilk satırın da birincil anahtarıdır: aynı istek ikinci grup açamaz.
      const groupId = request?.id ?? crypto.randomUUID();
      const reference = dto.reference?.trim() || null;
      const base = { accountId: access.accountId, entryDate: toDate(day), kind: 'TRANSFER', reference, groupId, createdById: access.userId, createdByName };
      await tx.franchiseLedgerEntry.createMany({
        data: [
          { ...base, id: request?.id, branchId: from.id, amount: -dto.amount, description: `${description} (→ ${to.name})` },
          { ...base, branchId: to.id, amount: dto.amount, description: `${description} (← ${from.name})` },
        ],
      });
      await audit(tx, access, { action: 'franchise.transfer_created', entityType: 'FRANCHISE_GROUP', entityId: groupId, meta: { from: from.name, to: to.name, amount: dto.amount, date: day }, request });
      return { groupId };
    }));
  }

  private async sharedPlan(tx: Tx, access: Access, dto: { branchIds: string[]; amount: number; method: 'EQUAL' | 'REVENUE'; revenueFrom?: string; revenueTo?: string }) {
    const ids = [...new Set(dto.branchIds)];
    if (ids.length < 2) throw new BadRequestException('Ortak gider en az iki şubeye dağıtılır.');
    const branches: BranchInfo[] = [];
    for (const id of ids) branches.push(await this.branch(tx, access, id, WRITE));
    let weights = branches.map((b) => ({ id: b.id, weight: 1 }));
    let range: { from: string; to: string } | null = null;
    if (dto.method === 'REVENUE') {
      range = requireRange(dto.revenueFrom, dto.revenueTo);
      const daily = await this.dailyNet(tx, ids, range.from, range.to);
      // Payları ciro belirler: birimler farklıysa oran kurulamaz.
      const units = [...new Set([...daily.currency.values(), ...[...daily.other.values()].flat()])].sort();
      if (units.length > 1) throw new MixedCurrencyException(units);
      weights = branches.map((b) => ({ id: b.id, weight: [...(daily.net.get(b.id)?.values() ?? [])].reduce((a, n) => a + n, 0) }));
      if (weights.every((w) => w.weight <= 0)) throw new BadRequestException('Seçilen aralıkta bu şubelerin cirosu yok; eşit dağıtımı seçin.');
    }
    const split = splitAmount(dto.amount, weights);
    const totalWeight = weights.reduce((a, w) => a + Math.max(0, w.weight), 0);
    return {
      method: dto.method,
      range,
      rows: branches.map((b, i) => ({ branchId: b.id, branchName: b.name, weight: weights[i].weight, share: totalWeight ? Math.round((Math.max(0, weights[i].weight) / totalWeight) * 1000) / 10 : 0, amount: split[i].amount })),
    };
  }

  previewSharedCost(access: Access, dto: { branchIds: string[]; amount: number; method: 'EQUAL' | 'REVENUE'; revenueFrom?: string; revenueTo?: string }) {
    return this.db.run(access, (tx) => this.sharedPlan(tx, access, dto));
  }

  createSharedCost(access: Access, dto: { branchIds: string[]; entryDate: string; amount: number; method: 'EQUAL' | 'REVENUE'; revenueFrom?: string; revenueTo?: string; description: string; reference?: string | null; clientRequestId?: string | null }) {
    const day = requireDay(dto.entryDate, 'Tarih');
    const description = dto.description.trim();
    if (!description) throw new BadRequestException('Açıklama boş olamaz.');
    const request = requestKey(access, ['franchise-shared-cost'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const plan = await this.sharedPlan(tx, access, dto);
      if (request && (await seenRequest(tx, access, request))) {
        // Ciro sonradan değişse de ilk yazılan paylar gösterilir.
        const shares = new Map((await this.written(tx, { groupId: request.id })).map((e) => [e.branchId, e.amount]));
        return { groupId: request.id, rows: plan.rows.map((r) => ({ ...r, amount: shares.get(r.branchId) ?? 0 })), duplicate: true };
      }
      const createdByName = await this.myName(tx, access);
      const groupId = request?.id ?? crypto.randomUUID();
      const note = dto.method === 'REVENUE' ? `ciro payı %` : 'eşit pay';
      await tx.franchiseLedgerEntry.createMany({
        data: plan.rows
          .filter((r) => r.amount > 0)
          .map((r, i) => ({
            id: i ? undefined : request?.id,
            accountId: access.accountId,
            branchId: r.branchId,
            entryDate: toDate(day),
            kind: 'SHARED_COST',
            amount: r.amount,
            description: `${description} (${dto.method === 'REVENUE' ? `${note}${r.share.toLocaleString('tr-TR')}` : note})`,
            reference: dto.reference?.trim() || null,
            groupId,
            createdById: access.userId,
            createdByName,
          })),
      });
      await audit(tx, access, { action: 'franchise.shared_cost_created', entityType: 'FRANCHISE_GROUP', entityId: groupId, meta: { amount: dto.amount, method: dto.method, branches: plan.rows.length, date: day }, request });
      return { groupId, rows: plan.rows };
    }));
  }

  voidEntry(access: Access, id: string, reason: string) {
    const why = reason.trim();
    if (!why) throw new BadRequestException('İptal nedenini yazın.');
    return this.db.run(access, async (tx) => {
      const e = await tx.franchiseLedgerEntry.findUnique({ where: { id } });
      if (!e) throw new NotFoundException('Hareket bulunamadı.');
      if (e.voidedAt) throw new ConflictException('Hareket zaten iptal edilmiş.');
      if (e.kind === 'FEE_BILL') throw new BadRequestException('Ücret faturasının hareketi faturayı iptal ederek kaldırılır.');
      const group = e.groupId ? await tx.franchiseLedgerEntry.findMany({ where: { groupId: e.groupId } }) : [e];
      for (const g of group) await this.branch(tx, access, g.branchId, WRITE);
      const by = await this.myName(tx, access);
      const n = await tx.franchiseLedgerEntry.updateMany({ where: { id: { in: group.map((g) => g.id) }, voidedAt: null }, data: { voidedAt: new Date(), voidedByName: by, voidReason: why } });
      await audit(tx, access, { action: 'franchise.entry_voided', entityType: 'FRANCHISE_ENTRY', entityId: id, meta: { reason: why, count: n.count, kind: e.kind } });
      return { voided: n.count };
    });
  }

  // ---------------------------------------------------------------------------
  // Ücret çizelgesi
  // ---------------------------------------------------------------------------

  fees(access: Access, q: { branchId?: string; archived?: boolean }) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access, READ);
      const ids = q.branchId ? branches.filter((b) => b.id === q.branchId).map((b) => b.id) : branches.map((b) => b.id);
      const [items, rates] = await Promise.all([
        tx.franchiseFeeItem.findMany({ where: { branchId: { in: ids }, ...(q.archived ? {} : { archivedAt: null }) }, orderBy: [{ validFrom: 'desc' }, { createdAt: 'asc' }] }),
        tx.branchRoyaltyRate.findMany({ where: { branchId: { in: ids }, validFrom: { lte: new Date() } }, select: { branchId: true, rateBp: true }, orderBy: { validFrom: 'asc' } }),
      ]);
      const bname = new Map(branches.map((b) => [b.id, b]));
      // Sıralı okunduğu için her şubede bugün geçerli (en son başlayan) oran kalır.
      const rate = new Map(rates.map((r) => [r.branchId, r.rateBp]));
      return {
        branches: branches.filter((b) => ids.includes(b.id)).map((b) => ({ id: b.id, name: b.name, businessName: b.businessName, royaltyPercent: rate.has(b.id) ? rate.get(b.id)! / 100 : null, canManage: canWrite(access, b) })),
        items: items.map((i) => ({
          id: i.id,
          branchId: i.branchId,
          branchName: bname.get(i.branchId)?.name ?? '',
          kind: i.kind,
          name: i.name,
          basis: i.basis,
          percent: i.rateBp === null ? null : i.rateBp / 100,
          amount: i.amount,
          minAmount: i.minAmount,
          validFrom: dayOf(i.validFrom),
          validTo: i.validTo ? dayOf(i.validTo) : null,
          archived: !!i.archivedAt,
        })),
      };
    });
  }

  private feeData(dto: { kind: FeeKind; name: string; basis: FeeBasis; percent?: number | null; amount?: number | null; minAmount?: number | null; validFrom: string; validTo?: string | null }) {
    const validFrom = requireDay(dto.validFrom, 'Geçerlilik başlangıcı');
    const validTo = dto.validTo ? requireDay(dto.validTo, 'Geçerlilik bitişi') : null;
    if (validTo && validTo < validFrom) throw new BadRequestException('Geçerlilik bitişi başlangıçtan önce olamaz.');
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Kalem adı boş olamaz.');
    if (dto.basis === 'FIXED') {
      if (dto.amount === null || dto.amount === undefined) throw new BadRequestException('Sabit kalemde aylık tutarı girin.');
      return { kind: dto.kind, name, basis: dto.basis, rateBp: null, amount: dto.amount, minAmount: null, validFrom: toDate(validFrom), validTo: validTo ? toDate(validTo) : null };
    }
    let rateBp: number | null = null;
    if (dto.percent !== null && dto.percent !== undefined) {
      rateBp = Math.round(dto.percent * 100);
      if (Math.abs(rateBp - dto.percent * 100) > 1e-6 || rateBp < 0 || rateBp > 5000) throw new BadRequestException('Oran %0 ile %50 arasında, en çok iki ondalık olmalı.');
    } else if (dto.kind !== 'ROYALTY') throw new BadRequestException('Yüzde kalemde oranı girin.');
    return { kind: dto.kind, name, basis: dto.basis, rateBp, amount: null, minAmount: dto.minAmount ?? null, validFrom: toDate(validFrom), validTo: validTo ? toDate(validTo) : null };
  }

  saveFee(access: Access, id: string | null, dto: { branchId: string; kind: FeeKind; name: string; basis: FeeBasis; percent?: number | null; amount?: number | null; minAmount?: number | null; validFrom: string; validTo?: string | null }) {
    const data = this.feeData(dto);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, dto.branchId, WRITE);
      let saved;
      if (id) {
        const before = await tx.franchiseFeeItem.findUnique({ where: { id } });
        if (!before || before.archivedAt) throw new NotFoundException('Ücret kalemi bulunamadı.');
        if (before.branchId !== branch.id) throw new BadRequestException('Kalemin şubesi değiştirilemez; yeni kalem açın.');
        saved = await tx.franchiseFeeItem.update({ where: { id }, data });
      } else {
        saved = await tx.franchiseFeeItem.create({ data: { ...data, accountId: access.accountId, branchId: branch.id, createdById: access.userId } });
      }
      await audit(tx, access, { action: 'franchise.fee_saved', entityType: 'FRANCHISE_FEE', entityId: saved.id, meta: { branch: branch.name, kind: saved.kind, name: saved.name, basis: saved.basis, rateBp: saved.rateBp, amount: saved.amount, validFrom: dayOf(saved.validFrom), validTo: saved.validTo ? dayOf(saved.validTo) : null, created: !id } });
      return { id: saved.id };
    });
  }

  archiveFee(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const item = await tx.franchiseFeeItem.findUnique({ where: { id } });
      if (!item || item.archivedAt) throw new NotFoundException('Ücret kalemi bulunamadı.');
      const branch = await this.branch(tx, access, item.branchId, WRITE);
      await tx.franchiseFeeItem.update({ where: { id }, data: { archivedAt: new Date() } });
      await audit(tx, access, { action: 'franchise.fee_archived', entityType: 'FRANCHISE_FEE', entityId: id, meta: { branch: branch.name, name: item.name } });
    });
  }

  // ---------------------------------------------------------------------------
  // Dönem faturası
  // ---------------------------------------------------------------------------

  private async computeFor(tx: Tx, branchIds: string[], start: string, end: string) {
    const [items, rates, daily] = await Promise.all([
      tx.franchiseFeeItem.findMany({ where: { branchId: { in: branchIds }, archivedAt: null, validFrom: { lte: toDate(end) }, OR: [{ validTo: null }, { validTo: { gte: toDate(start) } }] } }),
      tx.branchRoyaltyRate.findMany({ where: { branchId: { in: branchIds } }, select: { branchId: true, rateBp: true, validFrom: true } }),
      this.dailyNet(tx, branchIds, start, end),
    ]);
    // Şube royalty oranı tarihlidir (s-rapor): her oran kendi günlerine uygulanır.
    const rate = new Map<string, RoyaltyRate[]>();
    for (const r of rates) rate.set(r.branchId, [...(rate.get(r.branchId) ?? []), { validFrom: dayOf(r.validFrom), rateBp: r.rateBp }]);
    const out = new Map<string, { lines: BillLine[]; total: number; netRevenue: number; itemCount: number; currency: string; otherCurrencies: string[] }>();
    for (const id of branchIds) {
      const mine: FeeItemInput[] = items
        .filter((i) => i.branchId === id)
        .map((i) => ({ id: i.id, kind: i.kind as FeeKind, name: i.name, basis: i.basis as FeeBasis, rateBp: i.rateBp, amount: i.amount, minAmount: i.minAmount, validFrom: dayOf(i.validFrom), validTo: i.validTo ? dayOf(i.validTo) : null }));
      out.set(id, { ...computeBill(mine, start, end, daily.net.get(id) ?? new Map(), rate.get(id) ?? []), itemCount: mine.length, currency: daily.currency.get(id) ?? 'TRY', otherCurrencies: daily.other.get(id) ?? [] });
    }
    return out;
  }

  previewBill(access: Access, branchId: string, month: string) {
    const { start, end } = this.month(month);
    return this.db.run(access, async (tx) => {
      const branch = await this.branch(tx, access, branchId, READ);
      const r = (await this.computeFor(tx, [branch.id], start, end)).get(branch.id)!;
      return { branchId: branch.id, branchName: branch.name, periodStart: start, periodEnd: end, ...r };
    });
  }

  private month(month: string) {
    try {
      return monthBounds(month);
    } catch (e) {
      throw new BadRequestException((e as Error).message);
    }
  }

  /**
   * Dönemin taslak faturalarını hesaplar: taslağı olmayan şubeye yeni taslak,
   * taslağı olana güncel hesap. Kesilmiş fatura değişmez. Kalemi olmayan şube atlanır.
   */
  generateBills(access: Access, dto: { month: string; branchIds?: string[] }, source: 'MANUAL' | 'AUTO' = 'MANUAL') {
    const { start, end } = this.month(dto.month);
    return this.db.run(access, async (tx) => {
      const visible = await this.branches(tx, access, WRITE);
      const targets = dto.branchIds?.length ? visible.filter((b) => dto.branchIds!.includes(b.id)) : visible;
      if (dto.branchIds?.length && targets.length !== new Set(dto.branchIds).size) throw new ForbiddenException('Seçilen şubelerden birine fatura yazamazsınız.');
      const computed = await this.computeFor(tx, targets.map((b) => b.id), start, end);
      const existing = await tx.franchiseFeeBill.findMany({ where: { branchId: { in: targets.map((b) => b.id) }, periodStart: toDate(start), periodEnd: toDate(end), status: { not: 'VOID' } } });
      const byBranch = new Map(existing.map((b) => [b.branchId, b]));
      let created = 0;
      let refreshed = 0;
      let issued = 0;
      let empty = 0;
      for (const b of targets) {
        const c = computed.get(b.id)!;
        const prev = byBranch.get(b.id);
        if (prev?.status === 'ISSUED') {
          issued += 1;
          continue;
        }
        if (!c.itemCount) {
          empty += 1;
          continue;
        }
        const data = { netRevenue: c.netRevenue, total: c.total, lines: c.lines as unknown as Prisma.InputJsonValue };
        if (prev) {
          await tx.franchiseFeeBill.update({ where: { id: prev.id }, data });
          refreshed += 1;
        } else {
          await tx.franchiseFeeBill.create({ data: { ...data, accountId: access.accountId, branchId: b.id, periodStart: toDate(start), periodEnd: toDate(end), source } });
          created += 1;
        }
      }
      if (created || refreshed) await audit(tx, access, { action: 'franchise.bills_generated', entityType: 'FRANCHISE_BILL', entityId: null, meta: { month: dto.month, created, refreshed, source } });
      return { periodStart: start, periodEnd: end, created, refreshed, skippedIssued: issued, noItems: empty };
    });
  }

  bills(access: Access, q: { month?: string; status?: string }) {
    return this.db.run(access, async (tx) => {
      const branches = await this.branches(tx, access, READ);
      const bmap = new Map(branches.map((b) => [b.id, b]));
      const range = q.month ? this.month(q.month) : null;
      const rows = await tx.franchiseFeeBill.findMany({
        where: { branchId: { in: branches.map((b) => b.id) }, ...(range ? { periodStart: toDate(range.start) } : {}), ...(q.status ? { status: q.status } : {}) },
        orderBy: [{ periodStart: 'desc' }, { createdAt: 'asc' }],
        take: 500,
      });
      const { vatRate } = await this.settings(tx);
      const other = await this.uncounted(tx, rows);
      return rows.map((r) => this.billView(r, bmap.get(r.branchId), access, vatRate, other.get(r.id)));
    });
  }

  /** Taslak faturaların döneminde sayılmayan (işletmenin biriminde olmayan) satışların birimleri; kesmeden önce söylenir. */
  private async uncounted(tx: Tx, bills: { id: string; status: string }[]): Promise<Map<string, string[]>> {
    const ids = bills.filter((b) => b.status === 'DRAFT').map((b) => b.id);
    if (!ids.length) return new Map();
    const rows = await tx.$queryRaw<{ id: string; units: string[] }[]>(sql`
      SELECT f.id::text AS id, array_agg(DISTINCT upper(trim(s.currency))) AS units
      FROM franchise_fee_bills f JOIN branches b ON b.id = f.branch_id JOIN businesses w ON w.id = b.business_id
        JOIN sales s ON s.branch_id = f.branch_id AND s.status = 'COMPLETED' AND s.business_date BETWEEN f.period_start AND f.period_end
      WHERE f.id = ANY(${ids}::uuid[]) AND upper(trim(s.currency)) <> upper(trim(w.currency))
      GROUP BY 1`);
    return new Map(rows.map((r) => [r.id, r.units]));
  }

  private billView(
    r: { id: string; branchId: string; periodStart: Date; periodEnd: Date; status: string; number: string | null; netRevenue: number; total: number; lines: Prisma.JsonValue; source: string; issuedAt: Date | null; issuedByName: string | null; voidedAt: Date | null; voidReason: string | null; updatedAt: Date; vatRate: number; vatTotal: number; grandTotal: number; salesInvoiceId: string | null; purchaseInvoiceId: string | null },
    b: BranchInfo | undefined,
    access: Access,
    vatRate: number,
    otherCurrencies: string[] = [],
  ) {
    // Taslakta KDV güncel ayarla tahmin edilir; kesilmiş faturada kesimdeki değer durur.
    const draft = r.status === 'DRAFT';
    const est = draft ? feeInvoiceCalc(r.lines as unknown as BillLine[], vatRate) : null;
    return {
      vatRate: draft ? vatRate : r.vatRate,
      vatTotal: est ? est.vatTotal : r.vatTotal,
      grandTotal: est ? est.grandTotal : r.grandTotal,
      salesInvoiceId: r.salesInvoiceId,
      purchaseInvoiceId: r.purchaseInvoiceId,
      id: r.id,
      branchId: r.branchId,
      branchName: b?.name ?? '',
      businessName: b?.businessName ?? '',
      periodStart: dayOf(r.periodStart),
      periodEnd: dayOf(r.periodEnd),
      status: r.status,
      number: r.number,
      currency: b?.currency ?? null,
      otherCurrencies,
      netRevenue: r.netRevenue,
      total: r.total,
      lines: (r.lines ?? []) as unknown as BillLine[],
      source: r.source,
      issuedAt: r.issuedAt,
      issuedByName: r.issuedByName,
      voidedAt: r.voidedAt,
      voidReason: r.voidReason,
      updatedAt: r.updatedAt,
      canManage: b ? canWrite(access, b) : false,
    };
  }

  bill(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.franchiseFeeBill.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Fatura bulunamadı.');
      const b = await this.branch(tx, access, r.branchId, READ);
      return this.billView(r, b, access, (await this.settings(tx)).vatRate, (await this.uncounted(tx, [r])).get(r.id));
    });
  }

  /**
   * Faturayı keser: numara alır, merkez şubesinde satış ve şubede alış
   * faturası (onaylı, şubeler arası belge) açılır, genel toplam (KDV dahil)
   * şubenin merkez carisine borç yazılır. Üç kayıt tek işlemdir.
   */
  issueBill(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.franchiseFeeBill.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Fatura bulunamadı.');
      const b = await this.branch(tx, access, r.branchId, WRITE);
      if (r.status !== 'DRAFT') throw new ConflictException('Yalnız taslak fatura kesilebilir.');
      if (r.total <= 0) throw new BadRequestException('Tutarı sıfır olan fatura kesilemez.');
      const hq = await this.hqBranch(tx);
      if (!hq) throw new BadRequestException(HQ_MISSING);
      const end = dayOf(r.periodEnd);
      await assertPeriodOpen(tx, hq.businessId, end);
      await assertPeriodOpen(tx, b.businessId, end);
      const { vatRate } = await this.settings(tx);
      const start = dayOf(r.periodStart);
      const prefix = billNumber(start, 0).slice(0, -4);
      const last = await tx.franchiseFeeBill.findFirst({ where: { number: { startsWith: prefix } }, orderBy: { number: 'desc' }, select: { number: true } });
      const seq = last?.number ? Number(last.number.slice(-4)) + 1 : 1;
      const number = billNumber(start, seq);
      const by = await this.myName(tx, access);
      const claimed = await tx.franchiseFeeBill.updateMany({ where: { id, status: 'DRAFT' }, data: { status: 'ISSUED', number, issuedAt: new Date(), issuedByName: by } });
      if (!claimed.count) throw new ConflictException('Fatura bu arada değişti; sayfayı yenileyin.');
      const lines = ((r.lines ?? []) as unknown as BillLine[]).filter((l) => l.amount > 0);
      const calc = feeInvoiceCalc(lines, vatRate);
      const now = new Date();
      const description = `Merkez ofis ücret faturası ${number} (${start} – ${end})`;
      const make = async (kind: 'SALES' | 'PURCHASE', branch: { id: string; businessId: string }, counterBranchId: string) => {
        const inv = await tx.ledgerInvoice.create({
          data: {
            accountId: access.accountId,
            businessId: branch.businessId,
            branchId: branch.id,
            kind,
            status: 'APPROVED',
            partyType: 'BRANCH',
            counterBranchId,
            documentNo: number,
            documentDate: r.periodEnd,
            description,
            franchiseFeeBillId: r.id,
            subtotal: calc.subtotal,
            lineDiscountTotal: calc.lineDiscountTotal,
            discount: calc.discount,
            otvTotal: calc.otvTotal,
            vatTotal: calc.vatTotal,
            grandTotal: calc.grandTotal,
            vatBreakdown: calc.vatBreakdown as unknown as Prisma.InputJsonValue,
            createdById: access.membershipId,
            createdByName: by,
            decidedAt: now,
            decidedById: access.membershipId,
            decidedByName: by,
          },
        });
        await tx.ledgerInvoiceLine.createMany({
          data: lines.map((l, i) => ({
            accountId: access.accountId,
            invoiceId: inv.id,
            sortOrder: i,
            productName: `${l.name} (${l.from} – ${l.to})`.slice(0, 200),
            quantity: 1,
            unit: 'Adet',
            unitPrice: l.amount,
            vatRate,
            ...calc.lines[i],
          })),
        });
        return inv.id;
      };
      const salesInvoiceId = await make('SALES', hq, b.id);
      const purchaseInvoiceId = await make('PURCHASE', b, hq.id);
      await tx.franchiseFeeBill.update({ where: { id }, data: { vatRate, vatTotal: calc.vatTotal, grandTotal: calc.grandTotal, salesInvoiceId, purchaseInvoiceId } });
      await tx.franchiseLedgerEntry.create({
        data: { accountId: access.accountId, branchId: r.branchId, entryDate: r.periodEnd, kind: 'FEE_BILL', amount: calc.grandTotal, description: `Ücret faturası ${number} (${start} – ${end})`, reference: number, billId: r.id, createdById: access.userId, createdByName: by },
      });
      await audit(tx, access, { action: 'franchise.bill_issued', entityType: 'FRANCHISE_BILL', entityId: id, meta: { branch: b.name, hq: hq.name, number, total: r.total, vatTotal: calc.vatTotal, grandTotal: calc.grandTotal, invoices: [salesInvoiceId, purchaseInvoiceId] } });
      return { id, number, total: r.total, vatTotal: calc.vatTotal, grandTotal: calc.grandTotal, salesInvoiceId, purchaseInvoiceId };
    });
  }

  /** İptal: cari hareketi ve iki fatura belgesi birlikte iptal olur (kayıt olarak durur). */
  voidBill(access: Access, id: string, reason: string) {
    const why = reason.trim();
    if (!why) throw new BadRequestException('İptal nedenini yazın.');
    return this.db.run(access, async (tx) => {
      const r = await tx.franchiseFeeBill.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Fatura bulunamadı.');
      const b = await this.branch(tx, access, r.branchId, WRITE);
      if (r.status === 'VOID') throw new ConflictException('Fatura zaten iptal edilmiş.');
      // İki belge ve itiraz kabulünde kesilmiş fark faturaları; kabul sürerken iptal beklesin diye kilitlenir.
      await lockRows(tx, 'ledger_invoices', [r.salesInvoiceId, r.purchaseInvoiceId].filter((x): x is string => !!x));
      const invoices = await tx.ledgerInvoice.findMany({ where: { franchiseFeeBillId: id }, select: { id: true, businessId: true, documentDate: true } });
      const invoiceIds = invoices.map((i) => i.id);
      for (const inv of invoices) await assertPeriodOpen(tx, inv.businessId, dayOf(inv.documentDate));
      const by = await this.myName(tx, access);
      const now = new Date();
      await tx.franchiseFeeBill.update({ where: { id }, data: { status: 'VOID', voidedAt: now, voidReason: why } });
      const n = await tx.franchiseLedgerEntry.updateMany({ where: { billId: id, voidedAt: null }, data: { voidedAt: now, voidedByName: by, voidReason: `Fatura iptali: ${why}` } });
      const inv = invoiceIds.length
        ? await tx.ledgerInvoice.updateMany({ where: { id: { in: invoiceIds }, status: 'APPROVED' }, data: { status: 'CANCELLED', decidedAt: now, decidedById: access.membershipId, decidedByName: by, decisionReason: `Ücret faturası iptali: ${why}`.slice(0, 500) } })
        : { count: 0 };
      await audit(tx, access, { action: 'franchise.bill_voided', entityType: 'FRANCHISE_BILL', entityId: id, meta: { branch: b.name, number: r.number, reason: why, ledger: n.count, invoices: inv.count } });
      return { id, ledgerVoided: n.count, invoicesCancelled: inv.count };
    });
  }

  /** Zamanlayıcı: hesabın bir önceki ayının taslaklarını sahibin yetkisiyle hazırlar. */
  previousMonth(now: Date, tz = 'Europe/Istanbul'): string {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    return addDays(`${p.slice(0, 7)}-01`, -1).slice(0, 7);
  }
}

/** Ücret faturası satırlarından fatura hesabı: her satır KDV hariç tek kalem. */
export function feeInvoiceCalc(lines: readonly BillLine[], vatRate: number) {
  return computeInvoice(lines.filter((l) => l.amount > 0).map((l) => ({ quantity: 1, unitPrice: l.amount, vatRate })));
}
