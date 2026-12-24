import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { InspectionAppeal, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows, rowsOf } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { answerError, passes, scoreAnswer } from './inspection';
import { AppealChange, appealValue, answererIds, canAppealAt, isAuditor, isAuditorOf, ofThisResult, ownAudit } from './inspection-appeals';
import { canOversee } from './inspection-common';
import { CreateAppealDto, DecideAppealDto } from './inspections.dto';
import { defOf, InspectionsService, refOf, valueOf } from './inspections.service';

const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });

/** Şubenin denetime itirazı ve denetçiden bağımsız karar (kurallar: inspection-appeals.ts). */
@Injectable()
export class InspectionAppealsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly inspections: InspectionsService,
  ) {}

  async create(access: Access, id: string, dto: CreateAppealDto) {
    return this.db.run(access, async (tx) => {
      const insp = await this.inspections.load(tx, access, id, true);
      // Kilitten sonra alınır: itiraz, beklediği tamamlamadan önce görünmesin (ofThisResult).
      const now = new Date();
      const ref = refOf(insp);
      if (!canAppealAt(access, ref)) throw new ForbiddenException('Bu denetime itiraz etme yetkiniz yok.');
      if (insp.status !== 'COMPLETED' || insp.archivedAt) throw conflict('APPEAL_NOT_COMPLETED', 'Yalnız tamamlanan ve arşivlenmemiş denetime itiraz edilir.');
      const answerers = await answererIds(tx, id);
      if (isAuditor(access, insp, answerers)) throw ownAudit('Kendi yaptığınız denetime itiraz edemezsiniz.');
      const previous = await tx.inspectionAppeal.findMany({ where: { inspectionId: id }, select: { status: true, createdAt: true } });
      if (previous.some((a) => a.status === 'PENDING')) throw conflict('APPEAL_PENDING', 'Bu denetimin karar bekleyen bir itirazı zaten var.');
      if (previous.some((a) => a.status !== 'WITHDRAWN' && ofThisResult(a, insp))) throw conflict('APPEAL_DECIDED', 'Bu sonuca yapılan itiraz karara bağlandı; yeniden itiraz edilemez.');
      const items = [...new Map((dto.items ?? []).map((i) => [i.answerId, { answerId: i.answerId, note: i.note || null }])).values()];
      if (items.length && (await tx.inspectionAnswer.count({ where: { inspectionId: id, id: { in: items.map((i) => i.answerId) } } })) !== items.length) throw new BadRequestException('İtiraz edilen madde bu denetimde yok.');
      const name = await this.inspections.myName(tx, access);
      const appeal = await tx.inspectionAppeal.create({
        data: { accountId: access.accountId, inspectionId: id, reason: dto.reason, items, createdById: access.userId, createdByName: name, createdAt: now },
      });
      await audit(tx, access, { action: 'inspection.appealed', entityType: 'Inspection', entityId: id, meta: { appealId: appeal.id, reason: dto.reason, items: items.length, scorePct: insp.scorePct } });
      const deciders = (await memberAccesses(tx, access.accountId)).filter((a) => a.userId !== access.userId && canOversee(a, ref) && !isAuditor(a, insp, answerers)).map((a) => a.membershipId);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'INSPECTION_APPEALED',
        title: (l) => t(l, 'Denetime itiraz edildi: {sube}', { sube: insp.branch.name }),
        body: `${insp.formName} · ${name}: ${dto.reason}`.slice(0, 300),
        entityType: 'INSPECTION',
        entityId: id,
        branchId: insp.branchId,
        recipients: deciders,
        exclude: access.membershipId,
      });
      this.notifications.signal('INSPECTIONS', [access.membershipId]);
      // 0: karar verebilecek bağımsız yönetici yok; ekran uyarır.
      return { id: appeal.id, status: appeal.status, deciders: deciders.length };
    });
  }

  private async pending(tx: Tx, inspectionId: string, appealId: string): Promise<InspectionAppeal> {
    const appeal = await tx.inspectionAppeal.findFirst({ where: { id: appealId, inspectionId } });
    if (!appeal) throw new NotFoundException('Denetim itirazı bulunamadı.');
    if (appeal.status !== 'PENDING') throw conflict('APPEAL_CLOSED', 'Bu itiraz karara bağlandı ya da geri alındı.');
    return appeal;
  }

  /** İtiraz kapandı: karar verebilenlerin ve itiraz edenin açık ekranları tazelenir. */
  private async signalClosed(tx: Tx, access: Access, insp: Parameters<typeof refOf>[0], appellantId: string) {
    const people = (await memberAccesses(tx, access.accountId)).filter((a) => a.userId === appellantId || canOversee(a, refOf(insp))).map((a) => a.membershipId);
    this.notifications.signal('INSPECTIONS', people);
  }

  async withdraw(access: Access, id: string, appealId: string) {
    return this.db.run(access, async (tx) => {
      const insp = await this.inspections.load(tx, access, id, true);
      const appeal = await this.pending(tx, id, appealId);
      if (appeal.createdById !== access.userId) throw new ForbiddenException('İtirazı yalnız itiraz eden geri alır.');
      await tx.inspectionAppeal.update({ where: { id: appealId }, data: { status: 'WITHDRAWN' } });
      await audit(tx, access, { action: 'inspection.appeal_withdrawn', entityType: 'Inspection', entityId: id, meta: { appealId } });
      await this.signalClosed(tx, access, insp, appeal.createdById);
      return { status: 'WITHDRAWN' };
    });
  }

  async decide(access: Access, id: string, appealId: string, dto: DecideAppealDto, now = new Date()) {
    if (!dto.accept && dto.answers?.length) throw new BadRequestException('Reddedilen itirazda yanıt düzeltilmez.');
    return this.db.run(access, async (tx) => {
      const insp = await this.inspections.load(tx, access, id, true);
      if (!canOversee(access, refOf(insp))) throw new ForbiddenException('İtirazı yalnız işletme ya da hesap düzeyindeki yönetici karara bağlar.');
      const appeal = await this.pending(tx, id, appealId);
      if (await isAuditorOf(tx, access, insp)) throw ownAudit('Denetimi yapan kişi kendi denetiminin itirazına karar veremez.');
      if (appeal.createdById === access.userId) throw new ForbiddenException({ statusCode: 403, code: 'APPEAL_OWN', message: 'Kendi itirazınıza karar veremezsiniz.' });

      const { changes, openTaskIds } = dto.accept ? await this.correct(tx, id, dto) : { changes: [], openTaskIds: [] };
      if (dto.accept && !changes.length) throw new BadRequestException({ statusCode: 400, code: 'APPEAL_NO_CHANGE', message: 'İtirazı kabul etmek için en az bir yanıtı düzeltin.' });
      let result = { scoreAfter: insp.scorePct, passedAfter: insp.passed };
      if (dto.accept) {
        const s = await this.inspections.refreshScore(tx, id);
        result = { scoreAfter: s.pct, passedAfter: passes(s, insp.passPct) };
        await tx.inspection.update({ where: { id }, data: { passed: result.passedAfter } });
      }
      const outcome = { scoreBefore: insp.scorePct, passedBefore: insp.passed, ...result };
      const status = dto.accept ? 'ACCEPTED' : 'REJECTED';
      await tx.inspectionAppeal.update({
        where: { id: appealId },
        data: { status, decidedById: access.userId, decidedByName: await this.inspections.myName(tx, access), decisionNote: dto.note, decidedAt: now, ...outcome, changes: changes as unknown as Prisma.InputJsonValue },
      });
      const scored = changeRows(rowsOf({}, { scorePct: outcome.scoreBefore, passed: outcome.passedBefore }, { scorePct: outcome.scoreAfter, passed: outcome.passedAfter }));
      await audit(tx, access, { action: 'inspection.appeal_decided', entityType: 'Inspection', entityId: id, meta: { appealId, accepted: dto.accept, note: dto.note, ...outcome, changes: changes.length, ...scored } });
      const appellant = await tx.membership.findFirst({ where: { userId: appeal.createdById }, select: { id: true } });
      const pct = (n: number | null) => (n === null ? '-' : `%${String(n).replace('.', ',')}`);
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'INSPECTION_APPEAL_DECIDED',
        title: (l) => (dto.accept ? t(l, 'İtiraz kabul edildi: {sube}', { sube: insp.branch.name }) : t(l, 'İtiraz reddedildi: {sube}', { sube: insp.branch.name })),
        body: [insp.formName, dto.accept ? `${pct(outcome.scoreBefore)} → ${pct(outcome.scoreAfter)}` : null, dto.note].filter(Boolean).join(' · ').slice(0, 300),
        entityType: 'INSPECTION',
        entityId: id,
        branchId: insp.branchId,
        recipients: [appellant?.id ?? null, insp.auditorId],
        exclude: access.membershipId,
      });
      await this.signalClosed(tx, access, insp, appeal.createdById);
      return { status, ...outcome, openTaskIds };
    });
  }

  /** Kabul edilen itirazda yanıtları düzeltir; yanıtı yazan ve notu aynı kalır. */
  private async correct(tx: Tx, id: string, dto: DecideAppealDto) {
    const changes: AppealChange[] = [];
    const openTaskIds = new Set<string>();
    const wanted = new Map((dto.answers ?? []).map((a) => [a.answerId, a]));
    const rows = await tx.inspectionAnswer.findMany({ where: { inspectionId: id, id: { in: [...wanted.keys()] } }, include: { correctiveTask: { select: { id: true, status: true } } }, orderBy: { sortOrder: 'asc' } });
    if (rows.length !== wanted.size) throw new BadRequestException('İtiraz edilen madde bu denetimde yok.');
    for (const row of rows) {
      const w = wanted.get(row.id)!;
      const na = w.na === true;
      const value = {
        ...valueOf(row),
        answered: true,
        na,
        yes: na || row.answerType !== 'YES_NO' ? null : (w.yes ?? null),
        scale: na || row.answerType !== 'SCALE' ? null : (w.scale ?? null),
        number: na || row.answerType !== 'NUMBER' ? null : (w.number ?? null),
        textValue: na || row.answerType !== 'TEXT' ? null : w.textValue?.trim() || null,
      };
      const err = answerError(defOf(row), value);
      if (err) throw new BadRequestException(err);
      const before = appealValue(row);
      const after = appealValue({ ...value, answerType: row.answerType });
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      const sc = scoreAnswer(defOf(row), value);
      await tx.inspectionAnswer.update({
        where: { id: row.id },
        data: { na, yes: value.yes, scale: value.scale, number: value.number, textValue: value.textValue, earned: sc.scored ? sc.earned : null, passed: sc.passed },
      });
      if (sc.passed !== false && row.correctiveTask?.status === 'OPEN') openTaskIds.add(row.correctiveTask.id);
      changes.push({ answerId: row.id, text: row.text, before, after });
    }
    return { changes, openTaskIds: [...openTaskIds] };
  }
}
