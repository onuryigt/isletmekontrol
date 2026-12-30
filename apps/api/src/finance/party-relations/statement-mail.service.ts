/**
 * Mutabakat mektubunu e-postayla gönderme (k-fatura) ve karşı tarafın imzalı
 * bağlantıdan cevap vermesi.
 *
 * Gönderim mevcut posta altyapısından (`MAIL_SENDER`) gider; testte bellekteki
 * sahte sürücü kullanılır. Gönderilen mektup "gönderildi" olarak da işaretlenir.
 * Tura toplu gönderimde gönderilemeyen her cari için neden yazılır.
 */
import { Prisma } from '@prisma/client';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { PrismaService, Tx } from '../../db/prisma.service';
import { appUrl, MAIL_SENDER, MAX_ATTACHMENT_BYTES, MailSender } from '../../mail/mail';
import { actorName, requireAny } from '../finance-common';
import { dayOf, LedgerFile, PARTY_WRITERS } from '../ledger-common';
import { letterReference, LETTER_RESPONSE_LABEL, LetterResponse } from './party-relations.calc';
import { letterPdf, letterPdfFilename } from './letter-pdf';
import { EMAIL_RE, letterLinkScope, letterLinkToken, letterMail } from './letter-mail';
import { PartyRelationsService } from './party-relations.service';
import { accountLanguage } from '../../i18n/language';
import { labelText } from '../../i18n/label-text';

const TZ = 'Europe/Istanbul';

export interface LinkAnswer {
  response: 'AGREED' | 'DISAGREED';
  reportedBalance?: number | null;
  note?: string | null;
  name: string;
}

type LetterWithRound = Prisma.LedgerStatementLetterGetPayload<{ include: { round: true } }>;

