import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';

import { t, type Lang } from '../i18n/dictionary';
import { Access } from '../access/access';
import { tmsg } from '../i18n/msg';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { membersCoveringPerson } from '../notifications/recipients';
import { NotificationsService } from '../notifications/notifications.service';
import { DAY, dayIn } from './dates';
import { isForgottenOpen } from './open-record';
import { durationText, minutesText } from './overtime.service';
import { CreateOperationalRequestDto, DecideOperationalRequestDto, OperationalKind, OperationalRequestQueryDto } from './phase41.dto';
import { branchFilter, loadBranch, visibility, workplacesOf } from './workplace';
import { labelText } from '../i18n/label-text';

const MANAGE = 'ATTENDANCE_MANAGE';
const MIN = 60_000;

/** Talep türleri: ad, yanıt süresi ve istenen bilgiler. */
export const OPERATIONAL_KIND: Record<OperationalKind, { label: string; ttlMinutes: number; minutes: 'required' | 'optional'; maxMinutes: number; noteRequired: boolean; needsOpenRecord: boolean }> = {
  BREAK_EXTENSION: { label: tmsg('Mola uzatma'), ttlMinutes: 15, minutes: 'required', maxMinutes: 120, noteRequired: false, needsOpenRecord: true },
  EXTRA_BREAK: { label: tmsg('Ek mola'), ttlMinutes: 30, minutes: 'required', maxMinutes: 120, noteRequired: false, needsOpenRecord: true },
  EARLY_LEAVE: { label: tmsg('Erken çıkış izni'), ttlMinutes: 180, minutes: 'optional', maxMinutes: 480, noteRequired: true, needsOpenRecord: true },
  LATE_EXCUSE: { label: tmsg('Gecikme mazereti'), ttlMinutes: 240, minutes: 'optional', maxMinutes: 480, noteRequired: true, needsOpenRecord: false },
};
/** Türe göre hata iletileri (`{dk}`: türün en fazla dakikası). */
const KIND_ERROR: Record<OperationalKind, { maxAsk: string; maxGrant: string; needsIn: string; pending: string }> = {
  BREAK_EXTENSION: {
    maxAsk: tmsg('Mola uzatma için en fazla {dk} dk istenebilir.'),
    maxGrant: tmsg('Mola uzatma için en fazla {dk} dk onaylanabilir.'),
    needsIn: tmsg('Mola uzatma için önce giriş yapmış olmalısınız.'),
    pending: tmsg('Yanıt bekleyen bir mola uzatma talebiniz var.'),
  },
  EXTRA_BREAK: {
    maxAsk: tmsg('Ek mola için en fazla {dk} dk istenebilir.'),
    maxGrant: tmsg('Ek mola için en fazla {dk} dk onaylanabilir.'),
    needsIn: tmsg('Ek mola için önce giriş yapmış olmalısınız.'),
    pending: tmsg('Yanıt bekleyen bir ek mola talebiniz var.'),
  },
  EARLY_LEAVE: {
    maxAsk: tmsg('Erken çıkış izni için en fazla {dk} dk istenebilir.'),
    maxGrant: tmsg('Erken çıkış izni için en fazla {dk} dk onaylanabilir.'),
    needsIn: tmsg('Erken çıkış izni için önce giriş yapmış olmalısınız.'),
    pending: tmsg('Yanıt bekleyen bir erken çıkış izni talebiniz var.'),
  },
  LATE_EXCUSE: {
    maxAsk: tmsg('Gecikme mazereti için en fazla {dk} dk istenebilir.'),
    maxGrant: tmsg('Gecikme mazereti için en fazla {dk} dk onaylanabilir.'),
    needsIn: tmsg('Gecikme mazereti için önce giriş yapmış olmalısınız.'),
    pending: tmsg('Yanıt bekleyen bir gecikme mazereti talebiniz var.'),
  },
};
/** Bildirimde türün adı: Türkçede cümle içinde küçük harfle (eskisi gibi), diğer dillerde sözlükteki adıyla. */
const kindName = (lang: Lang, kind: OperationalKind) =>
  lang === 'tr' ? OPERATIONAL_KIND[kind].label.toLocaleLowerCase('tr') : t(lang, OPERATIONAL_KIND[kind].label);

export const OPERATIONAL_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Yanıt bekliyor',
  APPROVED: 'Onaylandı',
  REJECTED: 'Reddedildi',
  EXPIRED: 'Süresi doldu',
  CANCELLED: 'Geri çekildi',
};

type Row = {
  id: string;
  branchId: string;
  membershipId: string;
  kind: OperationalKind;
  status: string;
  workDate: Date;
  minutes: number | null;
  grantedMinutes: number | null;
  note: string | null;
  decisionNote: string | null;
  decidedById: string | null;
  decidedAt: Date | null;
  expiresAt: Date;
  createdAt: Date;
};

/**
 * Gün içinde biten kısa ömürlü talepler (41. aşama): mola uzatma, ek mola,
 * erken çıkış izni, gecikme mazereti. Yanıtlanmayan talebin süresi dolar.
 * Onaylanan mola uzatma / ek mola o günün mola hakkına eklenir; onaylanan
 * erken çıkış izni ikinci onay sorusunu kaldırır.
 */
