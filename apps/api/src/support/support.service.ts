/**
 * Destek talepleri (54. aşama, G8): hesap tarafı ve e-postayla gelen yanıt.
 *
 *  - Talep açmak SUPPORT_CREATE ister. Kişi kendi açtığı talepleri görür;
 *    hesap sahibi ve hesap genelinde hesap yönetimi izni olan herkesinkini.
 *  - Talebe açılan sayfa, uygulama sürümü, ekran, tarayıcı, hesap ve rol
 *    bilgisi kendiliğinden eklenir.
 *  - Dosya eki: JPG, PNG, GIF, WebP ya da PDF, en çok 10 MB (türü ilk
 *    baytlardan anlaşılır; SVG ve diğerleri kabul edilmez).
 *  - Yanıt platform panelinden gelir (platform-support.service.ts).
 */
import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

import { Access } from '../access/access';
import { operatingSettings } from '../platform/operating-settings';
import { AccountFileStorage, detectSupportFile, SUPPORT_FILE_MAX_BYTES } from '../account/account-files';
import { audit } from '../audit/audit';
import { PrismaService, type Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { MAIL_SENDER, MailSender } from '../mail/mail';
import { hashSecret } from '../members/invitation-token';
import { CreateTicketDto, SUPPORT_CATEGORY_LABELS, SUPPORT_REPLY_TARGET_MIN, TicketListQueryDto } from './support.dto';
import { bareAddress, replyAddress, parseReplyAddress, stripQuoted, supportTeamNoticeMail } from './support-mail';
import { supportMailConfig } from './support-mail-config';
import { tmsg } from '../i18n/msg';
import { labelText } from '../i18n/label-text';

/** Bir hesap saatte en çok bu kadar talep açar. */
export const SUPPORT_TICKETS_PER_HOUR = 10;

export interface UploadedSupportFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

/** Yanıt adresindeki gizli parça: 20 onaltılık karakter (80 bit). */
export function newReplySecret() {
  const secret = randomBytes(10).toString('hex');
  return { secret, hash: hashSecret(secret) };
}

function safeFileName(name: string | undefined, ext: string) {
  const base = (name ?? '').replace(/[\\/\x00-\x1f]/g, '').trim().slice(0, 120);
  return base || `ek.${ext}`;
}

type TicketRow = Prisma.SupportTicketGetPayload<object>;

/** Kapanmış sayılan durumlar: süren listesine girmez. */
export const SUPPORT_DONE = ['CLOSED', 'CANCELLED'];

/**
 * Yanıt süresi göstergesi: ilk yanıt geldiyse süresi; gelmediyse ve talep
 * sürüyorsa bekleme süresi. Hedef talep türüne göredir; hedefi aşan ya da
 * aşmış olan talep `overdue` işaretlenir.
 */
export function supportTiming(
  t: { category: string; status: string; createdAt: Date; firstSupportReplyAt: Date | null },
  now = new Date(),
) {
  const target = SUPPORT_REPLY_TARGET_MIN[t.category as keyof typeof SUPPORT_REPLY_TARGET_MIN] ?? 1440;
  const firstReplyMinutes = t.firstSupportReplyAt ? Math.max(0, Math.round((t.firstSupportReplyAt.getTime() - t.createdAt.getTime()) / 60_000)) : null;
  const waitingMinutes =
    firstReplyMinutes === null && !SUPPORT_DONE.includes(t.status) ? Math.max(0, Math.round((now.getTime() - t.createdAt.getTime()) / 60_000)) : null;
  const measured = firstReplyMinutes ?? waitingMinutes;
  return { targetMinutes: target, firstReplyMinutes, waitingMinutes, overdue: measured !== null && measured > target };
}

export function ticketView(t: TicketRow) {
  return {
    id: t.id,
    number: t.number,
    category: t.category,
    categoryLabel: labelText(SUPPORT_CATEGORY_LABELS[t.category as keyof typeof SUPPORT_CATEGORY_LABELS]) ?? t.category,
    subject: t.subject,
    status: t.status,
    phone: t.phone,
    createdByName: t.createdByName,
    createdByEmail: t.createdByEmail,
    createdByMembershipId: t.createdByMembershipId,
    context: t.context,
    messageCount: t.messageCount,
    lastMessageAt: t.lastMessageAt,
    lastSupportReplyAt: t.lastSupportReplyAt,
    closedAt: t.closedAt,
    closedBySupport: t.closedBySupport,
    firstSupportReplyAt: t.firstSupportReplyAt,
    cancelledAt: t.cancelledAt,
    timing: supportTiming(t),
    createdAt: t.createdAt,
  };
}

/** Talebin yazışması ve ekleri (dosya yolları dışarı verilmez). */
export async function ticketThread(tx: Tx, ticketId: string) {
  const [messages, attachments] = await Promise.all([
    tx.supportMessage.findMany({ where: { ticketId }, orderBy: { createdAt: 'asc' } }),
    tx.supportAttachment.findMany({ where: { ticketId }, omit: { storageKey: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  return messages.map((m) => ({
    id: m.id,
    fromSupport: m.fromSupport,
    authorName: m.authorName,
    channel: m.channel,
    body: m.body,
    createdAt: m.createdAt,
    attachments: attachments.filter((a) => a.messageId === m.id).map((a) => ({ id: a.id, fileName: a.fileName, mime: a.mime, sizeBytes: a.sizeBytes })),
  }));
}

/** Eki doğrular ve diske yazar; satırı çağıran ekler. */
export async function storeSupportFile(files: AccountFileStorage, accountId: string, ticketId: string, file: UploadedSupportFile | undefined) {
  if (!file?.buffer?.length) return null;
  const max = Math.min(SUPPORT_FILE_MAX_BYTES, (operatingSettings()?.supportFileMb ?? 10) * 1024 * 1024);
  if (Math.max(file.size, file.buffer.length) > max) {
    throw new BadRequestException(tmsg('Dosya en fazla {mb} MB olabilir.', { mb: max / 1024 / 1024 }));
  }
  const kind = detectSupportFile(file.buffer);
  if (!kind) throw new BadRequestException('Dosya JPG, PNG, GIF, WebP ya da PDF olmalı.');
  const id = randomUUID();
  const key = AccountFileStorage.supportKey(accountId, ticketId, id, kind.ext);
  await files.save(key, file.buffer);
  return { id, key, mime: kind.mime, size: file.size, name: safeFileName(file.originalname, kind.ext) };
}

@Injectable()
export class SupportService {
  private readonly logger = new Logger('SupportService');

  constructor(
    private readonly db: PrismaService,
    private readonly files: AccountFileStorage,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  private canSeeAll(access: Access) {
    return access.isOwner || access.scopeOf('ACCOUNT_MANAGE') === 'ACCOUNT';
  }

  private assertCanUse(access: Access) {
    if (!access.isOwner && !access.has('SUPPORT_CREATE')) throw new ForbiddenException('Destek talebi açma yetkiniz yok.');
  }

  private async visibleTicket(tx: Tx, access: Access, id: string) {
    const t = await tx.supportTicket.findUnique({ where: { id } });
    if (!t || (!this.canSeeAll(access) && t.createdByMembershipId !== access.membershipId)) throw new NotFoundException('Destek talebi bulunamadı.');
    return t;
  }

  async list(access: Access, q: TicketListQueryDto) {
    this.assertCanUse(access);
    const status = q.status ?? 'all';
    const where: Prisma.SupportTicketWhereInput = {
      ...(this.canSeeAll(access) ? {} : { createdByMembershipId: access.membershipId }),
      ...(status === 'active' ? { status: { notIn: SUPPORT_DONE } } : status === 'all' ? {} : { status: status.toUpperCase() }),
    };
    return this.db.run(access, async (tx) => {
      const rows = await tx.supportTicket.findMany({ where, orderBy: [{ lastMessageAt: 'desc' }], take: 200 });
      // Başlıktaki sayaçlar süzgeçten bağımsızdır: kişinin görebildiği tüm talepler.
      const grouped = await tx.supportTicket.groupBy({
        by: ['status'],
        where: this.canSeeAll(access) ? {} : { createdByMembershipId: access.membershipId },
        _count: { _all: true },
      });
      const by = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
      const counts = { open: by('OPEN'), answered: by('ANSWERED'), closed: by('CLOSED'), cancelled: by('CANCELLED'), total: grouped.reduce((n, g) => n + g._count._all, 0) };
      // Son 90 günde yanıtlanan taleplerde ortalama ilk yanıt süresi.
      const answered = await tx.supportTicket.findMany({
        where: {
          ...(this.canSeeAll(access) ? {} : { createdByMembershipId: access.membershipId }),
          firstSupportReplyAt: { not: null },
          createdAt: { gt: new Date(Date.now() - 90 * 86_400_000) },
        },
        select: { createdAt: true, firstSupportReplyAt: true },
        take: 500,
      });
      const mins = answered.map((r) => (r.firstSupportReplyAt!.getTime() - r.createdAt.getTime()) / 60_000);
      const avgFirstReplyMinutes = mins.length ? Math.round(mins.reduce((a, b) => a + b, 0) / mins.length) : null;
      return { items: rows.map((t) => this.accountView(access, t)), seesAll: this.canSeeAll(access), counts, avgFirstReplyMinutes };
    });
  }

  async detail(access: Access, id: string) {
    this.assertCanUse(access);
    return this.db.run(access, async (tx) => {
      const t = await this.visibleTicket(tx, access, id);
      return { ...this.accountView(access, t), messages: await ticketThread(tx, t.id) };
    });
  }

  /** `link`: talebi başka bir kayda aynı işlemde bağlar; `before` hesap kilidinden önce, `after` talep yazılınca çalışır. */
  async create(
    access: Access,
    dto: CreateTicketDto,
    file: UploadedSupportFile | undefined,
    userAgent: string | undefined,
    link?: { before: (tx: Tx) => Promise<void>; after: (tx: Tx, ticket: { id: string; number: number }) => Promise<void> },
  ) {
    this.assertCanUse(access);
    const team = await supportMailConfig(this.db).then(c => c.teamEmail).catch(() => {
      this.logger.error('Destek postası okunamadı. Ekip bildirimi atlandı.');
      return null;
    });
    const ticketId = randomUUID();
    const stored = await storeSupportFile(this.files, access.accountId, ticketId, file);
    try {
      const out = await this.db.run(access, async (tx) => {
        await link?.before(tx);
        await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`;
        const recent = await tx.supportTicket.count({ where: { createdAt: { gt: new Date(Date.now() - 3600_000) } } });
        if (recent >= SUPPORT_TICKETS_PER_HOUR) {
          throw new HttpException({ statusCode: 429, code: 'TOO_MANY_TICKETS', message: 'Bir saatte en fazla 10 destek talebi açılabilir. Mevcut talebinize yazabilirsiniz.' }, HttpStatus.TOO_MANY_REQUESTS);
        }
        const last = await tx.supportTicket.aggregate({ _max: { number: true } });
        const number = (last._max.number ?? 0) + 1;
        const [user, membership, account] = await Promise.all([
          tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true, email: true } }),
          tx.membership.findUnique({ where: { id: access.membershipId }, select: { role: { select: { name: true } } } }),
          tx.account.findUnique({ where: { id: access.accountId }, select: { name: true } }),
        ]);
        const context = {
          ...(dto.context ?? {}),
          userAgent: userAgent?.slice(0, 300) ?? null,
          accountName: account?.name ?? null,
          role: membership?.role.name ?? null,
        };
        const reply = newReplySecret();
        const now = new Date();
        const t = await tx.supportTicket.create({
          data: {
            id: ticketId,
            accountId: access.accountId,
            number,
            category: dto.category,
            subject: dto.subject,
            phone: dto.phone ?? null,
            createdByUserId: access.userId,
            createdByMembershipId: access.membershipId,
            createdByName: user?.fullName ?? 'Kişi',
            createdByEmail: user?.email ?? null,
            context: context as Prisma.InputJsonValue,
            replySecretHash: reply.hash,
            messageCount: 1,
            lastMessageAt: now,
          },
        });
        const m = await tx.supportMessage.create({
          data: { accountId: access.accountId, ticketId, fromSupport: false, authorUserId: access.userId, authorName: t.createdByName, channel: 'PANEL', body: dto.body },
        });
        if (stored) {
          await tx.supportAttachment.create({
            data: { id: stored.id, accountId: access.accountId, ticketId, messageId: m.id, storageKey: stored.key, fileName: stored.name, mime: stored.mime, sizeBytes: stored.size },
          });
        }
        await audit(tx, access, { action: 'support.ticket_created', entityType: 'SUPPORT_TICKET', entityId: ticketId, meta: { number, category: dto.category, title: dto.subject } });
        await link?.after(tx, { id: ticketId, number });
        if (team) {
          const mail = supportTeamNoticeMail({
            accountName: account?.name ?? '',
            number,
            category: SUPPORT_CATEGORY_LABELS[dto.category as keyof typeof SUPPORT_CATEGORY_LABELS],
            subject: dto.subject,
            body: dto.body,
            createdBy: t.createdByName,
          });
          onCommit(() => this.send(team, mail));
        }
        return { ...this.accountView(access, t), messages: await ticketThread(tx, ticketId) };
      });
      return out;
    } catch (e) {
      if (stored) await this.files.remove(stored.key);
      throw e;
    }
  }

  async addMessage(access: Access, id: string, body: string, file: UploadedSupportFile | undefined) {
    this.assertCanUse(access);
    // Görünürlük önce: başka kişinin talebine dosya bile yazılmaz.
    await this.db.run(access, (tx) => this.visibleTicket(tx, access, id));
    const stored = await storeSupportFile(this.files, access.accountId, id, file);
    try {
      return await this.db.run(access, async (tx) => {
        const t = await this.visibleTicket(tx, access, id);
        const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
        const m = await tx.supportMessage.create({
          data: { accountId: access.accountId, ticketId: id, fromSupport: false, authorUserId: access.userId, authorName: user?.fullName ?? 'Kişi', channel: 'PANEL', body },
        });
        if (stored) {
          await tx.supportAttachment.create({
            data: { id: stored.id, accountId: access.accountId, ticketId: id, messageId: m.id, storageKey: stored.key, fileName: stored.name, mime: stored.mime, sizeBytes: stored.size },
          });
        }
        const reopened = SUPPORT_DONE.includes(t.status);
        const u = await tx.supportTicket.update({
          where: { id },
          data: { status: 'OPEN', messageCount: { increment: 1 }, lastMessageAt: new Date(), ...(reopened ? { closedAt: null, closedBySupport: false, cancelledAt: null } : {}) },
        });
        await audit(tx, access, { action: reopened ? 'support.ticket_reopened' : 'support.message_added', entityType: 'SUPPORT_TICKET', entityId: id, meta: { number: t.number } });
        return { ...this.accountView(access, u), messages: await ticketThread(tx, id) };
      });
    } catch (e) {
      if (stored) await this.files.remove(stored.key);
      throw e;
    }
  }

  async close(access: Access, id: string) {
    this.assertCanUse(access);
    return this.db.run(access, async (tx) => {
      const t = await this.visibleTicket(tx, access, id);
      if (SUPPORT_DONE.includes(t.status)) return this.accountView(access, t);
      const u = await tx.supportTicket.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), closedBySupport: false } });
      await audit(tx, access, { action: 'support.ticket_closed', entityType: 'SUPPORT_TICKET', entityId: id, meta: { number: t.number } });
      return this.accountView(access, u);
    });
  }

  /**
   * İptal yalnız talebi açan kişiye ve destek henüz hiç yanıt vermemişken
   * açıktır. Talep ayrı "İptal edildi" (CANCELLED) durumuna geçer, yazışmaya
   * iptal notu düşer ve işlem kaydı ayrı eylemle tutulur. Kişi sonra yazarsa
   * talep mevcut akışla yeniden açılır.
   */
  private cancellable(access: Access, t: TicketRow) {
    return t.status === 'OPEN' && !t.lastSupportReplyAt && t.createdByMembershipId === access.membershipId;
  }

  private accountView(access: Access, t: TicketRow) {
    return { ...ticketView(t), cancellable: this.cancellable(access, t) };
  }

  async cancel(access: Access, id: string) {
    this.assertCanUse(access);
    return this.db.run(access, async (tx) => {
      const t = await this.visibleTicket(tx, access, id);
      if (t.createdByMembershipId !== access.membershipId) throw new ForbiddenException('Talebi yalnız açan kişi iptal edebilir.');
      if (!this.cancellable(access, t)) {
        throw new BadRequestException('Destek ekibi yanıt verdiği ya da talep kapandığı için iptal edilemez. Talebi kapatabilirsiniz.');
      }
      const user = await tx.user.findUnique({ where: { id: access.userId }, select: { fullName: true } });
      await tx.supportMessage.create({
        data: { accountId: access.accountId, ticketId: id, fromSupport: false, authorUserId: access.userId, authorName: user?.fullName ?? 'Kişi', channel: 'PANEL', body: 'Talep, açan kişi tarafından iptal edildi.' },
      });
      const now = new Date();
      const u = await tx.supportTicket.update({
        where: { id },
        data: { status: 'CANCELLED', cancelledAt: now, closedAt: now, closedBySupport: false, messageCount: { increment: 1 }, lastMessageAt: now },
      });
      await audit(tx, access, { action: 'support.ticket_cancelled', entityType: 'SUPPORT_TICKET', entityId: id, meta: { number: t.number } });
      return { ...this.accountView(access, u), messages: await ticketThread(tx, id) };
    });
  }

  async attachment(access: Access, attachmentId: string) {
    this.assertCanUse(access);
    const a = await this.db.run(access, async (tx) => {
      const row = await tx.supportAttachment.findUnique({ where: { id: attachmentId } });
      if (!row) throw new NotFoundException('Dosya bulunamadı.');
      await this.visibleTicket(tx, access, row.ticketId);
      return row;
    });
    const data = await this.files.read(a.storageKey).catch(() => null);
    if (!data) throw new NotFoundException('Dosya bulunamadı.');
    return { data, mime: a.mime, name: a.fileName };
  }

  // ---- e-postayla gelen yanıt ----

  /**
   * Sağlayıcıdan bağımsız gelen posta ucu. Sürücü kapalıysa (varsayılan) 404.
   * Paylaşılan gizli anahtar (`SUPPORT_INBOUND_SECRET`) başlıkta gelmeli;
   * yanıt adresindeki gizli parça talebin son yanıtındakiyle, gönderen de
   * talebi açan kişinin adresiyle eşleşmeli.
   */
  async inbound(headerSecret: string | undefined, dto: { to: string; from: string; text: string }) {
    const config = await supportMailConfig(this.db);
    if (config.driver === 'none') throw new NotFoundException();
    const expected = config.secret;
    const a = createHash('sha256').update(headerSecret ?? '').digest();
    const b = createHash('sha256').update(expected).digest();
    if (!expected || !timingSafeEqual(a, b)) throw new ForbiddenException('Gelen posta anahtarı geçersiz.');
    const parsed = parseReplyAddress(dto.to);
    const rejected = { accepted: false as const };
    if (!parsed || bareAddress(dto.to) !== replyAddress(parsed.ticketId, parsed.secret, config)?.toLowerCase()) return rejected;
    const accountId = await this.db.run({}, async (tx) => {
      const rows = await tx.$queryRaw<{ id: string | null }[]>`SELECT support_ticket_account(${parsed.ticketId}::uuid) AS id`;
      return rows[0]?.id ?? null;
    });
    if (!accountId) return rejected;
    const body = stripQuoted(dto.text).slice(0, 5000);
    if (!body) return rejected;
    return this.db.run({ accountId }, async (tx) => {
      const t = await tx.supportTicket.findUnique({ where: { id: parsed.ticketId } });
      if (!t) return rejected;
      const a2 = Buffer.from(hashSecret(parsed.secret), 'hex');
      const b2 = Buffer.from(t.replySecretHash, 'hex');
      if (a2.length !== b2.length || !timingSafeEqual(a2, b2)) return rejected;
      if (!t.createdByEmail || bareAddress(dto.from) !== t.createdByEmail.toLowerCase()) return rejected;
      await tx.supportMessage.create({
        data: { accountId, ticketId: t.id, fromSupport: false, authorUserId: t.createdByUserId, authorName: t.createdByName, channel: 'EMAIL', body },
      });
      const reopened = SUPPORT_DONE.includes(t.status);
      await tx.supportTicket.update({
        where: { id: t.id },
        data: { status: 'OPEN', messageCount: { increment: 1 }, lastMessageAt: new Date(), ...(reopened ? { closedAt: null, closedBySupport: false, cancelledAt: null } : {}) },
      });
      await audit(tx, { accountId, userId: t.createdByUserId }, { action: reopened ? 'support.ticket_reopened' : 'support.message_added', entityType: 'SUPPORT_TICKET', entityId: t.id, meta: { number: t.number, channel: 'EMAIL' } });
      return { accepted: true as const, ticketId: t.id };
    });
  }

  private async send(to: string, m: { subject: string; text: string; html: string }) {
    try {
      await this.mail.send({ to, ...m });
    } catch (e) {
      this.logger.error(`Destek e-postası gönderilemedi: ${String(e)}`);
    }
  }
}
