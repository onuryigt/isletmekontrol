import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { effectiveAccountState } from '../../billing/account-state';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { allBranches, type FinBranch } from '../../finance/finance-common';
import { t } from '../../i18n/dictionary';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { NotificationsService } from '../../notifications/notifications.service';
import { membersWithAccess } from '../members';
import { clearTillCash, tillCash } from './till-cash';
import { MAIN_TILL } from './tills';

/** Kasada biriken nakit sınırı aşınca yöneticilere giden tek bildirim. */
@Injectable()
export class TillCashService {
  private readonly logger = new Logger('PosTillCash');

  constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService) {}

  /** Açık kasaları bütün hesaplarda denetler; bildirimi giden kasa sayısını döner. */
  async run(now = new Date()): Promise<number> {
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT pos_till_cash_account_ids AS id FROM pos_till_cash_account_ids()`));
    let sent = 0;
    for (const { id: accountId } of accounts) {
      try {
        for (const till of await this.db.run({ accountId }, tx => this.open(tx, accountId, now))) {
          if (await this.db.run({ accountId }, tx => this.check(tx, accountId, till.sessionId, till.branch, now))) sent++;
        }
      } catch (e) {
        // Bir hesaptaki hata öteki hesapların uyarısını engellemez.
        this.logger.error(`Kasadaki nakit denetimi çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private async open(tx: Tx, accountId: string, now: Date) {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, now).status)) return [];
    if (!(await loadModuleState(tx, accountId, now)).active.includes('POS')) return [];
    const sessions = await tx.posDrawerSession.findMany({ where: { accountId, closedAt: null }, orderBy: { openedAt: 'asc' }, select: { id: true, branchId: true } });
    const branches = new Map((await allBranches(tx)).map(b => [b.id, b]));
    const out: { sessionId: string; branch: FinBranch }[] = [];
    for (const s of sessions) {
      const branch = branches.get(s.branchId);
      if (branch && await branchModuleEnabled(tx, accountId, branch.id, 'POS')) out.push({ sessionId: s.id, branch });
    }
    return out;
  }

  private async check(tx: Tx, accountId: string, sessionId: string, branch: FinBranch, now: Date) {
    // Para çıkışı bu kilidi tek başına alır: denetim sürerken çıkan paranın uyarısı yeniden açılmaz.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended('pos-kasa:' || ${branch.id}::text, 0))`;
    const session = await tx.posDrawerSession.findFirst({ where: { id: sessionId, accountId, closedAt: null } });
    if (!session) return false;
    const till = await tillCash(tx, branch, session, now);
    if (!till?.over) {
      await clearTillCash(tx, branch, session, now);
      return false;
    }
    // İki sunucu aynı anda çalışsa da dönemi yalnız biri açar, bildirimi o gönderir.
    const { count } = await tx.posTillCashAlert.createMany({ data: [{ id: randomUUID(), accountId, branchId: branch.id, sessionId, limitAmount: till.limit, createdAt: now }], skipDuplicates: true });
    if (!count) return false;
    const drawer = await tx.posDrawer.findFirst({ where: { accountId, id: session.drawerId }, select: { name: true } });
    const recipients = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_MANAGE', branch)).map(m => m.membershipId);
    await this.notifications.notifyLocalized(tx, accountId, {
      kind: 'POS_TILL_CASH',
      title: lang => t(lang, 'Kasada nakit birikti: {şube}', { şube: branch.name }),
      // Tutar yazılmaz: bildirimi alan herkes kasa raporunu göremeyebilir.
      body: lang => t(lang, '{kasa} için belirlediğiniz nakit sınırı aşıldı. Parayı bankaya ya da merkeze gönderip kasaya çıkışını yazın.', { kasa: drawer?.name ?? t(lang, MAIN_TILL) }),
      entityType: 'BRANCH',
      entityId: branch.id,
      link: '/panel/satis-ekrani/kasa?sube=' + branch.id,
      branchId: branch.id,
      recipients,
    });
    return true;
  }
}
