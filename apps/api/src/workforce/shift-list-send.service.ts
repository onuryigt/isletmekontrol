import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';

import { t } from '../i18n/dictionary';
import { recipientLanguages } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import { MAIL_SENDER, MailSender, MAX_ATTACHMENT_BYTES } from '../mail/mail';
import { NotificationsService } from '../notifications/notifications.service';
import { ShiftListSendDto } from './phase41.dto';
import { shiftListPdf, shiftListPdfName } from './shift-list-pdf';
import { periodText, personalList, shiftListMail, summaryText, workDays } from './shift-list-send';
import { WorkingHoursService } from './working-hours.service';
import { assertCoversBranch, loadBranch } from './workplace';

export interface ShiftListSendResult {
  people: number;
  emailed: number;
  notified: number;
  /** E-postası olmayan ya da e-postası gönderilemeyen kişiler (yalnız uygulama bildirimi gitti). */
  noEmail: string[];
  failed: string[];
}

/**
 * Haftalık / aylık vardiya listesini personele gönderme (üstünlük turu,
 * u-personel). Yönetici şubeyi ve dönemi seçer; listedeki her kişiye kendi
 * satırından üretilen PDF e-postayla eklenir ve uygulama içi bildirim düşer
 * (bildirim Vardiyam ekranını açar). E-postası olmayan kişiye yalnız bildirim
 * gider; telefonuna da bildirim düşer. Başkasının saati kimseye gitmez.
 */
@Injectable()
export class ShiftListSendService {
  private readonly logger = new Logger('ShiftListSend');

  constructor(
    private readonly db: PrismaService,
    private readonly hours: WorkingHoursService,
    private readonly notifications: NotificationsService,
    @Inject(MAIL_SENDER) private readonly mail: MailSender,
  ) {}

  async send(access: Access, dto: ShiftListSendDto, now = new Date()): Promise<ShiftListSendResult> {
    // Yalnız şubenin vardiyasını planlayabilen gönderir.
    await this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      assertCoversBranch(access, 'SHIFT_MANAGE', branch, tmsg('Bu şubenin vardiya listesini gönderme yetkiniz yok.'));
    });
    const list = await this.hours.shiftList(access, { from: dto.from, to: dto.to, branchId: dto.branchId, roleId: dto.roleId });
    const only = dto.membershipIds?.length ? new Set(dto.membershipIds) : null;
    const rows = list.rows.filter((r) => !only || only.has(r.membershipId));
    if (!rows.length) throw new BadRequestException('Bu dönemde gönderilecek vardiya yok.');

    const { emails, langs } = await this.db.run(access, async (tx) => {
      const ms = await tx.membership.findMany({
        where: { id: { in: rows.map((r) => r.membershipId) }, status: 'ACTIVE' },
        select: { id: true, userId: true, user: { select: { email: true } } },
      });
      // E-posta kişinin dilinde gider.
      const byUser = await recipientLanguages(tx, access.accountId, ms.map((m) => m.userId));
      return {
        emails: new Map(ms.map((m) => [m.id, m.user.email])),
        langs: new Map(ms.map((m) => [m.id, byUser.get(m.userId) ?? ('tr' as const)])),
      };
    });
    const period = periodText(list);
    const note = dto.note?.trim() || null;
    const result: ShiftListSendResult = { people: 0, emailed: 0, notified: 0, noEmail: [], failed: [] };
    const mailed = new Set<string>();
    const active = rows.filter((r) => emails.has(r.membershipId));
    for (const row of active) {
      result.people++;
      const email = emails.get(row.membershipId);
      if (!email) {
        result.noEmail.push(row.personName);
        continue;
      }
      try {
        const own = personalList(list, row);
        const body = await shiftListPdf(own, { now, weekly: dto.weekly, signatures: false });
        const lang = langs.get(row.membershipId) ?? 'tr';
        const m = shiftListMail(
          { name: row.personName.split(/\s+/)[0] || row.personName, title: list.title, period, summary: summaryText(row, lang), days: workDays(list, row, lang), note },
          lang,
        );
        await this.mail.send({
          to: email,
          ...m,
          ...(body.length <= MAX_ATTACHMENT_BYTES ? { attachments: [{ filename: shiftListPdfName({ ...own, title: `${list.title} ${row.personName}` }), contentType: 'application/pdf', content: body }] } : {}),
        });
        mailed.add(row.membershipId);
        result.emailed++;
      } catch (e) {
        this.logger.warn(`Vardiya listesi e-postası gönderilemedi: ${(e as Error).message}`);
        result.failed.push(row.personName);
      }
    }
    await this.db.run(access, async (tx) => {
      for (const row of active) {
        // E-postayla ek giden kişiye ikinci e-posta gitmesin: yalnız uygulama içi kayıt.
        result.notified += await this.notifications.notifyLocalized(tx, access.accountId, {
          inAppOnly: mailed.has(row.membershipId),
          kind: 'SHIFT_LIST_SENT',
          title: (lang) => t(lang, 'Vardiya listeniz: {donem}', { donem: period }),
          body: (lang) => `${summaryText(row, lang)}${mailed.has(row.membershipId) ? ` · ${t(lang, 'PDF e-postanızda')}` : ''}${note ? ` · ${note}` : ''}`,
          entityType: 'SHIFT',
          entityId: null,
          link: '/m/vardiya',
          branchId: dto.branchId,
          recipients: [row.membershipId],
          exclude: access.membershipId,
        });
      }
      await audit(tx, access, {
        action: 'shift_list.sent',
        entityType: 'Branch',
        entityId: dto.branchId,
        meta: { from: list.from, to: list.to, people: result.people, emailed: result.emailed, roleId: dto.roleId ?? null },
      });
    });
    return result;
  }
}
