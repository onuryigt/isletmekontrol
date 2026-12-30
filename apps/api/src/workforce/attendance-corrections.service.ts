import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { t } from '../i18n/dictionary';
import { currentLanguage, prepareLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { membersCoveringPerson } from '../notifications/recipients';
import { NotificationsService } from '../notifications/notifications.service';
import { AttendanceService } from './attendance.service';
import { correctionReason } from './correction-reason';
import { CorrectionQueryDto, DecideCorrectionDto, RequestCorrectionDto } from './phase41.dto';
import { branchFilter, loadBranch, visibility, workplacesOf } from './workplace';
import { labelText } from '../i18n/label-text';

const MANAGE = 'ATTENDANCE_MANAGE';
export const CORRECTION_STATUS_LABEL: Record<string, string> = {
  APPLIED: 'Yönetici düzeltti',
  PENDING: 'Onay bekliyor',
  APPROVED: 'Onaylandı',
  REJECTED: 'Reddedildi',
  CANCELLED: 'Geri çekildi',
};
export const CORRECTION_KIND_LABEL: Record<string, string> = { CREATE: 'Kayıt eklendi', UPDATE: 'Saat düzeltildi', DELETE: 'Kayıt silindi' };
/** Çalışan en fazla bu kadar geriye dönük düzeltme isteyebilir. */
const REQUEST_WINDOW_DAYS = 35;

type Values = { clockInAt?: string | null; clockOutAt?: string | null; note?: string | null; department?: string | null } | null;
type Row = {
  id: string;
  branchId: string;
  membershipId: string;
  attendanceRecordId: string | null;
  kind: string;
  status: string;
  oldValues: unknown;
  newValues: unknown;
  reason: string;
  requestedById: string | null;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  createdAt: Date;
};

/**
 * Giriş-çıkış düzeltmeleri (41. aşama). Her düzeltmenin eski ve yeni değeri,
 * nedeni ve kimin yaptığı saklanır. Yönetici doğrudan düzeltir (APPLIED);
 * çalışan kendi kaydı için düzeltme ister (PENDING) ve yönetici onaylayınca
 * kayda uygulanır.
 */
@Injectable()
export class AttendanceCorrectionsService {
  constructor(
    private readonly db: PrismaService,
    private readonly attendance: AttendanceService,
    private readonly notifications: NotificationsService,
  ) {}

  private async views(tx: Tx, access: Access, rows: Row[]) {
    await prepareLanguage(tx);
    const lang = currentLanguage();
    const memberIds = [...new Set(rows.map((r) => r.membershipId))];
    const branchIds = [...new Set(rows.map((r) => r.branchId))];
    const userIds = [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById]).filter((x): x is string => !!x))];
    const [members, branches, users] = await Promise.all([
      memberIds.length ? tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } } } }) : [],
      branchIds.length ? tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, businessId: true } }) : [],
      userIds.length ? tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [],
    ]);
    const member = new Map(members.map((m) => [m.id, m.user.fullName]));
    const branch = new Map(branches.map((b) => [b.id, b]));
    const user = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => {
      const b = branch.get(r.branchId);
      const own = r.membershipId === access.membershipId;
      return {
        id: r.id,
        branchId: r.branchId,
        branchName: b?.name ?? '',
        membershipId: r.membershipId,
        personName: member.get(r.membershipId) ?? 'Ayrılmış kişi',
        attendanceRecordId: r.attendanceRecordId,
        kind: r.kind,
        kindLabel: labelText(CORRECTION_KIND_LABEL[r.kind]) ?? r.kind,
        status: r.status,
        statusLabel: labelText(CORRECTION_STATUS_LABEL[r.status]) ?? r.status,
        oldValues: (r.oldValues ?? null) as Values,
        newValues: (r.newValues ?? null) as Values,
        reason: correctionReason(r, lang),
        requestedByName: r.requestedById ? (user.get(r.requestedById) ?? null) : null,
        decidedByName: r.decidedById ? (user.get(r.decidedById) ?? null) : null,
        decidedAt: r.decidedAt,
        decisionNote: r.decisionNote,
        createdAt: r.createdAt,
        own,
        canDecide: r.status === 'PENDING' && !!b && access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }) && (!own || access.isOwner),
        canCancel: r.status === 'PENDING' && own,
      };
    });
  }

  /** Düzeltme geçmişi ve talepleri: yönetici kapsadığı şubeleri, çalışan kendi satırlarını görür. */
  async list(access: Access, q: CorrectionQueryDto) {
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      const scope = vis.kind === 'branches' ? branchFilter(vis)! : { membershipId: access.membershipId };
      const rows = (await tx.attendanceCorrection.findMany({
        where: {
          AND: [
            scope,
            q.status ? { status: q.status as never } : {},
            q.branchId ? { branchId: q.branchId } : {},
            q.membershipId ? { membershipId: q.membershipId } : {},
            q.attendanceRecordId ? { attendanceRecordId: q.attendanceRecordId } : {},
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      })) as Row[];
      return this.views(tx, access, rows);
    });
  }

  /** Çalışan kendi kaydının düzeltilmesini ya da eksik kaydın eklenmesini ister. */
  async request(access: Access, dto: RequestCorrectionDto) {
    const inAt = new Date(dto.clockInAt);
    const outAt = dto.clockOutAt ? new Date(dto.clockOutAt) : null;
    if (inAt.getTime() > Date.now() + 5 * 60_000 || (outAt && outAt.getTime() > Date.now() + 5 * 60_000)) throw new BadRequestException('İleri bir saat girilemez.');
    if (outAt && outAt <= inAt) throw new BadRequestException('Çıkış, girişten sonra olmalı.');
    if (outAt && outAt.getTime() - inAt.getTime() > 24 * 3_600_000) throw new BadRequestException('Bir kayıt en fazla 24 saat olabilir.');
    if (inAt.getTime() < Date.now() - REQUEST_WINDOW_DAYS * 86_400_000) throw new BadRequestException(tmsg('En fazla {gun} gün geriye dönük düzeltme istenebilir.', { gun: REQUEST_WINDOW_DAYS }));
    return this.db.run(access, async (tx) => {
      let branchId: string;
      let oldValues: Values = null;
      let kind: 'CREATE' | 'UPDATE' = 'CREATE';
      if (dto.attendanceRecordId) {
        const record = await tx.attendanceRecord.findUnique({ where: { id: dto.attendanceRecordId } });
        if (!record || record.membershipId !== access.membershipId) throw new NotFoundException('Kayıt bulunamadı.');
        const pending = await tx.attendanceCorrection.findFirst({ where: { attendanceRecordId: record.id, status: 'PENDING' } });
        if (pending) throw new ConflictException('Bu kayıt için bekleyen bir düzeltme talebiniz var.');
        if (record.clockInAt.getTime() === inAt.getTime() && (record.clockOutAt?.getTime() ?? null) === (outAt?.getTime() ?? null)) {
          throw new BadRequestException('İstenen saatler kayıttakiyle aynı.');
        }
        branchId = record.branchId;
        kind = 'UPDATE';
        oldValues = { clockInAt: record.clockInAt.toISOString(), clockOutAt: record.clockOutAt?.toISOString() ?? null, note: record.note };
      } else {
        const wp = await workplacesOf(tx, access.membershipId);
        const branch = dto.branchId ? wp.branches.find((b) => b.id === dto.branchId) : wp.branches.length === 1 ? wp.branches[0] : null;
        if (!branch) throw new BadRequestException(dto.branchId ? 'Bu şubede çalışmıyorsunuz.' : 'Hangi şube için istediğinizi seçin.');
        if (!outAt) throw new BadRequestException('Eksik kayıt için giriş ve çıkış saatini birlikte yazın.');
        branchId = branch.id;
      }
      const row = (await tx.attendanceCorrection.create({
        data: {
          accountId: access.accountId,
          branchId,
          membershipId: access.membershipId,
          attendanceRecordId: dto.attendanceRecordId ?? null,
          kind,
          status: 'PENDING',
          oldValues: (oldValues ?? undefined) as never,
          newValues: { clockInAt: inAt.toISOString(), clockOutAt: outAt?.toISOString() ?? null },
          reason: dto.reason,
          requestedById: access.userId,
        },
      })) as Row;
      await audit(tx, access, { action: 'attendance.correction_requested', entityType: 'AttendanceCorrection', entityId: row.id, meta: { kind, attendanceRecordId: dto.attendanceRecordId ?? null } });
      const person = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'ATTENDANCE_CORRECTION_REQUESTED',
        title: (lang) => t(lang, '{ad} giriş-çıkış düzeltmesi istedi', { ad: person?.user.fullName ?? t(lang, 'Bir çalışan') }),
        body: (lang) => t(lang, 'Neden: {neden}', { neden: dto.reason }),
        link: '/panel/onaylar?sekme=duzeltmeler',
        branchId,
        entityType: 'ATTENDANCE_CORRECTION',
        entityId: row.id,
        recipients: await membersCoveringPerson(tx, access.accountId, MANAGE, access.membershipId),
        exclude: access.membershipId,
      });
      return (await this.views(tx, access, [row]))[0];
    });
  }

  async decideIn(tx: Tx, access: Access, id: string, dto: DecideCorrectionDto) {
    const current = (await tx.attendanceCorrection.findUnique({ where: { id } })) as Row | null;
    if (!current) throw new NotFoundException('Düzeltme talebi bulunamadı.');
    const branch = await loadBranch(tx, current.branchId);
    if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin düzeltme taleplerini yanıtlama yetkiniz yok.');
    if (current.membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi düzeltme talebinizi yanıtlayamazsınız.');
    if (current.status !== 'PENDING') throw new ConflictException('Bu talep zaten sonuçlandı.');
    const note = dto.note?.trim() || null;
    if (dto.decision === 'REJECTED' && (!note || note.length < 3)) throw new BadRequestException('Reddetme nedenini yazın.');
    let recordId = current.attendanceRecordId;
    if (dto.decision === 'APPROVED') {
      recordId = await this.attendance.applyCorrection(tx, access, {
        kind: current.kind,
        attendanceRecordId: current.attendanceRecordId,
        membershipId: current.membershipId,
        branchId: current.branchId,
        newValues: current.newValues as { clockInAt: string; clockOutAt: string | null },
        reason: current.reason,
      });
    }
    const row = (await tx.attendanceCorrection.update({
      where: { id },
      data: { status: dto.decision, decisionNote: note, decidedById: access.userId, decidedAt: new Date(), attendanceRecordId: recordId },
    })) as Row;
    await audit(tx, access, { action: 'attendance.correction_decided', entityType: 'AttendanceCorrection', entityId: id, meta: { decision: dto.decision, membershipId: row.membershipId, attendanceRecordId: recordId, note } });
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'ATTENDANCE_CORRECTION_DECIDED',
      title: (lang) => dto.decision === 'APPROVED' ? t(lang, 'Giriş-çıkış düzeltme talebiniz onaylandı') : t(lang, 'Giriş-çıkış düzeltme talebiniz reddedildi'),
      body: (lang) => note ? t(lang, 'Not: {not}', { not: note }) : null,
      link: '/m/giris-cikis',
      entityType: 'ATTENDANCE_CORRECTION',
      entityId: id,
      recipients: [row.membershipId],
      exclude: access.membershipId,
    });
    return row;
  }

  async decide(access: Access, id: string, dto: DecideCorrectionDto) {
    return this.db.run(access, async (tx) => (await this.views(tx, access, [await this.decideIn(tx, access, id, dto)]))[0]);
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = (await tx.attendanceCorrection.findUnique({ where: { id } })) as Row | null;
      if (!current || current.membershipId !== access.membershipId) throw new NotFoundException('Düzeltme talebi bulunamadı.');
      if (current.status !== 'PENDING') throw new ConflictException('Yalnızca bekleyen talep geri çekilebilir.');
      const row = (await tx.attendanceCorrection.update({ where: { id }, data: { status: 'CANCELLED' } })) as Row;
      return (await this.views(tx, access, [row]))[0];
    });
  }
}