@Injectable()
export class OperationalRequestsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Yanıtlanmamış ve süresi geçmiş talepleri kapatır (okuma ve karar öncesi). */
  async expireDue(tx: Tx, now = new Date()) {
    await tx.operationalRequest.updateMany({ where: { status: 'PENDING', expiresAt: { lte: now } }, data: { status: 'EXPIRED' } });
  }

  async views(tx: Tx, access: Access, rows: Row[]) {
    const memberIds = [...new Set(rows.map((r) => r.membershipId))];
    const branchIds = [...new Set(rows.map((r) => r.branchId))];
    const userIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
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
        kind: r.kind,
        kindLabel: OPERATIONAL_KIND[r.kind].label,
        status: r.status,
        statusLabel: labelText(OPERATIONAL_STATUS_LABEL[r.status]) ?? r.status,
        workDate: r.workDate.toISOString().slice(0, 10),
        minutes: r.minutes,
        grantedMinutes: r.grantedMinutes,
        note: r.note,
        decisionNote: r.decisionNote,
        decidedByName: r.decidedById ? (user.get(r.decidedById) ?? null) : null,
        decidedAt: r.decidedAt,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        own,
        canDecide: r.status === 'PENDING' && !!b && access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }) && (!own || access.isOwner),
        canCancel: r.status === 'PENDING' && own,
      };
    });
  }

  async create(access: Access, dto: CreateOperationalRequestDto) {
    const def = OPERATIONAL_KIND[dto.kind];
    if (def.minutes === 'required' && !dto.minutes) throw new BadRequestException('Kaç dakika istediğinizi yazın.');
    if (dto.minutes && dto.minutes > def.maxMinutes) throw new BadRequestException(tmsg(KIND_ERROR[dto.kind].maxAsk, { dk: def.maxMinutes }));
    if (def.noteRequired && (dto.note?.length ?? 0) < 3) throw new BadRequestException('Nedenini kısaca yazın.');
    const now = new Date();
    const request = requestKey(access, ['operational-request'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      await this.expireDue(tx, now);
      // İlki yanıtlandıktan ya da kişi çıktıktan sonra gelen tekrar yeni talep açmaz.
      if (request && (await seenRequest(tx, access, request))) {
        const old = (await tx.operationalRequest.findUnique({ where: { id: request.id } })) as Row | null;
        if (!old || old.status === 'CANCELLED') requestReused();
        return { ...(await this.views(tx, access, [old]))[0], duplicate: true };
      }
      const wp = await workplacesOf(tx, access.membershipId);
      const open = await tx.attendanceRecord.findFirst({ where: { membershipId: access.membershipId, clockOutAt: null } });
      const live = open && !isForgottenOpen(open, now) ? open : null;
      if (def.needsOpenRecord && !live) throw new ConflictException(KIND_ERROR[dto.kind].needsIn);
      const branch = live ? wp.branches.find((b) => b.id === live.branchId) : dto.branchId ? wp.branches.find((b) => b.id === dto.branchId) : wp.branches.length === 1 ? wp.branches[0] : null;
      if (!branch) throw new BadRequestException(dto.branchId ? 'Bu şubede çalışmıyorsunuz.' : 'Hangi şube için istediğinizi seçin.');
      if (dto.kind === 'BREAK_EXTENSION') {
        const running = await tx.attendanceBreak.findFirst({ where: { membershipId: access.membershipId, endedAt: null } });
        if (!running) throw new ConflictException('Mola uzatma yalnızca moladayken istenir. Yeni mola için ek mola isteyin.');
      }
      const pending = await tx.operationalRequest.findFirst({ where: { membershipId: access.membershipId, kind: dto.kind, status: 'PENDING' } });
      if (pending) throw new ConflictException(KIND_ERROR[dto.kind].pending);
      const row = (await tx.operationalRequest.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: access.membershipId,
          kind: dto.kind,
          workDate: new Date(dayIn(now, branch.timezone)),
          minutes: dto.minutes ?? null,
          attendanceRecordId: live?.id ?? null,
          note: dto.note || null,
          expiresAt: new Date(now.getTime() + def.ttlMinutes * MIN),
        },
      })) as Row;
      await audit(tx, access, { action: 'operational_request.created', entityType: 'OperationalRequest', entityId: row.id, meta: { kind: dto.kind, minutes: dto.minutes ?? null }, request });
      const person = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'OPREQ_CREATED',
        title: (lang) =>
          t(lang, '{ad}: {tur} talebi{sure}', {
            ad: person?.user.fullName ?? t(lang, 'Bir çalışan'),
            tur: kindName(lang, dto.kind),
            sure: dto.minutes ? ` (${minutesText(dto.minutes)})` : '',
          }),
        body: (lang) =>
          [dto.note ? t(lang, 'Not: {not}', { not: dto.note }) : null, t(lang, '{dk} dk içinde yanıtlanmazsa süresi dolar.', { dk: def.ttlMinutes })].filter(Boolean).join(' '),
        link: '/panel/onaylar?sekme=gun-ici',
        branchId: branch.id,
        entityType: 'OPERATIONAL_REQUEST',
        entityId: row.id,
        recipients: await membersCoveringPerson(tx, access.accountId, MANAGE, access.membershipId),
        exclude: access.membershipId,
      });
      return (await this.views(tx, access, [row]))[0];
    }));
  }

  /** Çalışanın kendi talepleri (son 14 gün). */
  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      await this.expireDue(tx);
      const rows = (await tx.operationalRequest.findMany({
        where: { membershipId: access.membershipId, createdAt: { gte: new Date(Date.now() - 14 * DAY) } },
        orderBy: { createdAt: 'desc' },
        take: 100,
      })) as Row[];
      return this.views(tx, access, rows);
    });
  }

  /** Yöneticinin listesi: kapsadığı şubelerin talepleri (son 30 gün ve bekleyenler). */
  async list(access: Access, q: OperationalRequestQueryDto) {
    return this.db.run(access, async (tx) => {
      await this.expireDue(tx);
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      const scope = vis.kind === 'branches' ? branchFilter(vis)! : { membershipId: access.membershipId };
      const rows = (await tx.operationalRequest.findMany({
        where: {
          AND: [scope, q.status ? { status: q.status as never } : { createdAt: { gte: new Date(Date.now() - 30 * DAY) } }, q.branchId ? { branchId: q.branchId } : {}],
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
      })) as Row[];
      return this.views(tx, access, rows);
    });
  }

  async decideIn(tx: Tx, access: Access, id: string, dto: DecideOperationalRequestDto) {
    await this.expireDue(tx);
    const current = (await tx.operationalRequest.findUnique({ where: { id } })) as Row | null;
    if (!current) throw new NotFoundException('Talep bulunamadı.');
    const branch = await loadBranch(tx, current.branchId);
    if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin taleplerini yanıtlama yetkiniz yok.');
    if (current.membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi talebinizi yanıtlayamazsınız.');
    if (current.status === 'EXPIRED') throw new ConflictException('Talebin süresi doldu.');
    if (current.status !== 'PENDING') throw new ConflictException('Bu talep zaten sonuçlandı.');
    const def = OPERATIONAL_KIND[current.kind];
    const granted = dto.decision === 'APPROVED' ? (dto.grantedMinutes ?? current.minutes) : null;
    if (granted !== null && granted > def.maxMinutes) throw new BadRequestException(tmsg(KIND_ERROR[current.kind].maxGrant, { dk: def.maxMinutes }));
    if (dto.decision === 'APPROVED' && def.minutes === 'required' && !granted) throw new BadRequestException('Onaylanan dakikayı yazın.');
    const note = dto.note?.trim() || null;
    const row = (await tx.operationalRequest.update({
      where: { id },
      data: { status: dto.decision, grantedMinutes: granted, decisionNote: note, decidedById: access.userId, decidedAt: new Date() },
    })) as Row;
    await audit(tx, access, { action: 'operational_request.decided', entityType: 'OperationalRequest', entityId: id, meta: { kind: row.kind, decision: dto.decision, minutes: current.minutes, grantedMinutes: granted, membershipId: row.membershipId, note } });
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'OPREQ_DECIDED',
      title: (lang) =>
        dto.decision === 'APPROVED'
          ? t(lang, '{tur} talebiniz onaylandı{sure}', { tur: t(lang, def.label), sure: granted ? ` (${durationText(granted, lang)})` : '' })
          : t(lang, '{tur} talebiniz reddedildi', { tur: t(lang, def.label) }),
      body: (lang) =>
        [
          granted !== null && current.minutes !== null && granted !== current.minutes ? t(lang, 'İstediğiniz süre {sure}.', { sure: durationText(current.minutes, lang) }) : null,
          note ? t(lang, 'Not: {not}', { not: note }) : null,
        ]
          .filter(Boolean)
          .join(' ') || t(lang, 'Yöneticiniz {tur} talebinizi yanıtladı.', { tur: kindName(lang, current.kind) }),
      link: '/m/giris-cikis',
      entityType: 'OPERATIONAL_REQUEST',
      entityId: id,
      recipients: [row.membershipId],
      exclude: access.membershipId,
    });
    return row;
  }

  async decide(access: Access, id: string, dto: DecideOperationalRequestDto) {
    return this.db.run(access, async (tx) => (await this.views(tx, access, [await this.decideIn(tx, access, id, dto)]))[0]);
  }

  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      await this.expireDue(tx);
      const current = (await tx.operationalRequest.findUnique({ where: { id } })) as Row | null;
      if (!current || current.membershipId !== access.membershipId) throw new NotFoundException('Talep bulunamadı.');
      if (current.status !== 'PENDING') throw new ConflictException('Yalnızca yanıt bekleyen talep geri çekilebilir.');
      const row = (await tx.operationalRequest.update({ where: { id }, data: { status: 'CANCELLED' } })) as Row;
      await audit(tx, access, { action: 'operational_request.cancelled', entityType: 'OperationalRequest', entityId: id, meta: { kind: row.kind } });
      return (await this.views(tx, access, [row]))[0];
    });
  }
}
