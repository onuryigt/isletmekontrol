import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { PrismaService } from '../db/prisma.service';
import { assistantBranchDay } from '../franchise-office/franchise-daily';
import { recipientLanguage } from '../i18n/language';
import { BRIEF_KIND, briefBranches, dueBriefDay, nextBrief, renderBrief } from '../notifications/assistant-brief';
import { NotificationsService } from '../notifications/notifications.service';
import { wantsInApp } from '../notifications/preferences';

const RECHECK_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class AssistantBriefService {
  private readonly logger = new Logger('AssistantBrief');
  constructor(
    private readonly db: PrismaService,
    private readonly access: AccessService,
    private readonly notifications: NotificationsService,
  ) {}

  async runDue(now: Date) {
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT assistant_brief_due_account_ids AS id FROM assistant_brief_due_account_ids(${now}::timestamp)`,
    ));
    let sent = 0;
    for (const { id } of accounts) {
      try {
        sent += await this.runAccount(id, now);
      } catch {
        this.logger.error('Asistan özetleri hazırlanamadı: ' + id);
      }
    }
    return sent;
  }

  async runAccount(accountId: string, now: Date) {
    const due = await this.db.run({ accountId }, tx => tx.notificationPreference.findMany({
      where: { assistantBriefNextAt: { lte: now } },
      orderBy: { assistantBriefNextAt: 'asc' }, take: 100,
      include: { membership: { select: { userId: true } } },
    }));
    let sent = 0;
    for (const pref of due) {
      try {
        const loaded = await this.access.load(pref.membership.userId, accountId);
        const access = loaded.ok && ['ACTIVE', 'TRIAL'].includes(loaded.accountStatus) && loaded.access.membershipId === pref.membershipId ? loaded.access : null;
        sent += await this.db.run({ accountId }, async tx => {
          const branch = access && pref.assistantBriefBranchId ? (await briefBranches(tx, access, pref.assistantBriefBranchId))[0] : null;
          // Erişim geçici olarak kapalı olabilir (asistan kapatıldı, ödeme gecikti, rol değişti): kişinin
          // seçimi silinmez, ertesi gün yeniden bakılır. Kapalıyken özet hazırlanmaz.
          const next = branch ? nextBrief(branch, pref.assistantBriefHour, now, pref.assistantBriefLastDay)
            : pref.assistantBriefBranchId ? new Date(now.getTime() + RECHECK_MS) : null;
          // Aynı işlemde sahiplen, özeti hesapla ve bildirimi oluştur. Hata olursa zaman da geri alınır.
          const claim = await tx.notificationPreference.updateMany({
            where: { id: pref.id, updatedAt: pref.updatedAt, assistantBriefNextAt: pref.assistantBriefNextAt },
            data: { assistantBriefNextAt: next },
          });
          if (!claim.count || !access || !branch || !wantsInApp(pref, BRIEF_KIND, now)) return 0;
          const day = dueBriefDay(branch, pref, now);
          if (!day) return 0;
          const row = await assistantBranchDay(tx, access, day, branch.id);
          if (!row || (pref.assistantBriefRisksOnly && !row.alerts.length)) return 0;
          const language = await recipientLanguage(tx, { accountId, membershipId: pref.membershipId });
          const result = await this.notifications.notify(tx, accountId, {
            ...renderBrief(row, day, branch.currency, language),
            kind: BRIEF_KIND, recipients: [pref.membershipId],
            branchId: branch.id, entityType: 'BRANCH', entityId: branch.id,
            link: '/panel/satis-raporlari/branches?' + new URLSearchParams({ branchId: branch.id, from: day, to: day }),
            staleAt: next,
          });
          if (result) await tx.notificationPreference.update({ where: { id: pref.id }, data: { assistantBriefLastDay: new Date(day) } });
          return result;
        });
      } catch {
        this.logger.error('Asistan özeti hazırlanamadı: ' + pref.id);
      }
    }
    return sent;
  }
}
