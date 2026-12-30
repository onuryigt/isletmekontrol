import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { checkStrokes, requireOwnResponse, requireResponder, requireSigner } from './inspection-responses';
import { ResponseNoteDto, SignInspectionDto } from './inspections.dto';
import { InspectionsService, UploadedPhoto } from './inspections.service';

type Insp = Awaited<ReturnType<InspectionsService['load']>>;

/** Şubenin tamamlanan denetime notu, fotoğrafı ve sonucun imzası (kurallar: inspection-responses.ts). */
@Injectable()
export class InspectionResponsesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly inspections: InspectionsService,
  ) {}

  /** Bu sonuca ilk yanıtta denetçiye bir kez haber gider; sonraki not ve fotoğraflar bildirim üretmez. */
  private async announceFirst(tx: Tx, access: Access, insp: Insp) {
    const since = insp.completedAt!;
    const earlier =
      (await tx.inspectionResponse.count({ where: { inspectionId: insp.id, updatedAt: { gte: since } } })) +
      (await tx.inspectionPhoto.count({ where: { inspectionId: insp.id, source: 'BRANCH', createdAt: { gte: since } } }));
    if (earlier) return;
    await this.tell(tx, access, insp, 'INSPECTION_RESPONDED', (l) => t(l, 'Şube denetime yanıt verdi: {sube}', { sube: insp.branch.name }), [insp.auditorId]);
  }

  private async tell(tx: Tx, access: Access, insp: Insp, kind: string, title: (l: Parameters<typeof t>[0]) => string, recipients: (string | null)[]) {
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind,
      title,
      body: `${insp.formName} · ${await this.inspections.myName(tx, access)}`.slice(0, 300),
      entityType: 'INSPECTION',
      entityId: insp.id,
      branchId: insp.branchId,
      recipients,
      exclude: access.membershipId,
    });
  }

  /** Maddeye şube notu yazar; boş not kaydı kaldırır. */
  async note(access: Access, id: string, answerId: string, dto: ResponseNoteDto) {
    return this.db.run(access, async (tx) => {
      const insp = await this.inspections.load(tx, access, id, true);
      await requireResponder(tx, access, insp);
      const answer = await tx.inspectionAnswer.findFirst({ where: { id: answerId, inspectionId: id }, select: { sortOrder: true } });
      if (!answer) throw new NotFoundException('Soru bulunamadı.');
      const old = await tx.inspectionResponse.findUnique({ where: { answerId } });
      // Ekranın gördüğü not bu arada değiştiyse üstüne yazılmaz.
      if (dto.expected !== undefined && (dto.expected ?? null) !== (old?.updatedAt.toISOString() ?? null)) throw new ConflictException({ statusCode: 409, code: 'RESPONSE_CHANGED', message: 'Bu not bu arada değişti. Yeni hâline bakıp yeniden deneyin.' });
      if (old) requireOwnResponse(access, insp, old.createdById);
      const note = dto.note?.trim() || null;
      if (note === (old?.note ?? null)) return { note, updatedAt: old?.updatedAt ?? null };
      const now = new Date();
      if (!note) await tx.inspectionResponse.delete({ where: { answerId } });
      else {
        if (!old) await this.announceFirst(tx, access, insp);
        const author = { note, createdById: access.userId, createdByName: await this.inspections.myName(tx, access), updatedAt: now };
        await tx.inspectionResponse.upsert({ where: { answerId }, create: { accountId: access.accountId, inspectionId: id, answerId, createdAt: now, ...author }, update: author });
      }
      await audit(tx, access, { action: 'inspection.response_note', entityType: 'Inspection', entityId: id, meta: { question: answer.sortOrder, before: old?.note ?? null, after: note } });
      this.notifications.signal('INSPECTIONS', [access.membershipId]);
      return { note, updatedAt: note ? now : null };
    });
  }

  photo(access: Access, id: string, answerId: string, file: UploadedPhoto | undefined) {
    return this.inspections.savePhoto(access, id, answerId, file, 'BRANCH', async (tx, insp) => {
      await requireResponder(tx, access, insp);
      await this.announceFirst(tx, access, insp);
    });
  }

  async sign(access: Access, id: string, dto: SignInspectionDto) {
    const strokes = checkStrokes(dto.strokes ?? []);
    return this.db.run(access, async (tx) => {
      const insp = await this.inspections.load(tx, access, id, true);
      const role = await requireSigner(tx, access, insp);
      // Kilitten sonra alınır: imza, imzaladığı tamamlamadan önce görünmesin.
      const signedAt = new Date();
      const row = await tx.inspectionSignature.create({
        data: { accountId: access.accountId, inspectionId: id, role, strokes, scorePct: insp.scorePct, passed: insp.passed, signedById: access.userId, signedByName: await this.inspections.myName(tx, access), signedAt },
      });
      await audit(tx, access, { action: 'inspection.signed', entityType: 'Inspection', entityId: id, meta: { role, scorePct: insp.scorePct, drawn: strokes.length > 0 } });
      if (role === 'BRANCH') await this.tell(tx, access, insp, 'INSPECTION_SIGNED', (l) => t(l, 'Şube denetimi imzaladı: {sube}', { sube: insp.branch.name }), [insp.auditorId]);
      this.notifications.signal('INSPECTIONS', [access.membershipId]);
      return { id: row.id, role, signedAt };
    });
  }
}
