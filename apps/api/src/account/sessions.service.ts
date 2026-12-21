/**
 * Kullanıcı oturumları (54. aşama): her girişte bir oturum satırı açılır ve
 * oturum jetonu bu satırın kimliğini (`sid`) taşır. Satır kapatılınca
 * (çıkış, "diğerlerini kapat", parola değişikliği) jeton süresi dolmadan
 * geçersiz olur. Oturum satırları kişiye aittir (RLS: app.user_id).
 *
 * Oturum kimliği olmayan eski jetonlar süreleri dolana kadar geçerlidir
 * (geriye uyum); parola değişikliği onları da `passwordChangedAt` ile kapatır.
 */
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';

import { PrismaService, type Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { describeDevice } from './device';

/** Son görülme en fazla bu sıklıkla yazılır (her istekte yazmamak için). */
export const TOUCH_INTERVAL_MS = 5 * 60_000;

export type RevokeReason = 'LOGOUT' | 'USER' | 'OTHERS' | 'PASSWORD' | 'EMAIL' | 'RESET';

export function tokenTtlSeconds(): number {
  return Number(process.env.JWT_TTL_SECONDS ?? 3600);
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

/**
 * Jetondaki oturum hâlâ açık mı? Açıksa son görülmeyi (seyrek) günceller.
 * Jeton doğrulamasının kendi işleminde çağrılır (TokenVerifier).
 */
export async function sessionActive(tx: Tx, userId: string, sessionId: string, now = new Date()): Promise<boolean> {
  const s = await tx.userSession.findUnique({ where: { id: sessionId } });
  if (!s || s.userId !== userId || s.revokedAt || s.expiresAt.getTime() <= now.getTime()) return false;
  if (now.getTime() - s.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
    const ip = currentRequestMeta().ip ?? null;
    await tx.userSession.update({ where: { id: s.id }, data: { lastSeenAt: now, ...(ip ? { lastIp: ip } : {}) } });
  }
  return true;
}

@Injectable()
export class SessionsService {
  constructor(
    private readonly db: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  /** Yeni oturum açar ve jetonunu döner (giriş, kayıt, davetle katılım, parola değişikliği). */
  async issue(userId: string, opts: { event?: boolean } = {}): Promise<{ token: string; sessionId: string }> {
    const req = currentRequestMeta();
    const now = new Date();
    const session = await this.db.run({ userId }, async (tx) => {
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
    const token = await this.jwt.signAsync({ sub: userId, sid: session.id, portal: req.portal });
    return { token, sessionId: session.id };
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
}
