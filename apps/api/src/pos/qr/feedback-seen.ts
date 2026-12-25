// QR görüşünü görüldü yapma. İlk işaretleyen ve saati kalır; misafir yanıtını
// değiştirince işaret kalkar (`qr.service.ts`), görüş yeniden görülmemiş sayılır.
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import type { Tx } from '../../db/prisma.service';
import { actorName } from '../../stock/stock-common';
import type { NotificationsService } from '../../notifications/notifications.service';
import { membersCoveringBranch } from '../../notifications/recipients';
import type { BranchScope } from '../delivery/settings';
import type { FeedbackSeenDto } from './feedback-forms.dto';

/** `seen=false` yalnız görülmemişler, `seen=true` yalnız görülenler; verilmezse hepsi. */
export function seenFilter(raw: unknown): boolean | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (raw !== 'true' && raw !== 'false') throw new BadRequestException('Görüldü süzgeci true ya da false olmalı.');
  return raw === 'true';
}

export const seenView = (f: { seenAt: Date | null; seenByName: string | null }) => ({ seenAt: f.seenAt, seenBy: f.seenByName });

/** Görüş geldi ya da görüldü işareti değişti: şubeyi yönetenlerin açık listesi ve sayısı tazelenir. */
export async function signalFeedback(tx: Tx, notifications: NotificationsService, s: { accountId: string; branchId: string; businessId: string }) {
  notifications.signal('COMPLAINTS', await membersCoveringBranch(tx, s.accountId, 'POS_MANAGE', { id: s.branchId, businessId: s.businessId }));
}

export async function markSeen(tx: Tx, s: BranchScope, a: Access, dto: FeedbackSeenDto) {
  const ids = [...new Set(dto.ids.map(id => id.toLowerCase()))];
  const mine = { accountId: s.accountId, branchId: s.branchId };
  const where = { ...mine, id: { in: ids } };
  if (await tx.posQrFeedback.count({ where }) !== ids.length) throw new NotFoundException('Görüş bulunamadı.');
  const seen = dto.seen ?? true;
  const { count: updated } = seen
    ? await tx.posQrFeedback.updateMany({
      where: { ...where, seenAt: null, ...(dto.asOf ? { OR: [{ changedAt: null }, { changedAt: { lte: new Date(dto.asOf) } }] } : {}) },
      data: { seenAt: new Date(), seenById: a.membershipId, seenByName: await actorName(tx, a) },
    })
    : await tx.posQrFeedback.updateMany({ where: { ...where, seenAt: { not: null } }, data: { seenAt: null, seenById: null, seenByName: null } });
  if (updated) {
    await audit(tx, a, {
      action: seen ? 'pos.qr_feedback_seen' : 'pos.qr_feedback_unseen', entityType: 'Branch', entityId: s.branchId,
      meta: { branchId: s.branchId, count: updated, ...(ids.length === 1 ? { feedbackId: ids[0] } : {}) },
    });
  }
  const rows = new Map((await tx.posQrFeedback.findMany({ where, select: { id: true, seenAt: true, seenByName: true } })).map(r => [r.id, r]));
  return {
    updated, items: ids.map(id => ({ id, ...seenView(rows.get(id)!) })),
    unseen: await tx.posQrFeedback.count({ where: { ...mine, seenAt: null } }),
  };
}
