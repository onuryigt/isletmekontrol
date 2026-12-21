/**
 * Kişi dosyasındaki tarihli kayıtlar (39. aşama): not, uyarı, ikaz, teşekkür.
 * Yetkili yöneticiler görür; kayıt istenirse kişinin kendi dosyasında da
 * görünür ve kişiye bildirim gider.
 */
import { t } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MemberRecordKind } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadPerson, PersonCtx, personRights, todayDay } from './person';
import { CreateRecordDto, RecordQueryDto, UpdateRecordDto } from './personnel.dto';
import { dayDate, isoDay, isRealDay } from './validators';

/** Kayıt türüne göre bildirim başlığı (not dışındakiler). */
const RECORD_ADDED: Record<MemberRecordKind, string> = {
  NOTE: tmsg('Dosyanıza bir not eklendi'),
  WARNING: tmsg('Dosyanıza uyarı kaydı eklendi'),
  REPRIMAND: tmsg('Dosyanıza ikaz kaydı eklendi'),
  COMMENDATION: tmsg('Dosyanıza teşekkür kaydı eklendi'),
};

export const RECORD_KIND_LABEL: Record<MemberRecordKind, string> = {
  NOTE: 'Not',
  WARNING: 'Uyarı',
  REPRIMAND: 'İkaz',
  COMMENDATION: 'Teşekkür',
};

type RecordRow = NonNullable<Awaited<ReturnType<Tx['memberRecord']['findUnique']>>>;

export function recordView(r: RecordRow) {
  return {
    id: r.id,
    membershipId: r.membershipId,
    kind: r.kind,
    occurredOn: isoDay(r.occurredOn),
    title: r.title,
    body: r.body,
    visibleToMember: r.visibleToMember,
    seenAt: r.seenAt,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

@Injectable()
export class PersonnelRecordsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async person(tx: Tx, access: Access, membershipId: string, write: boolean): Promise<PersonCtx> {
    const ctx = await loadPerson(tx, access, membershipId);
    const rights = personRights(access, ctx);
    if (!rights.view) throw new NotFoundException('Kişi bulunamadı.');
    if (!rights.recordsView) throw new ForbiddenException('Bu kişinin dosyasındaki kayıtları görme yetkiniz yok.');
    if (write && !rights.fileManage) throw new ForbiddenException('Bu kişinin dosyasına kayıt ekleme yetkiniz yok.');
    return ctx;
  }

  private assertDay(day: string) {
    if (!isRealDay(day) || day < '1990-01-01') throw new BadRequestException('Kayıt tarihi geçersiz.');
    if (day > todayDay()) throw new BadRequestException('Kayıt tarihi bugünden ileri olamaz.');
  }

  private async notifyPerson(tx: Tx, access: Access, ctx: PersonCtx, kind: MemberRecordKind) {
    if (ctx.member.status !== 'ACTIVE') return;
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'PERSONNEL_RECORD_ADDED',
      title: (lang) => kind === 'NOTE' ? t(lang, 'Dosyanıza bir not eklendi') : t(lang, RECORD_ADDED[kind]),
      body: (lang) => t(lang, 'Kaydı kendi dosyanızda görebilirsiniz.'),
      entityType: 'MEMBER',
      entityId: ctx.member.id,
      link: '/m/dosyam',
      recipients: [ctx.member.id],
      exclude: access.membershipId,
    });
  }

  async list(access: Access, membershipId: string, q: RecordQueryDto) {
    return this.db.run(access, async (tx) => {
      await this.person(tx, access, membershipId, false);
      const rows = await tx.memberRecord.findMany({
        where: { membershipId, ...(q.kind ? { kind: q.kind } : {}) },
        orderBy: [{ occurredOn: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      });
      const counts = await tx.memberRecord.groupBy({ by: ['kind'], where: { membershipId }, _count: { _all: true } });
      return {
        counts: Object.fromEntries(Object.keys(RECORD_KIND_LABEL).map((k) => [k, counts.find((c) => c.kind === k)?._count._all ?? 0])) as Record<MemberRecordKind, number>,
        records: rows.map(recordView),
      };
    });
  }

  async create(access: Access, membershipId: string, dto: CreateRecordDto) {
    this.assertDay(dto.occurredOn);
    return this.db.run(access, async (tx) => {
      const ctx = await this.person(tx, access, membershipId, true);
      const author = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const row = await tx.memberRecord.create({
        data: {
          accountId: access.accountId,
          membershipId,
          kind: dto.kind,
          occurredOn: dayDate(dto.occurredOn),
          title: dto.title,
          body: dto.body ?? null,
          visibleToMember: dto.visibleToMember ?? false,
          createdById: access.userId,
          createdByName: author?.fullName ?? '',
        },
      });
      await audit(tx, access, {
        action: 'personnel.record_created',
        entityType: 'MemberRecord',
        entityId: row.id,
        meta: { email: ctx.member.user.email, kind: row.kind, visibleToMember: row.visibleToMember },
      });
      if (row.visibleToMember) await this.notifyPerson(tx, access, ctx, row.kind);
      return recordView(row);
    });
  }

  private async one(tx: Tx, access: Access, recordId: string) {
    const row = await tx.memberRecord.findUnique({ where: { id: recordId } });
    if (!row) throw new NotFoundException('Kayıt bulunamadı.');
    const ctx = await this.person(tx, access, row.membershipId, true).catch((e) => {
      // Kapsam dışındaki kişinin kaydı "yok" gibi görünür.
      if (e instanceof NotFoundException) throw new NotFoundException('Kayıt bulunamadı.');
      throw e;
    });
    return { row, ctx };
  }

  async update(access: Access, recordId: string, dto: UpdateRecordDto) {
    if (dto.occurredOn) this.assertDay(dto.occurredOn);
    return this.db.run(access, async (tx) => {
      const { row, ctx } = await this.one(tx, access, recordId);
      const becameVisible = dto.visibleToMember === true && !row.visibleToMember;
      const updated = await tx.memberRecord.update({
        where: { id: row.id },
        data: {
          kind: dto.kind,
          occurredOn: dto.occurredOn ? dayDate(dto.occurredOn) : undefined,
          title: dto.title,
          body: dto.body === undefined ? undefined : dto.body,
          visibleToMember: dto.visibleToMember,
          // Kişiden gizlenen kayıt yeniden açılırsa "görüldü" işareti sıfırlanır.
          ...(dto.visibleToMember === false ? { seenAt: null } : {}),
        },
      });
      await audit(tx, access, {
        action: 'personnel.record_updated',
        entityType: 'MemberRecord',
        entityId: row.id,
        meta: { email: ctx.member.user.email, kind: updated.kind, visibleToMember: updated.visibleToMember },
      });
      if (becameVisible) await this.notifyPerson(tx, access, ctx, updated.kind);
      return recordView(updated);
    });
  }

  async remove(access: Access, recordId: string) {
    return this.db.run(access, async (tx) => {
      const { row, ctx } = await this.one(tx, access, recordId);
      await tx.memberRecord.delete({ where: { id: row.id } });
      await audit(tx, access, {
        action: 'personnel.record_deleted',
        entityType: 'MemberRecord',
        entityId: row.id,
        meta: { email: ctx.member.user.email, kind: row.kind, occurredOn: isoDay(row.occurredOn) },
      });
      return { deleted: true };
    });
  }
}
