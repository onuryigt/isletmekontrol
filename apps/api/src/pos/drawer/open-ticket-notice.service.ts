import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { effectiveAccountState } from '../../billing/account-state';
import { addDays } from '../../common/clock';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { allBranches, businessToday, dayStart, type FinBranch } from '../../finance/finance-common';
import { t } from '../../i18n/dictionary';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { NotificationsService } from '../../notifications/notifications.service';
import { currencyCode } from '../../sales/currency';
import { membersWithAccess } from '../members';
import { TILL_GRACE_MINUTES } from './tills';

const MINUTE = 60_000;
/** Kasa hâlâ açıksa servis gece yarısını aşmış olabilir: adisyonlar için gün bitiminden bu kadar daha beklenir. */
const OPEN_TILL_WAIT_HOURS = 6;
/** Bildirimde adı yazılan adisyon sayısı; ötekiler "+n" olur. */
const LISTED = 10;

/**
 * İş günü bittiği halde açık kalan adisyonları şubenin yöneticisine bildirir.
 * Tutar olarak yalnız ödenmemiş kalan yazılır; ertesi güne geçen tahsilat gün
 * sonunda ayrı görünür (`carriedCollections`). Her adisyon günlükte bir kez yer
 * alır: ertesi gün hâlâ açıksa yeniden bildirilmez, kapanıp yeniden açılır ve
 * yine açık kalırsa bildirilir.
 */
@Injectable()
export class OpenTicketNoticeService {
  private readonly logger = new Logger('PosOpenTickets');

  constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService) {}

  /** Bütün hesapları denetler; bildirimi giden adisyon sayısını döner. */
  async run(now = new Date()): Promise<number> {
    const ended = new Date(+now - TILL_GRACE_MINUTES * MINUTE);
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT pos_open_ticket_account_ids AS id FROM pos_open_ticket_account_ids(${ended.toISOString()}::timestamp)`));
    let sent = 0;
    for (const { id: accountId } of accounts) {
      try {
        const branches = await this.db.run({ accountId }, tx => this.branches(tx, accountId, now));
        for (const branch of branches) sent += await this.db.run({ accountId }, tx => this.warn(tx, accountId, branch, now, ended));
      } catch (e) {
        // Bir hesaptaki hata öteki hesapların bildirimini engellemez.
        this.logger.error(`Açık adisyon bildirimi çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private async branches(tx: Tx, accountId: string, now: Date) {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account, now).status)) return [];
    if (!(await loadModuleState(tx, accountId, now)).active.includes('POS')) return [];
    const out: FinBranch[] = [];
    for (const branch of await allBranches(tx)) if (await branchModuleEnabled(tx, accountId, branch.id, 'POS')) out.push(branch);
    return out;
  }

  private async warn(tx: Tx, accountId: string, branch: FinBranch, now: Date, ended: Date) {
    const today = businessToday(branch, ended);
    let until = dayStart(branch, today);
    if (+now < +until + OPEN_TILL_WAIT_HOURS * 60 * MINUTE && await tx.posDrawerSession.findFirst({ where: { branchId: branch.id, closedAt: null, businessDate: { lt: new Date(today) } }, select: { id: true } })) {
      until = dayStart(branch, addDays(today, -1));
    }
    const rows = await tx.posTicket.findMany({
      where: { branchId: branch.id, status: 'OPEN', openedAt: { lt: until }, OR: [{ reopenedAt: null }, { reopenedAt: { lt: until } }] },
      select: { id: true, number: true, openedAt: true, reopenedAt: true, total: true, paidTotal: true, table: { select: { name: true } } },
      orderBy: [{ openedAt: 'asc' }, { id: 'asc' }], take: 500,
    });
    if (!rows.length) return 0;
    const name = (r: (typeof rows)[number]) => r.table ? `#${r.number} ${r.table.name}` : `#${r.number}`;
    // İki sunucu aynı anda çalışsa da satırı yalnız biri yazar, bildirimi o gönderir.
    const written = await tx.scheduledNoticeLog.createManyAndReturn({
      data: rows.map(r => ({ accountId, kind: 'OPEN_TICKET', dedupeKey: `OPEN_TICKET:${r.id}:${(r.reopenedAt ?? r.openedAt).toISOString()}`, branchId: branch.id,
        entityType: 'POS_TICKET', entityId: r.id, summary: `${branch.name} · ${name(r)}`, createdAt: now })),
      skipDuplicates: true, select: { entityId: true },
    });
    const fresh = new Set(written.map(w => w.entityId));
    const left = rows.filter(r => fresh.has(r.id));
    if (!left.length) return 0;
    const business = await tx.business.findUniqueOrThrow({ where: { id: branch.businessId }, select: { currency: true } });
    const unpaid = left.reduce((s, r) => s + Math.max(0, r.total - r.paidTotal), 0);
    const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode(business.currency) }).format(unpaid / 100);
    const list = left.slice(0, LISTED).map(name).join(', ') + (left.length > LISTED ? ` +${left.length - LISTED}` : '');
    const managers = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_MANAGE', branch));
    let recipients = 0;
    // Tutarı yalnız kasa raporunu görebilen kişi okur.
    for (const sees of [true, false]) {
      recipients += await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'POS_OPEN_TICKETS',
        title: lang => t(lang, 'Gün bitti, {n} adisyon açık kaldı: {şube}', { n: left.length, şube: branch.name }),
        body: lang => sees ? t(lang, 'Ödenmemiş kalan {kalan}. Adisyonlar: {liste}.', { kalan: money, liste: list }) : t(lang, 'Adisyonlar: {liste}. Tahsil edip kapatın ya da iptal edin.', { liste: list }),
        entityType: 'BRANCH',
        entityId: branch.id,
        link: '/panel/satis-ekrani/kasa?sube=' + branch.id,
        branchId: branch.id,
        recipients: managers.filter(m => m.access.coversBranch('POS_REPORTS_VIEW', branch) === sees).map(m => m.membershipId),
      });
    }
    await tx.scheduledNoticeLog.updateMany({ where: { kind: 'OPEN_TICKET', entityId: { in: left.map(r => r.id) }, createdAt: now }, data: { recipients } });
    return left.length;
  }
}
