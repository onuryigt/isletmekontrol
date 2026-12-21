/**
 * Platform panelindeki destek kutusu (54. aşama): bütün hesapların
 * talepleri, yazışma, yanıt ve durum. Hesaplar arası liste veritabanındaki
 * `platform_support_tickets` fonksiyonuyla (yalnız platform yöneticisi)
 * okunur; tek talep üzerindeki işlemler talebin hesabının bağlamında yapılır.
 * Her okuma ve yazma platform işlem kaydına, yanıt ve durum değişikliği
 * hesabın kendi işlem kaydına "Destek ekibi" olarak düşer.
 */
import { ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { AccountFileStorage } from '../account/account-files';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { appUrl, MAIL_SENDER, MailSender } from '../mail/mail';
import { NotificationsService } from '../notifications/notifications.service';
import type { PlatformActor } from '../platform/decorators';
import { platformAudit } from '../platform/platform-audit';
import { PlatformTicketQueryDto } from './support.dto';
import { replyAddress, supportReplyMail } from './support-mail';
import { supportMailConfig } from './support-mail-config';
import { newReplySecret, storeSupportFile, supportTiming, ticketThread, ticketView, UploadedSupportFile } from './support.service';
import * as i18n from '../i18n/dictionary';
import { recipientLanguage } from '../i18n/language';
import { notifyLocalized } from '../notices/localized-notify';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SUPPORT_NAME = 'Destek ekibi';

function mapDbError(e: unknown): never {
  const msg = String((e as { message?: string })?.message ?? '');
  if (msg.includes('platform_admin_required')) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
  throw e;
}

@Injectable()
export class PlatformSupportService {
  private readonly logger = new Logger('PlatformSupport');

  constructor(
    private readonly db: PrismaService,
    private readonly files: AccountFileStorage,
    private readonly notifications: NotificationsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  async list(actor: PlatformActor, q: PlatformTicketQueryDto) {
    const lim = Math.min(Math.max(q.limit ?? 50, 1), 200);
    const off = Math.max(q.offset ?? 0, 0);
    const status = q.status ?? 'active';
    try {
      return await this.db.run({ userId: actor.userId }, async (tx) => {
        const rows = await tx.$queryRaw<Record<string, unknown>[]>(
          Prisma.sql`SELECT * FROM platform_support_tickets(${q.q ?? null}::text, ${status}::text, ${lim}::int, ${off}::int)`,
        );
        const [counts] = await tx.$queryRaw<{ open: bigint; urgent: bigint }[]>(
          // Yetkili fonksiyon en fazla 200 satır verir, açık acilleri daima öne sıralar.
          // İlk sayfa tamamen acilse aynı sorgu anında ilk normal kaydı ikili aramayla bul.
          // Talep içerikleri uygulamaya taşınmaz, kullanıcı ve hesap sınırları korunur.
          Prisma.sql`
            WITH RECURSIVE first_page AS (
              SELECT coalesce(max(total_count), 0) AS total, count(*) FILTER (WHERE category = 'URGENT') AS urgent
              FROM platform_support_tickets(NULL, 'open', 200, 0)
            ), bounds(total, lo, hi) AS (
              SELECT total, urgent, CASE WHEN urgent = 200 THEN total ELSE urgent END FROM first_page
              UNION ALL
              SELECT b.total,
                     CASE WHEN t.category = 'URGENT' THEN mid.pos + 1 ELSE b.lo END,
                     CASE WHEN t.category = 'URGENT' THEN b.hi ELSE mid.pos END
              FROM bounds b
              CROSS JOIN LATERAL (SELECT (b.lo + b.hi) / 2 AS pos) mid
              CROSS JOIN LATERAL platform_support_tickets(NULL, 'open', 1, mid.pos::int) t
              WHERE b.lo < b.hi
            )
            SELECT total AS open, lo AS urgent FROM bounds WHERE lo = hi`,
        );
        await platformAudit(tx, actor.userId, { action: 'support.listed', meta: { status, q: q.q ?? null, offset: off } });
        const total = rows.length ? Number(rows[0].total_count) : 0;
        return {
          items: rows.map(({ total_count: _t, ...r }) => ({
            ...r,
            timing: supportTiming({
              category: String(r.category),
              status: String(r.status),
              createdAt: r.created_at as Date,
              firstSupportReplyAt: (r.first_support_reply_at as Date | null) ?? null,
            }),
          })),
          total,
          limit: lim,
          offset: off,
          openCount: Number(counts?.open ?? 0),
          urgentOpenCount: Number(counts?.urgent ?? 0),
        };
      });
    } catch (e) {
      mapDbError(e);
    }
  }

  private async accountOf(actor: PlatformActor, ticketId: string): Promise<string> {
    if (!UUID.test(ticketId)) throw new NotFoundException('Destek talebi bulunamadı.');
    try {
      const id = await this.db.run({ userId: actor.userId }, async (tx) => {
        const rows = await tx.$queryRaw<{ id: string | null }[]>`SELECT platform_support_ticket_account(${ticketId}::uuid) AS id`;
        return rows[0]?.id ?? null;
      });
      if (!id) throw new NotFoundException('Destek talebi bulunamadı.');
      return id;
    } catch (e) {
      mapDbError(e);
    }
  }

  private async onTicket<T>(actor: PlatformActor, ticketId: string, fn: (tx: Tx, accountId: string) => Promise<T>) {
    const accountId = await this.accountOf(actor, ticketId);
    return this.db.run({ accountId, userId: actor.userId }, (tx) => fn(tx, accountId));
  }

  async detail(actor: PlatformActor, ticketId: string) {
    return this.onTicket(actor, ticketId, async (tx, accountId) => {
      const t = await tx.supportTicket.findUnique({ where: { id: ticketId } });
      if (!t) throw new NotFoundException('Destek talebi bulunamadı.');
      const account = await tx.account.findUnique({ where: { id: accountId }, select: { id: true, name: true, status: true } });
      await platformAudit(tx, actor.userId, { action: 'support.viewed', accountId, targetType: 'support_ticket', targetId: ticketId });
      return { ...ticketView(t), account, messages: await ticketThread(tx, ticketId) };
    });
  }

  async reply(actor: PlatformActor, ticketId: string, body: string, file: UploadedSupportFile | undefined) {
    const accountId = await this.accountOf(actor, ticketId);
    const config = await supportMailConfig(this.db).catch(() => {
      this.logger.error('Destek postası okunamadı. Yanıtlar panel üzerinden alınacak.');
      return null;
    });
    const stored = await storeSupportFile(this.files, accountId, ticketId, file);
    try {
      return await this.db.run({ accountId, userId: actor.userId }, async (tx) => {
        const t = await tx.supportTicket.findUnique({ where: { id: ticketId } });
        if (!t) throw new NotFoundException('Destek talebi bulunamadı.');
        const m = await tx.supportMessage.create({
          data: { accountId, ticketId, fromSupport: true, authorUserId: null, authorName: SUPPORT_NAME, channel: 'PLATFORM', body },
        });
        if (stored) {
          await tx.supportAttachment.create({
            data: { id: stored.id, accountId, ticketId, messageId: m.id, storageKey: stored.key, fileName: stored.name, mime: stored.mime, sizeBytes: stored.size },
          });
        }
        // Her yanıtta e-postayla yanıt adresinin gizli parçası yenilenir: en son e-postanın adresi geçerlidir.
        const secret = newReplySecret();
        const now = new Date();
        const u = await tx.supportTicket.update({
          where: { id: ticketId },
          data: { status: 'ANSWERED', messageCount: { increment: 1 }, lastMessageAt: now, lastSupportReplyAt: now, ...(t.firstSupportReplyAt ? {} : { firstSupportReplyAt: now }), replySecretHash: secret.hash, closedAt: null, closedBySupport: false, cancelledAt: null },
        });
        await platformAudit(tx, actor.userId, { action: 'support.replied', accountId, targetType: 'support_ticket', targetId: ticketId, meta: { number: t.number } });
        await audit(tx, { accountId, userId: null }, { action: 'support.replied', entityType: 'SUPPORT_TICKET', entityId: ticketId, meta: { number: t.number, platform: true } });
        const link = `/panel/destek/${ticketId}`;
        if (t.createdByMembershipId) {
          await notifyLocalized(this.notifications, tx, accountId, {
            kind: 'SUPPORT_REPLY',
            title: (l) => i18n.t(l, 'Destek talebiniz yanıtlandı (#{no})', { no: t.number }),
            body: body.slice(0, 200),
            link,
            entityType: 'SUPPORT_TICKET',
            entityId: ticketId,
            recipients: [t.createdByMembershipId],
          });
        }
        if (t.createdByEmail) {
          const replyTo = config?.secret ? replyAddress(ticketId, secret.secret, config) : null;
          const lang = await recipientLanguage(tx, { accountId, membershipId: t.createdByMembershipId });
          const mail = supportReplyMail({ name: t.createdByName, number: t.number, subject: t.subject, reply: body, link: `${appUrl()}${link}`, canReplyByEmail: !!replyTo }, lang);
          const to = t.createdByEmail;
          onCommit(() => this.send({ to, ...mail, ...(replyTo ? { replyTo } : {}) }));
        }
        return { ...ticketView(u), messages: await ticketThread(tx, ticketId) };
      });
    } catch (e) {
      if (stored) await this.files.remove(stored.key);
      throw e;
    }
  }

  async setStatus(actor: PlatformActor, ticketId: string, status: 'OPEN' | 'CLOSED') {
    return this.onTicket(actor, ticketId, async (tx, accountId) => {
      const t = await tx.supportTicket.findUnique({ where: { id: ticketId } });
      if (!t) throw new NotFoundException('Destek talebi bulunamadı.');
      if (t.status === status) return ticketView(t);
      const u = await tx.supportTicket.update({
        where: { id: ticketId },
        data: status === 'CLOSED' ? { status, closedAt: new Date(), closedBySupport: true } : { status, closedAt: null, closedBySupport: false, cancelledAt: null },
      });
      await platformAudit(tx, actor.userId, { action: 'support.status_changed', accountId, targetType: 'support_ticket', targetId: ticketId, meta: { from: t.status, to: status } });
      await audit(tx, { accountId, userId: null }, {
        action: status === 'CLOSED' ? 'support.ticket_closed' : 'support.ticket_reopened',
        entityType: 'SUPPORT_TICKET',
        entityId: ticketId,
        meta: { number: t.number, platform: true },
      });
      return ticketView(u);
    });
  }

  async attachment(actor: PlatformActor, ticketId: string, attachmentId: string) {
    if (!UUID.test(attachmentId)) throw new NotFoundException('Dosya bulunamadı.');
    const row = await this.onTicket(actor, ticketId, async (tx, accountId) => {
      const a = await tx.supportAttachment.findUnique({ where: { id: attachmentId } });
      if (!a || a.ticketId !== ticketId) throw new NotFoundException('Dosya bulunamadı.');
      await platformAudit(tx, actor.userId, { action: 'support.attachment_viewed', accountId, targetType: 'support_attachment', targetId: attachmentId });
      return a;
    });
    const data = await this.files.read(row.storageKey).catch(() => null);
    if (!data) throw new NotFoundException('Dosya bulunamadı.');
    return { data, mime: row.mime, name: row.fileName };
  }

  private async send(m: { to: string; subject: string; text: string; html: string; replyTo?: string }) {
    try {
      await this.mail.send(m);
    } catch (e) {
      this.logger.error(`Destek yanıtı e-postası gönderilemedi: ${String(e)}`);
    }
  }
}
