import { BadRequestException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { NOTIFICATION_CHANNELS, NotificationChannel, PushChannel } from './channels';
import { CATEGORIES, inAppOn, pushOn, StoredPreference, toStored, wantsInApp, wantsPush } from './preferences';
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
    const candidates = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.exclude))];
    if (candidates.length === 0) return 0;
    // Kişinin kapattığı kategoride bildirim hiç oluşturulmaz.
    const prefs = await tx.notificationPreference.findMany({ where: { membershipId: { in: candidates } } });
    const prefOf = new Map(prefs.map((p) => [p.membershipId, p]));
    const recipients = candidates.filter((id) => wantsInApp(prefOf.get(id), n.kind));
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
          notificationPref: { select: { mutedInApp: true, mutedPush: true } },
        },
      }),
    );
    for (const p of people) {
      for (const ch of this.channels) {
        if (ch.name === 'push' && !wantsPush(p.notificationPref, n.kind)) continue;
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

  /** Kişinin bildirim tercihleri. Satış kategorisi yalnızca satışları görebilene gösterilir. */
  async getPreferences(access: Access) {
    return this.db.run(access, async (tx) => {
      const [pref, devices] = await Promise.all([
        tx.notificationPreference.findUnique({ where: { accountId_membershipId: { accountId: access.accountId, membershipId: access.membershipId } } }),
        tx.pushDevice.count({ where: { membershipId: access.membershipId } }),
      ]);
      return this.preferencesView(access, pref, devices);
    });
  }

  async setPreferences(access: Access, choices: { code: string; inApp: boolean; push: boolean }[]) {
    const known = new Set(CATEGORIES.map((c) => c.code as string));
    const unknown = choices.find((c) => !known.has(c.code));
    if (unknown) throw new BadRequestException(`Bilinmeyen bildirim kategorisi: ${unknown.code}`);
    return this.db.run(access, async (tx) => {
      const key = { accountId_membershipId: { accountId: access.accountId, membershipId: access.membershipId } };
      const previous = await tx.notificationPreference.findUnique({ where: key });
      const stored = toStored(choices, previous);
      const row = await tx.notificationPreference.upsert({
        where: key,
        create: { accountId: access.accountId, membershipId: access.membershipId, ...stored },
        update: stored,
      });
      const devices = await tx.pushDevice.count({ where: { membershipId: access.membershipId } });
      return this.preferencesView(access, row, devices);
    });
  }

  private preferencesView(access: Access, pref: StoredPreference | null, devices: number) {
    const pushChannel = this.channels.find((c) => c.name === 'push');
    return {
      categories: CATEGORIES.filter((c) => !c.permission || access.has(c.permission)).map((c) => ({
        code: c.code,
        label: c.label,
        description: c.description,
        locked: !!c.locked,
        inApp: inAppOn(pref, c.code),
        push: pushOn(pref, c.code),
      })),
      /** Bu kişinin bildirim alacak kayıtlı telefonu sayısı. */
      devices,
      /** Sunucuda telefon bildirimi kanalı açık mı (PUSH_DRIVER seçilmiş mi). */
      pushEnabled: !!pushChannel && pushChannel instanceof PushChannel && pushChannel.sender.driver !== 'none',
    };
  }

  private async removeTokens(accountId: string, tokens: string[]) {
    await this.db.run({ accountId }, (tx) => tx.pushDevice.deleteMany({ where: { token: { in: tokens } } }));
  }
}
