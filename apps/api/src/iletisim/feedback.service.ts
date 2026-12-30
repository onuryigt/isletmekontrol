/**
 * Ürün önerisi ve geri bildirim.
 *
 *  - Panelde her üye gönderebilir (öneri, hata, beğeni, diğer; isteğe bağlı
 *    1-5 memnuniyet puanı ve gönderildiği sayfa).
 *  - Kişi kendi gönderdiklerini, hesap sahibi hesabın hepsini görür; ürün
 *    ekibinin verdiği durum ve not panelde görünür, durum değişince gönderen
 *    kişiye bildirim gider (gönderilen öneri kara kutuya düşmez).
 *  - Platform panelinde bütün hesapların önerileri `platform_product_feedback`
 *    veritabanı fonksiyonuyla (yalnız platform yöneticisi) okunur; durum
 *    değişikliği önerinin hesabının bağlamında yazılır.
 */
import { ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { PlatformActor } from '../platform/decorators';
import { platformAudit } from '../platform/platform-audit';
import { CreateFeedbackDto, FEEDBACK_KIND_LABELS, FEEDBACK_STATUS_LABELS, PlatformFeedbackQueryDto, PlatformFeedbackUpdateDto } from './dto';
import { tmsg } from '../i18n/msg';
import { t } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import { labelText } from '../i18n/label-text';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Bir kişi günde en çok bu kadar öneri gönderir. */
export const FEEDBACK_PER_DAY = 20;

type Row = Prisma.ProductFeedbackGetPayload<object>;

export function feedbackView(f: Row) {
  return {
    id: f.id,
    kind: f.kind,
    kindLabel: labelText(FEEDBACK_KIND_LABELS[f.kind as keyof typeof FEEDBACK_KIND_LABELS]) ?? f.kind,
    title: f.title,
    body: f.body,
    page: f.page,
    rating: f.rating,
    status: f.status,
    statusLabel: labelText(FEEDBACK_STATUS_LABELS[f.status as keyof typeof FEEDBACK_STATUS_LABELS]) ?? f.status,
    teamNote: f.teamNote,
    teamNoteAt: f.teamNoteAt,
    createdByName: f.createdByName,
    createdAt: f.createdAt,
  };
}

function mapDbError(e: unknown): never {
  const msg = String((e as { message?: string })?.message ?? '');
  if (msg.includes('platform_admin_required')) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
  throw e;
}

@Injectable()
export class FeedbackService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.productFeedback.findMany({
        where: access.isOwner ? {} : { createdByMembershipId: access.membershipId },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return { items: rows.map(feedbackView), seesAll: access.isOwner };
    });
  }

  async create(access: Access, dto: CreateFeedbackDto) {
    return this.db.run(access, async (tx) => {
      const recent = await tx.productFeedback.count({ where: { createdByMembershipId: access.membershipId, createdAt: { gt: new Date(Date.now() - 86_400_000) } } });
      if (recent >= FEEDBACK_PER_DAY) {
        throw new HttpException({ statusCode: 429, code: 'TOO_MANY_FEEDBACK', message: tmsg('Bir günde en fazla {sayi} öneri gönderilebilir.', { sayi: FEEDBACK_PER_DAY }) }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      const f = await tx.productFeedback.create({
        data: {
          accountId: access.accountId,
          kind: dto.kind,
          title: dto.title,
          body: dto.body,
          page: dto.page ?? null,
          rating: dto.rating ?? null,
          createdByUserId: access.userId,
          createdByMembershipId: access.membershipId,
          createdByName: user?.fullName ?? 'Kişi',
        },
      });
      await audit(tx, access, { action: 'feedback.created', entityType: 'PRODUCT_FEEDBACK', entityId: f.id, meta: { kind: dto.kind, title: dto.title } });
      return feedbackView(f);
    });
  }

  // ---- platform paneli ----

  async platformList(actor: PlatformActor, q: PlatformFeedbackQueryDto) {
    const lim = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const off = Math.max(q.offset ?? 0, 0);
    const status = q.status ?? 'active';
    try {
      return await this.db.run({ userId: actor.userId }, async (tx) => {
        const rows = await tx.$queryRaw<Record<string, unknown>[]>(
          Prisma.sql`SELECT * FROM platform_product_feedback(${q.q ?? null}::text, ${status}::text, ${q.kind ?? null}::text, ${lim}::int, ${off}::int)`,
        );
        const [news] = await tx.$queryRaw<{ total: bigint | null }[]>(
          Prisma.sql`SELECT max(total_count) AS total FROM platform_product_feedback(NULL, 'new', NULL, 1, 0)`,
        );
        await platformAudit(tx, actor.userId, { action: 'feedback.listed', meta: { status, q: q.q ?? null, offset: off } });
        return {
          items: rows.map(({ total_count: _t, ...r }) => ({
            ...r,
            kindLabel: labelText(FEEDBACK_KIND_LABELS[String(r.kind) as keyof typeof FEEDBACK_KIND_LABELS]) ?? r.kind,
            statusLabel: labelText(FEEDBACK_STATUS_LABELS[String(r.status) as keyof typeof FEEDBACK_STATUS_LABELS]) ?? r.status,
          })),
          total: rows.length ? Number(rows[0].total_count) : 0,
          newCount: Number(news?.total ?? 0),
          limit: lim,
          offset: off,
        };
      });
    } catch (e) {
      mapDbError(e);
    }
  }

  async platformUpdate(actor: PlatformActor, id: string, dto: PlatformFeedbackUpdateDto) {
    if (!UUID.test(id)) throw new NotFoundException('Öneri bulunamadı.');
    let accountId: string | null = null;
    try {
      accountId = await this.db.run({ userId: actor.userId }, async (tx) => {
        const rows = await tx.$queryRaw<{ id: string | null }[]>`SELECT platform_product_feedback_account(${id}::uuid) AS id`;
        return rows[0]?.id ?? null;
      });
    } catch (e) {
      mapDbError(e);
    }
    if (!accountId) throw new NotFoundException('Öneri bulunamadı.');
    const acc = accountId;
    return this.db.run({ accountId: acc, userId: actor.userId }, async (tx) => {
      const f = await tx.productFeedback.findUnique({ where: { id } });
      if (!f) throw new NotFoundException('Öneri bulunamadı.');
      const noteChanged = dto.teamNote !== undefined && (dto.teamNote ?? null) !== f.teamNote;
      const u = await tx.productFeedback.update({
        where: { id },
        data: { status: dto.status, ...(noteChanged ? { teamNote: dto.teamNote ?? null, teamNoteAt: new Date() } : {}) },
      });
      await platformAudit(tx, actor.userId, { action: 'feedback.status_changed', accountId: acc, targetType: 'product_feedback', targetId: id, meta: { from: f.status, to: dto.status } });
      await audit(tx, { accountId: acc, userId: null }, { action: 'feedback.status_changed', entityType: 'PRODUCT_FEEDBACK', entityId: id, meta: { from: f.status, to: dto.status, platform: true } });
      if ((f.status !== dto.status || noteChanged) && f.createdByMembershipId) {
        const statusLabel = FEEDBACK_STATUS_LABELS[dto.status as keyof typeof FEEDBACK_STATUS_LABELS];
        await notifyLocalized(this.notifications, tx, acc, {
          kind: 'FEEDBACK_UPDATE',
          title: (l) => t(l, 'Öneriniz: {durum} · {baslik}', { durum: statusLabel === undefined ? statusLabel : t(l, statusLabel), baslik: f.title }).slice(0, 160),
          body: dto.teamNote ?? null,
          link: '/panel/oneriler',
          entityType: 'ACCOUNT',
          entityId: acc,
          recipients: [f.createdByMembershipId],
        });
      }
      return feedbackView(u);
    });
  }
}
