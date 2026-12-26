/**
 * Kullanıcı oturumları (54. aşama): her girişte bir oturum satırı açılır ve
 * oturum jetonu bu satırın kimliğini (`sid`) taşır. Satır kapatılınca
 * (çıkış, "diğerlerini kapat", parola değişikliği) jeton süresi dolmadan
 * geçersiz olur. Oturum satırları kişiye aittir (RLS: app.user_id).
 *
 * Yenileme (`renew`) aynı satıra yeni jeton verir; satır yalnızca açıkken ve
 * iki sınırın içindeyken uzar: boşta kalma (JWT_TTL_SECONDS) ve girişten
 * itibaren kesin süre (SESSION_MAX_SECONDS).
 *
 * Oturum kimliği olmayan eski jetonlar süreleri dolana kadar geçerlidir
 * (geriye uyum); parola değişikliği onları da `passwordChangedAt` ile kapatır.
 */
import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';

import { PrismaService, type Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { currentPortal, portalAdmin, portalDenied } from '../platform/portal';
import { describeDevice } from './device';
import { sessionEnded, sessionExpired } from './session-errors';

/** Son görülme en fazla bu sıklıkla yazılır (her istekte yazmamak için). */
export const TOUCH_INTERVAL_MS = 5 * 60_000;

export type RevokeReason = 'LOGOUT' | 'USER' | 'OTHERS' | 'PASSWORD' | 'EMAIL' | 'RESET' | 'MANAGER';

/** Jeton ömrü: kişi bu süre boyunca hiçbir şey yapmazsa yeniden giriş yapar. */
export function tokenTtlSeconds(): number {
  return Number(process.env.JWT_TTL_SECONDS ?? 3600);
}

/** Girişten itibaren kesin sınır. Varsayılan 12 saat; jeton ömründen kısa olamaz. */
export function sessionMaxSeconds(): number {
  const n = Number(process.env.SESSION_MAX_SECONDS);
  return Math.max(Number.isFinite(n) && n > 0 ? n : 43_200, tokenTtlSeconds());
}

/** Güvenlik olayı türleri (kişinin güvenlik sayfasında listelenir). */
export const SECURITY_EVENT_LABEL: Record<string, string> = {
  LOGIN: 'Giriş yapıldı',
  LOGOUT: 'Çıkış yapıldı',
  PASSWORD_CHANGED: 'Parola değişti',
  PASSWORD_RESET: 'Parola e-postadaki bağlantıyla sıfırlandı',
  PASSWORD_CHANGE_FAILED: 'Parola değiştirme denemesi: mevcut parola hatalı',
  EMAIL_CHANGE_FAILED: 'E-posta değiştirme denemesi: mevcut parola hatalı',
  EMAIL_CHANGE_REQUESTED: 'E-posta değişikliği istendi',
  EMAIL_CHANGE_CANCELLED: 'E-posta değişikliği iptal edildi',
  EMAIL_CHANGED: 'E-posta adresi değişti',
  PROFILE_UPDATED: 'Profil bilgileri değişti',
  SESSION_REVOKED: 'Bir oturum kapatıldı',
  SESSIONS_REVOKED: 'Diğer bütün oturumlar kapatıldı',
  SESSION_CLOSED_BY_MANAGER: 'Yöneticiniz oturumunuzu kapattı',
  // u-merkez G10
  TWO_FACTOR_ENABLED: 'İki adımlı doğrulama açıldı',
  TWO_FACTOR_DISABLED: 'İki adımlı doğrulama kapatıldı',
  TWO_FACTOR_FAILED: 'Girişte hatalı doğrulama kodu',
  TWO_FACTOR_BACKUP_USED: 'Girişte yedek kod kullanıldı',
  TWO_FACTOR_CODES_RENEWED: 'Yedek kodlar yenilendi',
  TRUSTED_DEVICE_REVOKED: 'Hatırlanan bir cihaz kaldırıldı',
};

export async function recordSecurityEvent(tx: Tx, userId: string, kind: keyof typeof SECURITY_EVENT_LABEL, meta: Record<string, unknown> = {}) {
  const req = currentRequestMeta();
  await tx.userSecurityEvent.create({
    data: { userId, kind, meta: meta as Prisma.InputJsonValue, ip: req.ip ?? null, userAgent: req.userAgent?.slice(0, 300) ?? null },
  });
}

export type SessionState = 'open' | 'expired' | 'ended';

/**
 * Jetondaki oturumun durumu. Bilerek kapatılan ya da parola değişmeden önce
 * açılmış oturum 'ended', yalnızca süresi dolan 'expired'. Oturum açıksa ve
 * `touch` verilmişse son görülme (seyrek) güncellenir; diğer durumlarda hiçbir
 * şey yazılmaz. Jeton doğrulamasının kendi işleminde çağrılır (TokenVerifier).
 */
export async function sessionActive(
  tx: Tx,
  userId: string,
  sessionId: string,
  opts: { passwordChangedAt: Date | null; touch: boolean; now: Date },
): Promise<{ state: SessionState; openedAt?: Date }> {
  const { passwordChangedAt, touch, now } = opts;
  const s = await tx.userSession.findUnique({ where: { id: sessionId } });
  if (!s || s.userId !== userId || s.revokedAt || (passwordChangedAt && s.createdAt < passwordChangedAt)) return { state: 'ended' };
  if (s.expiresAt <= now) return { state: 'expired', openedAt: s.createdAt };
  if (touch && now.getTime() - s.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
    const ip = currentRequestMeta().ip ?? null;
    await tx.userSession.update({ where: { id: s.id }, data: { lastSeenAt: now, ...(ip ? { lastIp: ip } : {}) } });
  }
  return { state: 'open', openedAt: s.createdAt };
}

const seconds = (at: Date) => Math.floor(at.getTime() / 1000);

const renewalDenied = () =>
  new ForbiddenException({ statusCode: 403, code: 'SESSION_RENEWAL_DENIED', message: 'Oturumunuz uzatılamıyor; süresi dolunca yeniden giriş yapın.' });

@Injectable()
export class SessionsService {
  /** Testler için saat. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /**
   * Yeni oturum açar ve jetonunu döner (giriş, kayıt, davetle katılım, parola
   * değişikliği). `passwordHash`, çağıranın doğruladığı ya da yazdığı paroladır:
   * kişi satırı paylaşımlı kilitlenir ve parola bu arada değiştiyse oturum
   * açılmaz. Değişiklik kilidi beklerse yeni oturumu da görüp kapatır.
   */
  async issue(userId: string, passwordHash: string, opts: { event?: boolean } = {}): Promise<{ token: string; sessionId: string }> {
    const req = currentRequestMeta();
    const now = this.now();
    const session = await this.db.run({ userId }, async (tx) => {
      const [user] = await tx.$queryRaw<{ password_hash: string }[]>`SELECT password_hash FROM users WHERE id = ${userId}::uuid FOR SHARE`;
      if (user?.password_hash !== passwordHash) throw new UnauthorizedException('Parolanız değişti, yeniden giriş yapın.');
      const row = await tx.userSession.create({
        data: {
          userId,
          ip: req.ip ?? null,
          lastIp: req.ip ?? null,
          userAgent: req.userAgent?.slice(0, 300) ?? null,
          createdAt: now,
          lastSeenAt: now,
          expiresAt: new Date(now.getTime() + tokenTtlSeconds() * 1000),
        },
      });
      if (opts.event !== false) await recordSecurityEvent(tx, userId, 'LOGIN', { sessionId: row.id });
      return row;
    });
    const token = await this.jwt.signAsync({ sub: userId, sid: session.id, portal: req.portal, iat: seconds(now) });
    return { token, sessionId: session.id };
  }

  /**
   * Açık oturuma yeni jeton verir; oturum kimliği değişmez, eski jeton kendi
   * süresi dolana kadar geçerli kalır (aynı anda gelen yenilemelerin hepsi
   * geçer). Kişinin askıda olmayan bir hesapta etkin üyeliği ya da etkin
   * platform görevi olmalıdır. Satır önce kilitlenir: araya giren çıkış, parola
   * değişikliği ya da kapatma kaydedildiyse oturum uzamaz.
   */
  async renew(userId: string, sessionId: string | undefined): Promise<{ accessToken: string; renewAfterSeconds: number }> {
    if (!sessionId) throw renewalDenied();
    const portal = currentPortal();
    const ttl = tokenTtlSeconds();
    const { now, expiresAt } = await this.db.run({ userId }, async (tx) => {
      await tx.$queryRaw`SELECT id FROM user_sessions WHERE id = ${sessionId}::uuid FOR UPDATE`;
      const now = this.now();
      const row = await tx.userSession.findUnique({ where: { id: sessionId } });
      if (!row || row.userId !== userId || row.revokedAt) throw sessionEnded();
      if (row.expiresAt <= now) throw sessionExpired();

      if (portal) {
        if (!(await portalAdmin(tx, userId))) throw portalDenied();
      } else {
        const memberships = await tx.membership.count({ where: { userId, status: 'ACTIVE', account: { status: { not: 'SUSPENDED' } } } });
        if (!memberships && !(await portalAdmin(tx, userId))) throw renewalDenied();
      }

      const end = row.createdAt.getTime() + sessionMaxSeconds() * 1000;
      const expiresAt = new Date(Math.max(row.expiresAt.getTime(), Math.min(now.getTime() + ttl * 1000, end)));
      const ip = currentRequestMeta().ip;
      const saved = await tx.userSession.updateMany({
        where: { id: sessionId, userId, revokedAt: null, expiresAt: { gt: now } },
        data: { expiresAt, lastSeenAt: now, ...(ip ? { lastIp: ip } : {}) },
      });
      if (!saved.count) throw sessionEnded();
      return { now, expiresAt };
    });
    const expiresIn = Math.max(1, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));
    return {
      accessToken: await this.jwt.signAsync({ sub: userId, sid: sessionId, portal, iat: seconds(now) }, { expiresIn }),
      renewAfterSeconds: Math.max(1, Math.min(300, Math.floor(ttl / 4))),
    };
  }

  /** Kişinin açık oturumları (yeni → eski); şu anki oturum işaretli. */
  async list(userId: string, currentSessionId: string | undefined, now = new Date()) {
    const rows = await this.db.run({ userId }, (tx) =>
      tx.userSession.findMany({
        where: { userId, revokedAt: null, expiresAt: { gt: now } },
        orderBy: { lastSeenAt: 'desc' },
        take: 100,
      }),
    );
    return {
      currentSessionId: currentSessionId ?? null,
      // Oturum kimliği olmayan eski jetonla girilmişse kendi oturumu listede görünmez.
      legacyToken: !currentSessionId,
      items: rows.map((r) => ({
        id: r.id,
        current: r.id === currentSessionId,
        device: describeDevice(r.userAgent),
        userAgent: r.userAgent,
        ip: r.ip,
        lastIp: r.lastIp,
        createdAt: r.createdAt,
        lastSeenAt: r.lastSeenAt,
        expiresAt: r.expiresAt,
      })),
    };
  }

  /** Tek oturumu kapatır. Başkasının oturumu "bulunamadı" görünür (RLS de vermez). */
  async revoke(userId: string, sessionId: string, reason: RevokeReason, now = new Date()): Promise<boolean> {
    return this.db.run({ userId }, async (tx) => {
      const res = await tx.userSession.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: now, revokedReason: reason } });
      if (res.count && reason !== 'LOGOUT') await recordSecurityEvent(tx, userId, 'SESSION_REVOKED', { sessionId });
      if (res.count && reason === 'LOGOUT') await recordSecurityEvent(tx, userId, 'LOGOUT', { sessionId });
      return res.count > 0;
    });
  }

  /** Verilen oturum dışındaki bütün açık oturumları kapatır. */
  revokeOthersInTx(tx: Tx, userId: string, keepSessionId: string | undefined, reason: RevokeReason, now = new Date()) {
    return tx.userSession.updateMany({
      where: { userId, revokedAt: null, ...(keepSessionId ? { id: { not: keepSessionId } } : {}) },
      data: { revokedAt: now, revokedReason: reason },
    });
  }

  /** Kişinin verilen oturumlarından hâlâ açık olanlar (yönetici listesi için; kimlikler hesabın kendi kaydından gelir). */
  async openAmong(userId: string, sessionIds: string[], now = this.now()): Promise<Set<string>> {
    if (!sessionIds.length) return new Set();
    return this.db.run({ userId }, async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId }, select: { passwordChangedAt: true } });
      const rows = await tx.userSession.findMany({
        where: { userId, id: { in: sessionIds }, revokedAt: null, expiresAt: { gt: now }, ...(user?.passwordChangedAt ? { createdAt: { gte: user.passwordChangedAt } } : {}) },
        select: { id: true },
      });
      return new Set(rows.map((r) => r.id));
    });
  }

  /**
   * Yöneticinin kapattığı oturum, kişi yalnız bu hesapta üyeyse bütünüyle
   * kapanır. Başka hesapta da üye olan (ya da platform görevi olan) kişinin
   * oturumuna dokunulmaz: orada yalnız bu hesaptaki kullanımı kapanmıştır.
   * Yetkiyi çağıran denetler; `sessionIds` verilmezse hepsi.
   */
  async endForAccount(userId: string, accountId: string, sessionIds?: string[], now = this.now()): Promise<void> {
    await this.db.run({ userId }, async (tx) => {
      const elsewhere = await tx.membership.count({ where: { userId, accountId: { not: accountId } } });
      if (elsewhere || (await tx.platformAdmin.count({ where: { userId } }))) return;
      const res = await tx.userSession.updateMany({
        where: { userId, revokedAt: null, ...(sessionIds ? { id: { in: sessionIds } } : { createdAt: { lte: now } }) },
        data: { revokedAt: now, revokedReason: 'MANAGER' satisfies RevokeReason },
      });
      if (res.count) await recordSecurityEvent(tx, userId, 'SESSION_CLOSED_BY_MANAGER', { count: res.count });
    });
  }
}
