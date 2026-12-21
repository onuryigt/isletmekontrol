/**
 * Fatura itirazının karşı tarafa e-postayla gönderilmesi ve imzalı bağlantıdan
 * cevabı (u-muhasebe B15). Mutabakat mektubunun altyapısını kullanır:
 * `MAIL_SENDER` (testte bellekteki sahte sürücü), `appUrl()` ve aynı oran sınırı.
 *
 * Karşı tarafın cevabı itirazı kendiliğinden sonuçlandırmaz: cevap kayda girer,
 * itirazı sonuçlandırma yetkisi olan kişi kabul ya da ret notunu yine kendisi yazar.
 */
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { appUrl, MAIL_SENDER, MailSender } from '../../mail/mail';
import { actorName, requireAny } from '../finance-common';
import { dayOf, PARTY_WRITERS } from '../ledger-common';
import { EMAIL_RE } from './letter-mail';
import { disputeLinkScope, disputeLinkToken, disputeMail } from './dispute-mail';
import { accountLanguage } from '../../i18n/language';

export interface DisputeLinkAnswer {
  reply: 'ACCEPTED' | 'REJECTED';
  note?: string | null;
  name: string;
}

@Injectable()
export class DisputeMailService {
  constructor(
    private readonly db: PrismaService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  private now() {
    return new Date();
  }

  link(accountId: string, disputeId: string) {
    return `${appUrl()}/itiraz/${disputeLinkToken(accountId, disputeId)}`;
  }

  private async row(tx: Tx, id: string) {
    const d = await tx.ledgerInvoiceDispute.findUnique({ where: { id } });
    if (!d) throw new NotFoundException('İtiraz bulunamadı.');
    const [inv, party, business] = await Promise.all([
      tx.ledgerInvoice.findUnique({ where: { id: d.invoiceId }, select: { documentNo: true, documentDate: true, grandTotal: true, kind: true } }),
      d.partyId ? tx.ledgerParty.findUnique({ where: { id: d.partyId }, select: { name: true, email: true } }) : null,
      tx.business.findUnique({ where: { id: d.businessId }, select: { name: true } }),
    ]);
    if (!inv) throw new NotFoundException('Fatura bulunamadı.');
    return { d, inv, party, businessName: business?.name ?? '' };
  }

  /** İtirazı karşı tarafa gönderir; `to` verilirse cari kartındaki adres yerine o kullanılır. */
  async email(access: Access, id: string, to?: string | null) {
    requireAny(access, PARTY_WRITERS);
    return this.db.run(access, async (tx) => {
      const { d, inv, party, businessName } = await this.row(tx, id);
      if (!PARTY_WRITERS.some((p) => access.coversBranch(p, { id: d.branchId, businessId: d.businessId }))) throw new ForbiddenException('Bu itiraz yetki alanınızda değil.');
      if (d.status !== 'OPEN') throw new ConflictException('Sonuçlanmış itiraz gönderilmez.');
      if (d.raisedBy !== 'US') throw new ConflictException('Karşı tarafın açtığı itiraz ona geri gönderilmez.');
      if (!party) throw new ConflictException('Faturanın cari kartı yok.');
      const target = (to ?? party.email ?? '').trim();
      if (!target) throw new BadRequestException('Carinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.');
      if (!EMAIL_RE.test(target) || target.length > 200) throw new BadRequestException('E-posta adresi geçersiz.');
      const m = disputeMail({ businessName, partyName: party.name, documentNo: inv.documentNo, documentDate: dayOf(inv.documentDate), invoiceTotal: inv.grandTotal, amount: d.amount, reason: d.reason, link: this.link(access.accountId, d.id) }, await accountLanguage(tx, access.accountId));
      await this.mail.send({ to: target, subject: m.subject, text: m.text, html: m.html });
      const updated = await tx.ledgerInvoiceDispute.update({ where: { id }, data: { emailedAt: this.now(), emailedTo: target, emailCount: { increment: 1 } } });
      await audit(tx, access, { action: 'ledger.invoice_dispute_emailed', entityType: 'LEDGER_INVOICE', entityId: d.invoiceId, meta: { disputeId: id, documentNo: inv.documentNo, to: target, count: updated.emailCount, by: await actorName(tx, access) } });
      return { emailedAt: updated.emailedAt, emailedTo: updated.emailedTo, emailCount: updated.emailCount };
    });
  }

  private publicView(v: Awaited<ReturnType<DisputeMailService['row']>>) {
    const { d, inv, party, businessName } = v;
    const answerable = d.status === 'OPEN';
    return {
      businessName,
      partyName: party?.name ?? '',
      documentNo: inv.documentNo,
      documentDate: dayOf(inv.documentDate),
      invoiceTotal: inv.grandTotal,
      amount: d.amount,
      reason: d.reason,
      reply: d.partyReply as 'ACCEPTED' | 'REJECTED' | null,
      replyNote: d.partyReplyNote,
      repliedAt: d.partyRepliedAt,
      answerable,
      closedReason: answerable ? null : 'İtiraz sonuçlandı; değişiklik için firmayla iletişime geçin.',
    };
  }

  async publicDispute(token: string) {
    const { accountId, disputeId } = disputeLinkScope(token);
    return this.db.run({ accountId }, async (tx) => {
      const v = await this.row(tx, disputeId);
      if (!v.d.linkOpenedAt) await tx.ledgerInvoiceDispute.update({ where: { id: disputeId }, data: { linkOpenedAt: this.now() } });
      return this.publicView(v);
    });
  }

  /** Karşı tarafın cevabı. İtiraz açıkken alınır ve değiştirilebilir. */
  async publicAnswer(token: string, dto: DisputeLinkAnswer) {
    const { accountId, disputeId } = disputeLinkScope(token);
    if (dto.reply === 'REJECTED' && !dto.note?.trim()) throw new BadRequestException('Kabul etmiyorsanız açıklamanızı yazın.');
    return this.db.run({ accountId }, async (tx) => {
      const v = await this.row(tx, disputeId);
      if (v.d.status !== 'OPEN') throw new ConflictException('İtiraz sonuçlandı; cevap alınamıyor.');
      const name = `${dto.name.trim().slice(0, 80)}${v.party ? ` (${v.party.name.slice(0, 60)})` : ''}`;
      await tx.ledgerInvoiceDispute.update({
        where: { id: disputeId },
        data: { partyReply: dto.reply, partyReplyNote: dto.note?.trim() ? dto.note.trim().slice(0, 1000) : null, partyReplyName: name, partyRepliedAt: this.now() },
      });
      await audit(tx, { accountId }, { action: 'ledger.invoice_dispute_link_answered', entityType: 'LEDGER_INVOICE', entityId: v.d.invoiceId, meta: { disputeId, documentNo: v.inv.documentNo, reply: dto.reply } });
      return this.publicView(await this.row(tx, disputeId));
    });
  }
}
