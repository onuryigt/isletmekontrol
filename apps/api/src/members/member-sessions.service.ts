/**
 * Yöneticinin, tamamını yönettiği kişinin bu hesaptaki açık panel ve telefon
 * oturumlarını görmesi ve kapatması.
 *
 * Sınır: yalnız bu hesapta kullanılmış oturumlar görünür ve yalnız bu
 * hesaptaki kullanımı kapanır. Kişinin başka bir hesapta üyeliği olduğu ne
 * listede ne yanıtta belli olur. Kasa oturumları (PIN/QR) burada değildir.
 */
import { Injectable, NotFoundException } from '@nestjs/common';

import type { Access } from '../access/access';
import { describeDevice, deviceOnScreen } from '../account/device';
import { isPhoneApp } from '../account/member-session-gate';
import { LiveSessionsService } from '../account/live-sessions.service';
import { SessionsService } from '../account/sessions.service';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { t } from '../i18n/dictionary';
import { NotificationsService } from '../notifications/notifications.service';
import { actorName, managedPerson } from './manage-person';
import { revokePhoneLinks } from './revoke-phone-links';

/** Listelenen en fazla oturum. */
const LIST_MAX = 100;
const appAccessOf = (s: { appStoppedAt: Date | null; appStoppedByName: string | null } | null) => ({ allowed: !s?.appStoppedAt, stoppedAt: s?.appStoppedAt ?? null, stoppedByName: s?.appStoppedByName ?? null });

/** Bu süre içinde aynı yetkilinin "hepsini kapat" yinelemesi, kapanan oturum yoksa ayrıca kaydolmaz. */
const REPEAT_MS = 60_000;

