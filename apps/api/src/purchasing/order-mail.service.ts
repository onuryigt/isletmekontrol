/**
 * Siparişi tedarikçiye PDF ekiyle e-postalama.
 *
 * Sıra: sipariş kilitlenip "gönderiliyor" kaydı yazılır, posta işlem dışında
 * gider, sonuç yazılır. Sipariş yalnız posta servisi kabul edince "gönderildi"
 * olur. Yinelenen istek ikinci posta göndermez: önceki gönderim başarılıysa
 * sipariş olduğu gibi döner, sürüyor ya da sonucu belirsizse 409 gelir. Bilerek
 * yeniden göndermek için son gönderimin kimliği (`resendOf`) istenir.
 */
import { BadRequestException, ConflictException, Inject, Injectable, Logger } from '@nestjs/common';
import { isEmail } from 'class-validator';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import { accountLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { MAIL_SENDER, MailSender, sendsRealMail } from '../mail/mail';
import { actorName } from '../stock/stock-common';
import { lockRows } from '../stock/stock-locks';
import { OPEN_ORDER, orderNo, OrderStatus } from './purchasing';
import { PurchasingInsightsService } from './purchasing-insights.service';
import { ORDER_INCLUDE, PurchasingService } from './purchasing.service';
import type { SendOrderDto } from './purchasing.dto';
import { classifyMailError, mailStatus, OrderMailError, SEND_TIMEOUT_MS, withTimeout } from './order-mail';

const MAIL_DISABLED = tmsg('E-posta gönderimi bu kurulumda kapalı; sipariş gönderilmedi. Sipariş metnini kopyalayıp kendiniz gönderebilir, sonra "gönderildi" olarak işaretleyebilirsiniz.');
const FAILURE: Record<OrderMailError, { code: string; message: string }> = {
  REJECTED: { code: 'ORDER_MAIL_REJECTED', message: tmsg('E-posta servisi gönderimi kabul etmedi; sipariş gönderilmedi. Alıcı adresini kontrol edip yeniden deneyin.') },
  UNREACHABLE: { code: 'ORDER_MAIL_UNREACHABLE', message: tmsg('E-posta servisine ulaşılamadı; sipariş gönderilmedi. Biraz sonra yeniden deneyin.') },
  NO_ANSWER: { code: 'ORDER_MAIL_UNKNOWN', message: tmsg('E-posta servisi sonucu bildirmedi; posta gitmiş olabilir. Tedarikçiye sorun ya da yeniden göndermeyi onaylayın.') },
  PREPARE: { code: 'ORDER_MAIL_PREPARE', message: tmsg('Sipariş belgesi hazırlanamadı; sipariş gönderilmedi. Yeniden deneyin.') },
};

@Injectable()
export class OrderMailService {
  private readonly logger = new Logger('OrderMail');

  constructor(
    private readonly db: PrismaService,
    private readonly purchasing: PurchasingService,
    private readonly insights: PurchasingInsightsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  /** Ekranın gönder düğmesi: kapalıysa nedeni. */
  availability(lang: Lang) {
    const enabled = sendsRealMail(this.mail);
    return { enabled, code: enabled ? null : 'MAIL_DISABLED', reason: enabled ? null : t(lang, MAIL_DISABLED) };
  }

  async send(access: Access, id: string, dto: SendOrderDto) {
    const claim = await this.db.run(access, (tx) => this.claim(tx, access, id, dto));
    if (claim.alreadySent) return { ...claim.order, alreadySent: true };
    let error: OrderMailError | null = 'PREPARE';
    let cause: unknown = null;
    try {
      const pdf = await this.insights.pdf(access, id, claim.lang);
      const text = await this.insights.message(access, id, claim.lang);
      error = null;
      await withTimeout(
        this.mail.send({
          to: claim.to,
          subject: text.subject,
          text: text.body,
          ...(claim.replyTo ? { replyTo: claim.replyTo } : {}),
          attachments: [{ filename: pdf.filename, contentType: pdf.mime, content: Buffer.from(pdf.body) }],
        }),
        SEND_TIMEOUT_MS,
      );
    } catch (e) {
      cause = e;
      error ??= classifyMailError(e);
    }
    // Adres ve içerik günlüğe yazılmaz.
    if (error) this.logger.warn(`Sipariş e-postası gönderilemedi (${error}): ${(cause as Error)?.name ?? ''}`);
    const order = await this.db.run(access, (tx) => this.finish(tx, access, id, claim.mailId, claim.to, error));
    if (error) throw new ConflictException({ statusCode: 409, ...FAILURE[error], mail: order.mails[0] });
    return { ...order, alreadySent: false };
  }

  private async claim(tx: Tx, access: Access, id: string, dto: SendOrderDto) {
    const { order } = await this.purchasing.loadOrder(tx, access, id, ['STOCK_MANAGE'], true);
    const last = order.mails[0];
    const state = last && mailStatus(last);
    if (state === 'SENDING') throw new ConflictException({ statusCode: 409, code: 'ORDER_MAIL_IN_PROGRESS', message: 'Bu siparişin e-postası şu anda gönderiliyor; sonucu bekleyin.', mailId: last.id });
    if (last && dto.resendOf !== last.id) {
      if (state === 'SENT') return { alreadySent: true as const, order: await this.purchasing.orderView(tx, access, order) };
      if (state === 'UNKNOWN') throw new ConflictException({ statusCode: 409, ...FAILURE.NO_ANSWER, mailId: last.id });
    }
    if (!OPEN_ORDER.includes(order.status as OrderStatus)) throw new ConflictException({ statusCode: 409, code: 'ORDER_NOT_SENDABLE', message: 'Yalnız onaylı ve kapanmamış sipariş tedarikçiye gönderilebilir.' });
    if (!sendsRealMail(this.mail)) throw new ConflictException({ statusCode: 409, code: 'MAIL_DISABLED', message: MAIL_DISABLED });
    const to = (dto.to ?? (await this.insights.supplierEmail(tx, order.businessId, order.supplierId)) ?? '').trim();
    if (!to) throw new BadRequestException({ statusCode: 400, code: 'ORDER_MAIL_NO_ADDRESS', message: 'Tedarikçinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.' });
    if (!isEmail(to)) throw new BadRequestException({ statusCode: 400, code: 'ORDER_MAIL_BAD_ADDRESS', message: 'E-posta adresi geçersiz.' });
    // Yarıda kalmış gönderim kapanır; aynı anda tek "gönderiliyor" kaydı olur.
    await tx.purchaseOrderMail.updateMany({ where: { orderId: id, status: 'SENDING' }, data: { status: 'UNKNOWN', errorCode: 'NO_ANSWER', finishedAt: new Date() } });
    const mail = await tx.purchaseOrderMail.create({ data: { accountId: access.accountId, orderId: id, toEmail: to, requestedByName: await actorName(tx, access) } });
    // Tedarikçi yanıtlarsa siparişi gönderen kişiye gitsin.
    const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { email: true, emailVerifiedAt: true } } } });
    return { alreadySent: false as const, mailId: mail.id, to, replyTo: me?.user.emailVerifiedAt ? me.user.email : null, lang: await accountLanguage(tx, access.accountId) };
  }

  private async finish(tx: Tx, access: Access, id: string, mailId: string, to: string, error: OrderMailError | null) {
    await lockRows(tx, 'purchase_orders', [id]);
    const now = new Date();
    await tx.purchaseOrderMail.update({ where: { id: mailId }, data: { status: !error ? 'SENT' : error === 'NO_ANSWER' ? 'UNKNOWN' : 'FAILED', errorCode: error, finishedAt: now } });
    const order = await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, select: { number: true, status: true, sentAt: true } });
    if (!error && !order.sentAt) {
      // Posta giderken mal gelmeye başladıysa durum geri alınmaz; yalnız gönderim yazılır.
      await tx.purchaseOrder.update({ where: { id }, data: { ...(order.status === 'APPROVED' ? { status: 'SENT' } : {}), sentAt: now, sentByName: await actorName(tx, access) } });
    }
    await audit(tx, access, { action: error ? 'purchase.order_mail_failed' : 'purchase.order_mailed', entityType: 'PURCHASE_ORDER', entityId: id, meta: { no: orderNo(order.number), to, ...(error ? { error } : {}) } });
    return this.purchasing.orderView(tx, access, await tx.purchaseOrder.findUniqueOrThrow({ where: { id }, include: ORDER_INCLUDE }));
  }
}
