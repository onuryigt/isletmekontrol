import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { effectiveAccountState } from '../../billing/account-state';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { allBranches } from '../../finance/finance-common';
import { t } from '../../i18n/dictionary';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { NotificationsService } from '../../notifications/notifications.service';
import { membersWithAccess } from '../members';
import { MAIN_TILL, openMinutes, tillNoticeDue } from './tills';

/** Açık kalan kasa için yöneticilere giden tek bildirim. */
@Injectable()
export class TillWarningService {
  private readonly logger = new Logger('PosTillWarning');

  constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService) {}

  /** Zamanı gelen kasaları bütün hesaplarda denetler; bildirimi giden kasa sayısını döner. */
  async run(now = new Date()): Promise<number> {
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT pos_open_till_account_ids AS id FROM pos_open_till_account_ids()`));
    let sent = 0;
    for (const { id: accountId } of accounts) {
      try {
        const due = await this.db.run({ accountId }, tx => this.due(tx, accountId, now));
        for (const till of due) if (await this.db.run({ accountId }, tx => this.warn(tx, accountId, till, now))) sent++;
      } catch (e) {
        // Bir hesaptaki hata öteki hesapların uyarısını engellemez.
        this.logger.error(`Açık kasa uyarısı çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private async due(tx: Tx, accountId: string, now: Date) {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, now).status)) return [];
    if (!(await loadModuleState(tx, accountId, now)).active.includes('POS')) return [];
    const sessions = await tx.posDrawerSession.findMany({ where: { accountId, closedAt: null, openWarnedAt: null }, orderBy: { openedAt: 'asc' },
      select: { id: true, branchId: true, drawerId: true, businessDate: true, openedAt: true, cashier: true } });
    const drawers = await tx.posDrawer.findMany({ where: { accountId, branchId: { in: sessions.map(s => s.branchId) } }, select: { id: true, branchId: true, name: true, main: true, maxOpenHours: true } });
    // Süre sınırı Ana kasada seçilir, şubenin bütün kasalarında geçerlidir.
    const limits = new Map(drawers.filter(d => d.main).map(d => [d.branchId, d.maxOpenHours]));
    const branches = new Map((await allBranches(tx)).map(b => [b.id, b]));
    const out = [];
    for (const session of sessions) {
      const branch = branches.get(session.branchId);
      if (!branch || !tillNoticeDue(session, branch, now, limits.get(session.branchId))) continue;
      if (await branchModuleEnabled(tx, accountId, branch.id, 'POS')) out.push({ session, branch, name: drawers.find(d => d.id === session.drawerId)?.name });
    }
    return out;
  }

  private async warn(tx: Tx, accountId: string, { session, branch, name }: Awaited<ReturnType<TillWarningService['due']>>[number], now: Date) {
    // İki sunucu aynı anda çalışsa da kaydı yalnız biri işaretler, bildirimi o gönderir.
    const { count } = await tx.posDrawerSession.updateMany({ where: { id: session.id, accountId, closedAt: null, openWarnedAt: null }, data: { openWarnedAt: now } });
    if (!count) return false;
    const recipients = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_MANAGE', branch)).map(m => m.membershipId);
    const saat = Math.floor(openMinutes(session, now) / 60);
    await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'POS_TILL_OPEN',
      title: lang => t(lang, 'Kasa açık kaldı: {şube}', { şube: branch.name }),
      body: lang => t(lang, '{kasa} {saat} saattir açık. Son kasiyer {ad}. Kasayı sayıp kapatın.', { kasa: name ?? t(lang, MAIN_TILL), saat, ad: session.cashier }),
      entityType: 'BRANCH',
      entityId: branch.id,
      link: '/panel/satis-ekrani/kasa?sube=' + branch.id,
      branchId: branch.id,
      recipients,
    });
    return true;
  }
}