@Injectable()
export class StatementMailService {
  constructor(
    private readonly db: PrismaService,
    private readonly relations: PartyRelationsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  private now() {
    return new Date();
  }

  /** Cevap bağlantısı (oturumsuz sayfa). */
  link(accountId: string, letterId: string) {
    return `${appUrl()}/mutabakat/${letterLinkToken(accountId, letterId)}`;
  }

  private skipReason(l: { partyEmail: string | null; response: string; emailCount: number }, roundOpen: boolean, resend: boolean): string | null {
    if (!roundOpen) return 'Tur kapalı';
    if (l.response !== 'PENDING') return `Cevap var (${LETTER_RESPONSE_LABEL[l.response as LetterResponse] ?? l.response})`;
    if (!l.partyEmail) return 'Cari kartında e-posta yok';
    if (!EMAIL_RE.test(l.partyEmail)) return 'Cari kartındaki e-posta geçersiz';
    if (l.emailCount > 0 && !resend) return 'Daha önce gönderildi';
    return null;
  }

  private async deliver(tx: Tx, access: Access, letter: LetterWithRound, businessName: string, to: string) {
    const cutoff = dayOf(letter.round.cutoffDate);
    const reference = letterReference(cutoff, letter.id);
    const attach = letter.round.emailAttachPdf;
    const m = letterMail({ businessName, partyName: letter.partyName, cutoff, net: letter.balance, reference, link: this.link(access.accountId, letter.id) }, attach, await accountLanguage(tx, access.accountId));
    const file = attach ? await this.pdfFile(letter, businessName) : null;
    const pdf = file ? { filename: file.filename, body: Buffer.isBuffer(file.body) ? file.body : Buffer.from(file.body) } : null;
    await this.mail.send({
      to,
      subject: m.subject,
      text: m.text,
      html: m.html,
      ...(pdf && pdf.body.length <= MAX_ATTACHMENT_BYTES ? { attachments: [{ filename: pdf.filename, contentType: 'application/pdf', content: pdf.body }] } : {}),
    });
    const actor = await actorName(tx, access);
    const now = this.now();
    await tx.ledgerStatementLetter.update({
      where: { id: letter.id },
      data: { emailedAt: now, emailedTo: to, emailCount: { increment: 1 }, sentAt: letter.sentAt ?? now, sentByName: letter.sentByName ?? actor },
    });
    await audit(tx, access, { action: 'ledger.statement_letter_emailed', entityType: 'LEDGER_STATEMENT_LETTER', entityId: letter.id, meta: { partyName: letter.partyName, to, count: letter.emailCount + 1, pdfAttached: !!pdf } });
  }

  /** Tek mektubu gönderir; `to` verilirse cari kartındaki adres yerine o kullanılır. */
  async emailLetter(access: Access, id: string, to?: string | null) {
    requireAny(access, PARTY_WRITERS);
    await this.db.run(access, async (tx) => {
      const { letter, businessName } = await this.relations.letterRow(tx, access, id, PARTY_WRITERS);
      if (letter.round.status !== 'OPEN') throw new ConflictException('Tur kapalı; mektup gönderilemez.');
      if (letter.response !== 'PENDING') throw new ConflictException('Bu mektubun cevabı alınmış; yeniden göndermek için önce cevabı "Bekliyor"a alın.');
      const target = (to ?? letter.partyEmail ?? '').trim();
      if (!target) throw new BadRequestException('Carinin e-posta adresi yok; adres yazın ya da cari kartına ekleyin.');
      if (!EMAIL_RE.test(target) || target.length > 200) throw new BadRequestException('E-posta adresi geçersiz.');
      await this.deliver(tx, access, letter as LetterWithRound, businessName, target);
    });
    return this.relations.roundDetail(access, (await this.roundIdOf(access, id)) as string);
  }

  /** Tur e-posta ayarı: mektuba PDF eklensin mi. */
  async roundEmailSettings(access: Access, roundId: string, attachPdf: boolean) {
    requireAny(access, PARTY_WRITERS);
    await this.db.run(access, async (tx) => {
      const round = await tx.ledgerStatementRound.findUnique({ where: { id: roundId } });
      if (!round) throw new NotFoundException('Mutabakat turu bulunamadı.');
      if (!(await this.relations.canManageRounds(tx, access, round.businessId))) throw new ForbiddenException('Mutabakat turunu yönetme yetkiniz yok.');
      if (round.emailAttachPdf === attachPdf) return;
      await tx.ledgerStatementRound.update({ where: { id: roundId }, data: { emailAttachPdf: attachPdf } });
      await audit(tx, access, { action: 'ledger.statement_round_mail_settings', entityType: 'LEDGER_STATEMENT_ROUND', entityId: roundId, meta: { attachPdf } });
    });
    return this.relations.roundDetail(access, roundId);
  }

  private roundIdOf(access: Access, letterId: string) {
    return this.db.run(access, async (tx) => (await tx.ledgerStatementLetter.findUnique({ where: { id: letterId }, select: { roundId: true } }))?.roundId);
  }

  /**
   * Turdaki cevapsız mektupları toplu gönderir. `resend` yoksa daha önce
   * gönderilenler atlanır. Gönderilemeyen her cari için neden döner.
   */
  async emailRound(access: Access, roundId: string, resend = false) {
    requireAny(access, PARTY_WRITERS);
    const result = await this.db.run(access, async (tx) => {
      const round = await tx.ledgerStatementRound.findUnique({ where: { id: roundId }, include: { letters: { orderBy: { partyName: 'asc' } } } });
      if (!round) throw new NotFoundException('Mutabakat turu bulunamadı.');
      const sent: { partyName: string; to: string }[] = [];
      const skipped: { partyName: string; reason: string }[] = [];
      let businessName = '';
      for (const l of round.letters) {
        // Yetki ve işletme kapsamı her mektupta aynı denetimden geçer.
        const scoped = await this.relations.letterRow(tx, access, l.id, PARTY_WRITERS);
        businessName = scoped.businessName;
        const reason = this.skipReason(l, round.status === 'OPEN', resend);
        if (reason) {
          skipped.push({ partyName: l.partyName, reason });
          continue;
        }
        try {
          await this.deliver(tx, access, scoped.letter as LetterWithRound, businessName, l.partyEmail as string);
          sent.push({ partyName: l.partyName, to: l.partyEmail as string });
        } catch (e) {
          skipped.push({ partyName: l.partyName, reason: `Gönderilemedi: ${(e as Error).message}`.slice(0, 200) });
        }
      }
      return { sent, skipped };
    }, { timeoutMs: 120_000 });
    return { ...result, round: await this.relations.roundDetail(access, roundId) };
  }

  // -------------------------------------------------------------------------
  // Oturumsuz cevap bağlantısı
  // -------------------------------------------------------------------------

  private async publicRow(tx: Tx, letterId: string) {
    const letter = await tx.ledgerStatementLetter.findUnique({ where: { id: letterId }, include: { round: true } });
    if (!letter) throw new NotFoundException('Mutabakat mektubu bulunamadı.');
    const business = await tx.business.findUnique({ where: { id: letter.round.businessId }, select: { name: true } });
    return { letter, businessName: business?.name ?? '' };
  }

  private publicView(letter: LetterWithRound & { responseNote: string | null }, businessName: string) {
    const cutoff = dayOf(letter.round.cutoffDate);
    const answerable = letter.round.status === 'OPEN' && (letter.response === 'PENDING' || letter.answeredVia === 'LINK');
    return {
      businessName,
      partyName: letter.partyName,
      cutoff,
      reference: letterReference(cutoff, letter.id),
      payable: letter.payable,
      receivable: letter.receivable,
      balance: letter.balance,
      response: letter.response as LetterResponse,
      responseLabel: labelText(LETTER_RESPONSE_LABEL[letter.response as LetterResponse]),
      reportedBalance: letter.reportedBalance,
      responseNote: letter.answeredVia === 'LINK' ? letter.responseNote : null,
      respondedAt: letter.respondedAt,
      answerable,
      closedReason: answerable ? null : letter.round.status !== 'OPEN' ? 'Mutabakat turu kapandı.' : 'Cevabınız kayda alındı; değişiklik için firmayla iletişime geçin.',
    };
  }

  async publicLetter(token: string) {
    const { accountId, letterId } = letterLinkScope(token);
    return this.db.run({ accountId }, async (tx) => {
      const { letter, businessName } = await this.publicRow(tx, letterId);
      if (!letter.linkOpenedAt) await tx.ledgerStatementLetter.update({ where: { id: letterId }, data: { linkOpenedAt: this.now() } });
      return this.publicView(letter as never, businessName);
    });
  }

  async publicPdf(token: string): Promise<LedgerFile> {
    const { accountId, letterId } = letterLinkScope(token);
    const { letter, businessName } = await this.db.run({ accountId }, (tx) => this.publicRow(tx, letterId));
    return this.pdfFile(letter as LetterWithRound, businessName);
  }

  /** Mektubun PDF'i (e-posta eki ve bağlantıdan indirme aynı dosyayı verir). */
  private async pdfFile(letter: LetterWithRound, businessName: string): Promise<LedgerFile> {
    const cutoff = dayOf(letter.round.cutoffDate);
    const input = {
      reference: letterReference(cutoff, letter.id),
      businessName,
      cutoff,
      party: { name: letter.partyName, taxId: letter.partyTaxId, email: letter.partyEmail },
      payable: letter.payable,
      receivable: letter.receivable,
      balance: letter.balance,
      note: letter.round.note,
      generatedAt: this.now(),
      timeZone: TZ,
    };
    return { filename: letterPdfFilename(input), mime: 'application/pdf', body: await letterPdf(input), meta: { letterId: letter.id } };
  }

  /** Karşı tarafın cevabı. Tur açıkken ve cevap panelden yazılmamışken alınır; bağlantıdan verilen cevap değiştirilebilir. */
  async publicAnswer(token: string, dto: LinkAnswer) {
    const { accountId, letterId } = letterLinkScope(token);
    if (dto.response === 'DISAGREED' && (dto.reportedBalance === undefined || dto.reportedBalance === null)) {
      throw new BadRequestException('Mutabık değilseniz kendi kayıtlarınızdaki bakiyeyi yazın.');
    }
    return this.db.run({ accountId }, async (tx) => {
      const { letter, businessName } = await this.publicRow(tx, letterId);
      if (letter.round.status !== 'OPEN') throw new ConflictException('Mutabakat turu kapandı; cevap alınamıyor.');
      if (letter.response !== 'PENDING' && letter.answeredVia !== 'LINK') throw new ConflictException('Bu mektubun cevabı firmaca kayda alındı.');
      const reported = dto.response === 'DISAGREED' ? (dto.reportedBalance as number) : letter.balance;
      const updated = await tx.ledgerStatementLetter.update({
        where: { id: letterId },
        data: {
          response: dto.response,
          reportedBalance: reported,
          responseNote: dto.note?.trim() ? dto.note.trim().slice(0, 1000) : null,
          respondedAt: this.now(),
          responseByName: `${dto.name.trim().slice(0, 80)} (${letter.partyName.slice(0, 60)})`,
          answeredVia: 'LINK',
        },
        include: { round: true },
      });
      await audit(tx, { accountId }, {
        action: 'ledger.statement_letter_link_answered',
        entityType: 'LEDGER_STATEMENT_LETTER',
        entityId: letterId,
        meta: { partyName: letter.partyName, response: dto.response, balance: letter.balance, reportedBalance: reported },
      });
      return this.publicView(updated as never, businessName);
    });
  }
}
