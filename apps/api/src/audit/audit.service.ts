import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { PrismaService } from '../db/prisma.service';
import { audit, AUDIT_ACTIONS, AuditActor, AuditEntry, publicMeta } from './audit';
import { labelText } from '../i18n/label-text';

export interface AuditListQuery {
  action?: string;
  actorUserId?: string;
  from?: Date;
  to?: Date;
  before?: Date;
  limit?: number;
}

@Injectable()
export class AuditService {
  constructor(private readonly db: PrismaService) {}

  /** İşlemin kendi veritabanı işleminden ayrı yazılan kayıt (ör. ödeme sağlayıcısıyla konuşan uçlar). */
  record(actor: AuditActor, entry: AuditEntry) {
    return this.db.run({ accountId: actor.accountId, userId: actor.userId ?? undefined }, (tx) => audit(tx, actor, entry));
  }

  /** Hesabın işlem kaydı, yeniden eskiye. Yalnızca hesap sahibi görür. */
  async list(access: Access, q: AuditListQuery) {
    const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
    return this.db.run(access, async (tx) => {
      const where: Prisma.AuditLogWhereInput = {
        ...(q.action ? { action: q.action } : {}),
        ...(q.actorUserId ? { actorUserId: q.actorUserId } : {}),
      };
      const createdAt: Prisma.DateTimeFilter = {};
      if (q.from) createdAt.gte = q.from;
      if (q.to) createdAt.lt = q.to;
      if (q.before) createdAt.lt = q.before;
      if (Object.keys(createdAt).length) where.createdAt = createdAt;
      const rows = await tx.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: limit });
      const actorIds = [...new Set(rows.map((r) => r.actorUserId).filter((x): x is string => !!x))];
      const actors = actorIds.length
        ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true, email: true } })
        : [];
      const byId = new Map(actors.map((a) => [a.id, a]));
      const items = rows.map((r) => {
        const platform = isPlatformEntry(r.meta);
        const actor = platform
          ? { ...PLATFORM_ACTOR, fullName: labelText(PLATFORM_ACTOR.fullName) }
          : r.actorUserId
            ? (byId.get(r.actorUserId) ?? { id: r.actorUserId, fullName: labelText('Silinmiş kişi'), email: null })
            : null;
        return {
          id: r.id,
          action: r.action,
          label: labelText((AUDIT_ACTIONS as Record<string, string>)[r.action]) ?? r.action,
          entityType: r.entityType,
          entityId: r.entityId,
          meta: publicMeta(r.meta),
          actor,
          // Destek ekibinin adresi müşteriye gösterilmez.
          ip: platform ? null : r.ip,
          createdAt: r.createdAt,
        };
      });
      return { items, nextBefore: rows.length === limit ? rows[rows.length - 1].createdAt : null };
    });
  }
}

/** Platform destek ekibinin işlemleri hesap kaydında kişi adı olmadan görünür. */
const PLATFORM_ACTOR = { id: null, fullName: 'Destek ekibi', email: null };

function isPlatformEntry(meta: unknown): boolean {
  return !!meta && typeof meta === 'object' && (meta as Record<string, unknown>).platform === true;
}