@Injectable()
export class MemberSessionsService {
  constructor(
    private readonly db: PrismaService,
    private readonly sessions: SessionsService,
    private readonly live: LiveSessionsService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(access: Access, membershipId: string) {
    const { rows, appAccess } = await this.openRows(access, membershipId);
    return {
      appAccess,
      items: rows.map((r) => {
        const device = deviceOnScreen(r.userAgent);
        return { id: r.id, device, app: device.kind === 'app', appVersion: r.appVersion, firstSeenAt: r.createdAt, lastSeenAt: r.lastSeenAt };
      }),
    };
  }

  /** Tek oturumu kapatır. Zaten kapanmışsa `closed: 0`; ikinci haber gitmez. */
  async close(access: Access, membershipId: string, id: string) {
    const { userId, rows, known } = await this.openRows(access, membershipId);
    if (!known.has(id)) throw new NotFoundException('Oturum bulunamadı.');
    const row = rows.find((r) => r.id === id);
    if (!row) return { closed: 0 };
    const closed = await this.db.run(access, async (tx) => {
      await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const byName = await actorName(tx, access);
      const res = await tx.memberSession.updateMany({ where: { id, membershipId, revokedAt: null }, data: { revokedAt: new Date(), revokedByName: byName } });
      if (!res.count) return 0;
      // Eski sürüm uygulamanın kaydettiği adres hangi oturumun olduğunu söylemez: uygulama oturumu kapanınca o da silinir.
      const app = describeDevice(row.userAgent).kind === 'app';
      await tx.pushDevice.deleteMany({ where: { membershipId, OR: [{ sessionId: row.sessionId }, ...(app ? [{ sessionId: null }] : [])] } });
      this.live.end(membershipId, [row.sessionId]);
      await this.log(tx, access, membershipId, [row.userAgent], false);
      await this.tell(tx, access, membershipId, byName, describeDevice(row.userAgent).label);
      return 1;
    });
    if (closed) await this.sessions.endForAccount(userId, access.accountId, [row.sessionId]);
    return { closed };
  }

  /**
   * Kişinin bu hesaptaki bütün oturumlarını kapatır; bu hesapta henüz
   * kullanılmamış (listede olmayan) oturumlar da geçersiz olur. Dönen sayı
   * yalnız listedekilerdir. Listede olmayan bir oturumun kapandığını yalnız
   * kişi öğrenir: o oturum başka hesabın olabilir, yöneticiye söylenmez.
   */
  async closeAll(access: Access, membershipId: string) {
    const { userId, rows, open, revoked } = await this.openRows(access, membershipId);
    const closed = await this.db.run(access, async (tx) => {
      await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const byName = await actorName(tx, access);
      const now = new Date();
      // Kilitten sonra okunur: aynı anda gelen istek kapattıysa kapanacak bir şey kalmamıştır.
      const before = (await tx.memberSecurity.findUnique({ where: { membershipId }, select: { sessionsValidAfter: true } }))?.sessionsValidAfter;
      await tx.memberSecurity.upsert({
        where: { membershipId },
        create: { membershipId, accountId: access.accountId, sessionsValidAfter: now },
        update: { sessionsValidAfter: now },
      });
      const data = { revokedAt: now, revokedByName: byName };
      const { count } = await tx.memberSession.updateMany({ where: { id: { in: rows.map((r) => r.id) }, revokedAt: null }, data });
      await tx.memberSession.updateMany({ where: { membershipId, revokedAt: null }, data });
      await tx.pushDevice.deleteMany({ where: { membershipId } });
      this.live.end(membershipId);
      if (count || !(await this.justClosedAll(tx, access, membershipId, now))) await this.log(tx, access, membershipId, rows.slice(0, count).map((r) => r.userAgent), true);
      const unlisted = [...open].some(([id, openedAt]) => !revoked.has(id) && !(before && openedAt <= before));
      if (count || unlisted) await this.tell(tx, access, membershipId, byName);
      return count;
    });
    await this.sessions.endForAccount(userId, access.accountId);
    return { closed };
  }

  /**
   * Kişinin yalnız telefon uygulamasından bu hesaba girişini durdurur ya da
   * yeniden açar; tarayıcı ve kasa etkilenmez. Oturumlar silinmez: açılınca
   * uygulama yeniden giriş istemeden sürer, bildirim adresini kendisi yollar.
   */
  setAppAccess(access: Access, membershipId: string, allowed: boolean) {
    return this.db.run(access, async (tx) => {
      await managedPerson(tx, access, membershipId, 'EMPLOYMENT', { lock: true });
      const old = await tx.memberSecurity.findUnique({ where: { membershipId } });
      if (!old?.appStoppedAt === allowed) return appAccessOf(old);
      const byName = await actorName(tx, access);
      const data = allowed ? { appStoppedAt: null, appStoppedByName: null } : { appStoppedAt: new Date(), appStoppedByName: byName };
      const saved = await tx.memberSecurity.upsert({ where: { membershipId }, create: { membershipId, accountId: access.accountId, ...data }, update: data });
      if (!allowed) {
        await revokePhoneLinks(tx, membershipId);
        await tx.pushDevice.deleteMany({ where: { membershipId } });
        const used = await tx.memberSession.findMany({ where: { membershipId, revokedAt: null }, select: { sessionId: true, userAgent: true } });
        const apps = used.filter((s) => isPhoneApp(s.userAgent)).map((s) => s.sessionId);
        if (apps.length) this.live.end(membershipId, apps);
      }
      await audit(tx, access, { action: 'member.app_access_changed', entityType: 'Membership', entityId: membershipId, meta: { allowed } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'MEMBER_APP_ACCESS',
        title: (lang) => t(lang, allowed ? 'Telefon uygulaması girişiniz açıldı' : 'Telefon uygulaması girişiniz durduruldu'),
        body: (lang) => {
          const ad = byName ?? t(lang, 'Yöneticiniz');
          return allowed
            ? t(lang, '{ad} telefon uygulamasından girişinizi yeniden açtı.', { ad })
            : t(lang, '{ad} telefon uygulamasından girişinizi durdurdu. Tarayıcıdan girmeyi sürdürebilirsiniz.', { ad });
        },
        entityType: 'MEMBER',
        entityId: membershipId,
        recipients: [membershipId],
      });
      return appAccessOf(saved);
    });
  }

  /** Aynı yetkili bu işi az önce yaptı mı (çift tıklama, ağ yinelemesi)? */
  private async justClosedAll(tx: Tx, access: Access, membershipId: string, now: Date): Promise<boolean> {
    const last = await tx.auditLog.findFirst({
      where: {
        accountId: access.accountId, createdAt: { gt: new Date(now.getTime() - REPEAT_MS) }, actorUserId: access.userId,
        action: 'member.sessions_closed', entityId: membershipId, meta: { path: ['all'], equals: true },
      },
      select: { id: true },
    });
    return !!last;
  }

  /** Yetkiyi denetler; kişinin bu hesapta kullandığı ve hâlâ açık olan oturumlar (son hareket önce). */
  private async openRows(access: Access, membershipId: string) {
    const { userId, all, cutoff, appAccess } = await this.db.run(access, async (tx) => {
      const person = await managedPerson(tx, access, membershipId, 'EMPLOYMENT');
      const all = await tx.memberSession.findMany({ where: { membershipId }, orderBy: { lastSeenAt: 'desc' }, take: LIST_MAX });
      const security = await tx.memberSecurity.findUnique({ where: { membershipId }, select: { sessionsValidAfter: true, appStoppedAt: true, appStoppedByName: true } });
      return { userId: person.userId, all, cutoff: security?.sessionsValidAfter ?? null, appAccess: appAccessOf(security) };
    });
    const alive = all.filter((r) => !r.revokedAt && !(cutoff && r.createdAt <= cutoff));
    const open = await this.sessions.openSessions(userId);
    return {
      userId,
      appAccess,
      known: new Set(all.map((r) => r.id)),
      rows: alive.filter((r) => open.has(r.sessionId)),
      open,
      revoked: new Set(all.filter((r) => r.revokedAt).map((r) => r.sessionId)),
    };
  }

  private async log(tx: Tx, access: Access, membershipId: string, userAgents: (string | null)[], all: boolean) {
    const devices = [...new Set(userAgents.map((ua) => describeDevice(ua).label))];
    await audit(tx, access, { action: 'member.sessions_closed', entityType: 'Membership', entityId: membershipId, meta: { all, count: userAgents.length, devices } });
  }

  /** Kişiye haber; `device` yoksa bütün oturumları kapanmıştır. */
  private async tell(tx: Tx, access: Access, membershipId: string, byName: string | null, device?: string) {
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'MEMBER_SESSION_CLOSED',
      title: (lang) => t(lang, 'Oturumunuz kapatıldı'),
      body: (lang) => {
        const ad = byName ?? t(lang, 'Yöneticiniz');
        return device === undefined
          ? t(lang, '{ad} bu hesaptaki bütün oturumlarınızı kapattı. Yeniden giriş yapabilirsiniz.', { ad })
          : t(lang, '{ad} şu cihazdaki oturumunuzu kapattı: {cihaz}. Yeniden giriş yapabilirsiniz.', { ad, cihaz: t(lang, device) });
      },
      entityType: 'MEMBER',
      entityId: membershipId,
      recipients: [membershipId],
    });
  }
}
