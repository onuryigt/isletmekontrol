import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { NOTIFICATION_CHANNELS, NotificationChannel, PushChannel } from './channels';
import { isExpoPushToken } from './push';

/** Bildirimin neyle ilgili olduğu; arayüz buna göre ilgili ekrana gider. */
export type NotificationEntity = 'LEAVE' | 'TASK' | 'SHIFT' | 'MEMBER' | 'ACCOUNT' | 'BRANCH';

export interface NewNotification {
  kind: string;
  title: string;
  body?: string | null;
  entityType?: NotificationEntity;
  entityId?: string | null;
  link?: string | null;
  /** Alıcı üyelikler. Tekrarlar ve `exclude` ayıklanır. */
  recipients: (string | null | undefined)[];
  /** Genelde işlemi yapan kişi: kendi yaptığı şey için bildirim almaz. */
  exclude?: string | null;
}

export interface NotificationListQuery {
  unread?: boolean;
  limit?: number;
  before?: Date;
}

const MAX_TITLE = 200;
const MAX_BODY = 500;

/**
 * Uygulama içi bildirimler. `notify` her zaman çağıranın veritabanı
 * işleminin içinde çalışır: işlem geri alınırsa bildirim de oluşmaz. Dış
 * kanallara (e-posta, push, SMS) gönderim işlem kaydedildikten sonra yapılır
 * ve hata verse bile asıl işlemi etkilemez.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');

  constructor(
    private readonly db: PrismaService,
    @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[],
  ) {
    for (const ch of channels) {
      if (ch instanceof PushChannel) ch.onInvalidTokens = (accountId, tokens) => this.removeTokens(accountId, tokens);
    }
  }

  async notify(tx: Tx, accountId: string, n: NewNotification): Promise<number> {
    const recipients = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.exclude))];
    if (recipients.length === 0) return 0;
    const title = n.title.slice(0, MAX_TITLE);
    const body = n.body ? n.body.slice(0, MAX_BODY) : null;
    await tx.notification.createMany({
      data: recipients.map((membershipId) => ({
        accountId,
        membershipId,
        kind: n.kind,
        title,
        body,
        link: n.link ?? null,
        entityType: n.entityType ?? null,
        entityId: n.entityId ?? null,
      })),
    });
    if (this.channels.length) {
      onCommit(() => this.deliver(accountId, recipients, { kind: n.kind, title, body, link: n.link ?? null }));
    }
    return recipients.length;
  }

  private async deliver(
    accountId: string,
    membershipIds: string[],
    n: { kind: string; title: string; body: string | null; link: string | null },
  ) {
    const people = await this.db.run({ accountId }, (tx) =>
      tx.membership.findMany({
        where: { id: { in: membershipIds }, status: 'ACTIVE' },
        select: {
          id: true,
          user: { select: { fullName: true, email: true, phone: true } },
          pushDevices: { select: { token: true, platform: true } },
        },
      }),
    );
    for (const p of people) {
      for (const ch of this.channels) {
        try {
          await ch.deliver({ accountId, membershipId: p.id, ...n, recipient: p.user, devices: p.pushDevices });
        } catch (e) {
          this.logger.error(`${ch.name} kanalına bildirim gönderilemedi: ${(e as Error).message}`);
        }
      }
    }
  }

  async list(access: Access, q: NotificationListQuery) {
    const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
    return this.db.run(access, async (tx) => {
      const rows = await tx.notification.findMany({
        where: {
          membershipId: access.membershipId,
          ...(q.unread ? { readAt: null } : {}),
          ...(q.before ? { createdAt: { lt: q.before } } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: limit,
      });
      const unread = await tx.notification.count({ where: { membershipId: access.membershipId, readAt: null } });
      return {
        unread,
        items: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          title: r.title,
          body: r.body,
          link: r.link,
          entityType: r.entityType,
          entityId: r.entityId,
          read: r.readAt !== null,
          createdAt: r.createdAt,
        })),
      };
    });
  }

  async unreadCount(access: Access) {
    return this.db.run(access, async (tx) => ({
      unread: await tx.notification.count({ where: { membershipId: access.membershipId, readAt: null } }),
    }));
  }

  async markRead(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const n = await tx.notification.findUnique({ where: { id } });
      if (!n || n.membershipId !== access.membershipId) throw new NotFoundException('Bildirim bulunamadı.');
      if (!n.readAt) await tx.notification.update({ where: { id }, data: { readAt: new Date() } });
      return { id, read: true };
    });
  }

  async markAllRead(access: Access) {
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.updateMany({
        where: { membershipId: access.membershipId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: r.count };
    });
  }

  /** Telefonu bildirim almak üzere kaydeder (giriş yapınca). Aynı cihaz başka kişideyse ona geçer. */
  async registerDevice(access: Access, token: string, platform: 'IOS' | 'ANDROID') {
    if (!isExpoPushToken(token)) throw new BadRequestException('Bildirim adresi geçersiz.');
    return this.db.run(access, async (tx) => {
      const existing = await tx.pushDevice.findFirst({ where: { token } });
      if (existing) {
        await tx.pushDevice.update({ where: { id: existing.id }, data: { membershipId: access.membershipId, platform } });
      } else {
        await tx.pushDevice.create({ data: { accountId: access.accountId, membershipId: access.membershipId, token, platform } });
      }
      return { registered: true };
    });
  }

  /** Çıkış yapınca: bu cihaza artık bildirim gitmez. Yalnızca kendi cihazını silebilir. */
  async unregisterDevice(access: Access, token: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.pushDevice.deleteMany({ where: { token, membershipId: access.membershipId } });
      return { removed: r.count };
    });
  }

  private async removeTokens(accountId: string, tokens: string[]) {
    await this.db.run({ accountId }, (tx) => tx.pushDevice.deleteMany({ where: { token: { in: tokens } } }));
  }
}
