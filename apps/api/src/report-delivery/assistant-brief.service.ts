import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { PrismaService } from '../db/prisma.service';
import { assistantBranchDay, assistantBranchesDay } from '../franchise-office/franchise-daily';
import { recipientLanguage } from '../i18n/language';
import { BRIEF_KIND, briefBranches, briefClock, briefScope, dueBriefDay, nextBrief, renderBranchesBrief, renderBrief } from '../notifications/assistant-brief';
import { MAX_BODY, NotificationsService } from '../notifications/notifications.service';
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
          const scope = access && pref.assistantBriefBranchId ? briefScope(pref, await briefBranches(tx, access)) : [];
          const branch = scope.length ? { ...scope[0], ...briefClock(scope) } : null;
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
          const language = await recipientLanguage(tx, { accountId, membershipId: pref.membershipId });
          let content: { title: string; body: string };
          const range = new URLSearchParams({ from: day, to: day });
          if (scope.length > 1) {
            const all = await assistantBranchesDay(tx, access, day, scope.map(b => b.id));
            if (!all?.rows.length || (pref.assistantBriefRisksOnly && !all.alertCount)) return 0;
            content = renderBranchesBrief(all, day, language, MAX_BODY);
          } else {
            const row = await assistantBranchDay(tx, access, day, branch.id);
            if (!row || (pref.assistantBriefRisksOnly && !row.alerts.length)) return 0;
            content = renderBrief(row, day, language);
            range.set('branchId', branch.id);
          }
          const result = await this.notifications.notify(tx, accountId, {
            ...content,
            kind: BRIEF_KIND, recipients: [pref.membershipId],
            branchId: branch.id, entityType: 'BRANCH', entityId: branch.id,
            scopeBranchIds: scope.length > 1 ? scope.map(b => b.id) : [],
            link: '/panel/satis-raporlari/branches?' + range,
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
