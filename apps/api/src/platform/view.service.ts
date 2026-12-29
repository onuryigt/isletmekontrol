import { currentPortal, portalAdmin } from './portal';
/**
 * Salt okunur hesap görüntüleme ("müşterinin gözünden bak").
 *
 * Destek ekibi sahipten aldığı tek kullanımlık kod ve gerekçeyle en çok 60 dakikalık bir görüntüleme
 * oturumu açar. Oturum, izin veren hesap sahibi adına salt okunur çalışır:
 *  - yalnızca GET istekleri geçer, dışa aktarma (CSV, KVKK dosyası) kapalı;
 *  - bu istekteki bütün veritabanı işlemleri `READ ONLY` açılır;
 *  - her istek platform işlem kaydına yazılır (yol ve yöntem);
 *  - başlaması ve bitmesi hesabın kendi işlem kaydında "Destek ekibi" olarak görünür;
 *  - süresi dolunca ya da bitirilince jeton geçersizdir; yöneticilik
 *    kaldırılınca da hemen geçersiz olur.
 */
import { BadRequestException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { createHash, randomInt, randomUUID } from 'node:crypto';

import type { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { loggedPath } from '../observability/adres-maskesi';
import { PlatformActor, PlatformViewContext } from './decorators';
import { platformAudit } from './platform-audit';
import { PlatformTokens, ViewClaims } from './platform-tokens';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const digest = (code: string) => createHash('sha256').update(code).digest('hex');
const invalidCode = () => new ForbiddenException('Destek kodu geçersiz, süresi dolmuş veya hesabınızla eşleşmiyor.');

// İptalle eşzamanlı kullanılan bir kod açık bir oturum bırakamaz.
async function lockAccess(tx: Tx, accountId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('support:' || ${accountId}::uuid::text, 0))`;
}

@Injectable()
export class PlatformViewService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly tokens: PlatformTokens,
  ) {}

  async issue(access: Access, minutes: number, businessId?: string) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join('');
    const id = randomUUID();
    const { accountId, userId } = access;
    return this.db.run({ accountId, userId }, async (tx) => {
      await lockAccess(tx, accountId);
      const business = businessId ? await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { id: true, name: true } }) : null;
      if (businessId && !business) throw new NotFoundException('İşletme bulunamadı.');
      const expiresAt = new Date(this.now().getTime() + 10 * 60_000);
      await tx.$executeRaw`
        INSERT INTO support_access_codes (id, account_id, issuer_id, digest, minutes, expires_at, business_id)
        VALUES (${id}::uuid, ${accountId}::uuid, ${userId}::uuid, ${digest(code)}, ${minutes}, ${expiresAt}, ${business?.id ?? null}::uuid)
        ON CONFLICT (account_id) DO UPDATE SET id = excluded.id, issuer_id = excluded.issuer_id,
          digest = excluded.digest, minutes = excluded.minutes, expires_at = excluded.expires_at, business_id = excluded.business_id`;
      await audit(tx, { accountId, userId }, {
        action: 'support.code_created', entityType: 'account', entityId: accountId,
        meta: { permissionId: id, minutes, expiresAt: expiresAt.toISOString(), ...(business && { businessId: business.id, businessName: business.name }) },
      });
      return { id, code, expiresAt, minutes, ...(business && { businessId: business.id, businessName: business.name }) };
    });
  }

  async status({ accountId, userId }: Access) {
    return this.db.run({ accountId, userId }, async (tx) => {
      await lockAccess(tx, accountId);
      const [pending] = await tx.$queryRaw<{ id: string; expiresAt: Date; minutes: number; businessId: string | null }[]>`
        SELECT id, expires_at AS "expiresAt", minutes, business_id AS "businessId" FROM support_access_codes
        WHERE account_id = ${accountId}::uuid AND expires_at > now()`;
      const sessions = await tx.$queryRaw<{
        id: string; startedAt: Date; expiresAt: Date; reason: string; staffName: string;
      }[]>`SELECT * FROM support_access_sessions(false)`;
      const scopes = new Map(
        (await tx.$queryRaw<{ id: string; businessId: string }[]>`SELECT * FROM support_access_session_scopes()`).map((s) => [s.id, s.businessId]),
      );
      const businesses = await tx.business.findMany({ select: { id: true, name: true, archivedAt: true }, orderBy: { name: 'asc' } });
      /** Sınırlı izinde işletmenin kimliği ve adı; sınırsızda alan hiç yoktur. */
      const limit = (id?: string | null) => (id ? { businessId: id, businessName: businesses.find((b) => b.id === id)?.name ?? '' } : {});
      const choices = businesses.filter((b) => !b.archivedAt).map(({ id, name }) => ({ id, name }));
      return {
        pending: pending ? { id: pending.id, expiresAt: pending.expiresAt, minutes: pending.minutes, ...limit(pending.businessId) } : null,
        sessions: sessions.map((s) => ({ ...s, ...limit(scopes.get(s.id)) })),
        // Seçim yalnız birden çok işletmede anlamlıdır; alanın varlığı arayüze sınırlamanın desteklendiğini de söyler.
        ...(choices.length > 1 && { businesses: choices }),
      };
    });
  }

  async revoke({ accountId, userId }: Access) {
    return this.db.run({ accountId, userId }, async (tx) => {
      await lockAccess(tx, accountId);
      const codes = await tx.$executeRaw`DELETE FROM support_access_codes WHERE account_id = ${accountId}::uuid`;
      const sessions = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM support_access_sessions(true)`;
      if (codes || sessions.length) {
        await audit(tx, { accountId, userId }, {
          action: 'support.access_revoked', entityType: 'account', entityId: accountId,
          meta: { codes, sessions: sessions.map(s => s.id) },
        });
      }
      return { ok: true };
    });
  }

  async start(actor: PlatformActor, code: string, reason: string, expectedAccountId?: string) {
    if (reason.toUpperCase().replace(/[\s-]/g, '').includes(code)) {
      throw new BadRequestException('Bağlantı nedenine destek kodu yazmayın.');
    }
    const hash = digest(code);
    const [{ accountId }] = await this.db.run({ userId: actor.userId }, tx =>
      tx.$queryRaw<{ accountId: string | null }[]>`SELECT support_access_resolve(${hash}) AS "accountId"`,
    );
    if (!accountId || (expectedAccountId && expectedAccountId.toLowerCase() !== accountId)) {
      await this.db.run({ userId: actor.userId }, tx => platformAudit(tx, actor.userId, { action: 'view.denied' }));
      throw invalidCode();
    }
    const session = await this.db.run({ accountId, userId: actor.userId }, async (tx) => {
      await lockAccess(tx, accountId);
      const [allowed] = await tx.$queryRaw<{ ok: boolean }[]>`
        SELECT true AS ok FROM platform_admins WHERE user_id = ${actor.userId}::uuid
          AND disabled_at IS NULL AND role IN ('ADMIN','SUPPORT') AND totp_enabled_at IS NOT NULL
          AND session_version = ${actor.sessionVersion ?? -1}::int FOR SHARE`;
      if (!allowed) throw new ForbiddenException('Görüntüleme yetkisi yok.');
      const [grant] = await tx.$queryRaw<{ id: string; issuer_id: string; minutes: number; business_id: string | null }[]>`
        SELECT * FROM support_access_consume_scoped(${hash})`;
      if (!grant) {
        await platformAudit(tx, actor.userId, { action: 'view.denied' });
        return null;
      }
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { name: true, status: true } });
      const owner = await tx.membership.findFirst({
        where: { userId: grant.issuer_id, status: 'ACTIVE', role: { isOwner: true } },
        select: { userId: true },
      });
      const businessId = grant.business_id;
      const business = businessId
        ? await tx.business.findFirst({ where: { id: businessId, archivedAt: null }, select: { id: true, name: true } })
        : null;
      if (!account || account.status === 'SUSPENDED' || !owner || (businessId && !business)) {
        await platformAudit(tx, actor.userId, { action: 'view.denied' });
        return null;
      }
      const now = this.now();
      const expiresAt = new Date(now.getTime() + grant.minutes * 60_000);
      const row = await tx.platformViewSession.create({
        data: { adminUserId: actor.userId, accountId, viewedUserId: owner.userId, businessId, reason, startedAt: now, expiresAt },
      });
      await platformAudit(tx, actor.userId, {
        action: 'view.started', accountId, targetType: 'view_session', targetId: row.id, reason,
        meta: { permissionId: grant.id, minutes: grant.minutes, expiresAt: expiresAt.toISOString(), ...(businessId && { businessId }) },
      });
      await audit(tx, { accountId, userId: null }, {
        action: 'platform.view_started', entityType: 'account', entityId: accountId,
        meta: { platform: true, permissionId: grant.id, sessionId: row.id, minutes: grant.minutes, ...(business && { businessId, businessName: business.name }) },
      });
      return { row, accountName: account.name, business };
    });
    if (!session) throw invalidCode();
    const { id, viewedUserId, startedAt, expiresAt } = session.row;
    const business = session.business;
    const viewToken = await this.tokens.signView({ sub: viewedUserId, vid: id, acc: accountId, consent: true, ...(business && { biz: business.id }) }, expiresAt, startedAt);
    return { viewToken, viewSessionId: id, accountId, accountName: session.accountName, ...(business && { businessName: business.name }), expiresAt };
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
      tx.$queryRaw<{ admin_user_id: string; account_id: string; viewed_user_id: string; expires_at: Date; ended_at: Date | null; admin_ok: boolean; business_id: string | null }[]>(
        Prisma.sql`SELECT * FROM platform_view_session_check_scoped(${claims.vid}::uuid)`,
      ),
    );
    const s = row[0];
    if (
      !s ||
      !s.admin_ok ||
      s.ended_at ||
      s.expires_at.getTime() <= now.getTime() ||
      s.account_id !== claims.acc ||
      s.business_id !== (claims.biz ?? null) ||
      s.viewed_user_id !== claims.sub
    ) {
      throw new UnauthorizedException({ statusCode: 401, code: 'PLATFORM_VIEW_ENDED', message: 'Görüntüleme süresi doldu ya da bitirildi.' });
    }
    if (currentPortal() && !await this.db.run({ userId: s.admin_user_id }, tx => portalAdmin(tx, s.admin_user_id))) {
      throw new UnauthorizedException('Görüntüleme erişimi sona erdi.');
    }
    await this.db.run({ userId: s.admin_user_id }, (tx) =>
      platformAudit(tx, s.admin_user_id, {
        action: 'view.request',
        accountId: s.account_id,
        targetType: 'view_session',
        targetId: claims.vid,
        meta: { method: req.method, path: loggedPath(req.path).slice(0, 200) },
      }),
    );
    return { sessionId: claims.vid, adminUserId: s.admin_user_id, accountId: s.account_id, businessId: s.business_id, expiresAt: s.expires_at };
  }
}
