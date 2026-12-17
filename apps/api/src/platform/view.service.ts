/**
 * Salt okunur hesap görüntüleme ("müşterinin gözünden bak").
 *
 * Destek ekibi bir neden yazarak en çok 60 dakikalık bir görüntüleme
 * oturumu açar. Oturum, hesabın ilk sahibi adına salt okunur çalışır:
 *  - yalnızca GET istekleri geçer, dışa aktarma (CSV, KVKK dosyası) kapalı;
 *  - bu istekteki bütün veritabanı işlemleri `READ ONLY` açılır;
 *  - her istek platform işlem kaydına yazılır (yol ve yöntem);
 *  - başlaması ve bitmesi hesabın kendi işlem kaydında "Destek ekibi" olarak görünür;
 *  - süresi dolunca ya da bitirilince jeton geçersizdir; yöneticilik
 *    kaldırılınca da hemen geçersiz olur.
 */
import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { PlatformActor, PlatformViewContext } from './decorators';
import { platformAudit } from './platform-audit';
import { PlatformTokens, VIEW_DEFAULT_MINUTES, VIEW_MAX_MINUTES, ViewClaims } from './platform-tokens';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class PlatformViewService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tokens: PlatformTokens,
  ) {}

  async start(actor: PlatformActor, accountId: string, reason: string, minutes = VIEW_DEFAULT_MINUTES) {
    if (!UUID.test(accountId)) throw new NotFoundException('Hesap bulunamadı.');
    const mins = Math.min(Math.max(Math.floor(minutes), 5), VIEW_MAX_MINUTES);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + mins * 60_000);
    const session = await this.db.run({ accountId, userId: actor.userId }, async (tx) => {
      // Yetki iptali ile eşzamanlı bir istek, iptalden sonra açık bir görüntüleme bırakamaz.
      const [allowed] = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
        SELECT true AS ok FROM platform_admins WHERE user_id = ${actor.userId}::uuid
          AND disabled_at IS NULL AND role IN ('ADMIN','SUPPORT')
          AND session_version = ${actor.sessionVersion ?? -1}::int FOR SHARE
      `);
      if (!allowed) throw new ForbiddenException('Görüntüleme yetkisi yok.');
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true, name: true } });
      if (!account) throw new NotFoundException('Hesap bulunamadı.');
      const owner = await tx.membership.findFirst({
        where: { status: 'ACTIVE', role: { isOwner: true } },
        orderBy: { createdAt: 'asc' },
        select: { userId: true },
      });
      if (!owner) throw new ConflictException('Hesabın etkin bir sahibi yok; görüntülenemez.');
      const row = await tx.platformViewSession.create({
        data: { adminUserId: actor.userId, accountId, viewedUserId: owner.userId, reason, startedAt: now, expiresAt },
      });
      await platformAudit(tx, actor.userId, {
        action: 'view.started',
        accountId,
        targetType: 'view_session',
        targetId: row.id,
        reason,
        meta: { minutes: mins, expiresAt: expiresAt.toISOString() },
      });
      await audit(tx, { accountId, userId: null }, {
        action: 'platform.view_started',
        entityType: 'account',
        entityId: accountId,
        meta: { platform: true, minutes: mins },
      });
      return { row, accountName: account.name };
    });
    const token = await this.tokens.signView({ sub: session.row.viewedUserId, vid: session.row.id, acc: accountId }, expiresAt, now);
    return {
      viewToken: token,
      viewSessionId: session.row.id,
      accountId,
      accountName: session.accountName,
      expiresAt,
    };
  }

  /** Görüntülemeyi bitirir. Yönetici panelinden ya da görüntüleme jetonuyla çağrılır. */
  async end(adminUserId: string, sessionId: string) {
    if (!UUID.test(sessionId)) throw new NotFoundException('Görüntüleme bulunamadı.');
    const now = this.now();
    const row = await this.db.run({ userId: adminUserId }, (tx) => tx.platformViewSession.findUnique({ where: { id: sessionId } }));
    if (!row || row.adminUserId !== adminUserId) throw new NotFoundException('Görüntüleme bulunamadı.');
    if (row.endedAt) return { endedAt: row.endedAt };
    await this.db.run({ accountId: row.accountId, userId: adminUserId }, async (tx) => {
      const r = await tx.platformViewSession.updateMany({ where: { id: sessionId, endedAt: null }, data: { endedAt: now } });
      if (!r.count) return;
      await platformAudit(tx, adminUserId, { action: 'view.ended', accountId: row.accountId, targetType: 'view_session', targetId: sessionId });
      await audit(tx, { accountId: row.accountId, userId: null }, {
        action: 'platform.view_ended',
        entityType: 'account',
        entityId: row.accountId,
        meta: { platform: true },
      });
    });
    return { endedAt: now };
  }

  /**
   * Kimlik kapısı için: görüntüleme jetonunu doğrular ve isteği kaydeder.
   * Oturum bitmiş, süresi dolmuş ya da yöneticilik kaldırılmışsa 401.
   */
  async validate(claims: ViewClaims, accountHeader: unknown, req: { method: string; path: string }): Promise<PlatformViewContext> {
    if (accountHeader !== claims.acc) throw new ForbiddenException('Görüntüleme yalnızca açıldığı hesapta geçerlidir.');
    const now = this.now();
    const row = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ admin_user_id: string; account_id: string; viewed_user_id: string; expires_at: Date; ended_at: Date | null; admin_ok: boolean }[]>(
        Prisma.sql`SELECT * FROM platform_view_session_check(${claims.vid}::uuid)`,
      ),
    );
    const s = row[0];
    if (
      !s ||
      !s.admin_ok ||
      s.ended_at ||
      s.expires_at.getTime() <= now.getTime() ||
      s.account_id !== claims.acc ||
      s.viewed_user_id !== claims.sub
    ) {
      throw new UnauthorizedException({ statusCode: 401, code: 'PLATFORM_VIEW_ENDED', message: 'Görüntüleme süresi doldu ya da bitirildi.' });
    }
    await this.db.run({ userId: s.admin_user_id }, (tx) =>
      platformAudit(tx, s.admin_user_id, {
        action: 'view.request',
        accountId: s.account_id,
        targetType: 'view_session',
        targetId: claims.vid,
        meta: { method: req.method, path: req.path.slice(0, 200) },
      }),
    );
    return { sessionId: claims.vid, adminUserId: s.admin_user_id, accountId: s.account_id, expiresAt: s.expires_at };
  }
}
