import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { effectiveAccountState } from '../../billing/account-state';
import { addDays } from '../../common/clock';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { allBranches, businessToday, dayStart, type FinBranch } from '../../finance/finance-common';
import { t, type Lang } from '../../i18n/dictionary';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { NotificationsService } from '../../notifications/notifications.service';
import { currencyCode } from '../../sales/currency';
import { membersWithAccess } from '../members';
import { effectiveSettings, STALE_MIN } from '../settings';
import { TILL_GRACE_MINUTES } from './tills';

const MINUTE = 60_000;
/** Kasa hâlâ açıksa servis gece yarısını aşmış olabilir: adisyonlar için gün bitiminden bu kadar daha beklenir. */
const OPEN_TILL_WAIT_HOURS = 6;
/** Bildirimde adı yazılan adisyon sayısı; ötekiler "+n" olur. */
const LISTED = 10;
/** Tek turda günlüğe yazılacak en çok adisyon (sorgu parametresi sınırı); kalanı sonraki turda gider. */
const BATCH = 3000;

interface OpenTicket { id: string; number: number; since: Date; unpaid: number; table: string | null }

/**
 * İş günü bittiği halde açık kalan adisyonları şubenin yöneticisine bildirir.
 * Tutar olarak yalnız ödenmemiş kalan yazılır; ertesi güne geçen tahsilat gün
 * sonunda ayrı görünür (`carriedCollections`). Her adisyon günlükte bir kez yer
 * alır: ertesi gün hâlâ açıksa yeniden bildirilmez, kapanıp yeniden açılır ve
 * yine açık kalırsa bildirilir. Teslim günü gelmemiş ileri tarihli sipariş açık
 * kalmış sayılmaz; çevrimiçi ödenmiş siparişin tutarı kalana girmez.
 *
 * İşletmenin "Uzun açık adisyon" eşiğini aşan adisyon gün içinde de bir kez
 * bildirilir (`staleNotice` ile kapatılır). Gün sonunda bildirilmiş adisyon için
 * süre uyarısı ayrıca gitmez.
 */
@Injectable()
export class OpenTicketNoticeService {
  private readonly logger = new Logger('PosOpenTickets');

  constructor(private readonly db: PrismaService, private readonly notifications: NotificationsService) {}

  /** Bütün hesapları denetler; bildirimi giden adisyon sayısını döner. */
  async run(now = new Date()): Promise<number> {
    const ended = new Date(+now - TILL_GRACE_MINUTES * MINUTE);
    // En kısa eşik gün bitimi payından da kısadır: tek liste iki denetime de yeter.
    const earliest = new Date(+now - Math.min(STALE_MIN, TILL_GRACE_MINUTES) * MINUTE);
    const accounts = await this.db.run({}, tx => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT pos_open_ticket_account_ids AS id FROM pos_open_ticket_account_ids(${earliest.toISOString()}::timestamp)`));
    let sent = 0;
    for (const { id: accountId } of accounts) {
      try {
        const branches = await this.db.run({ accountId }, tx => this.branches(tx, accountId, now));
        for (const branch of branches) {
          sent += await this.db.run({ accountId }, tx => this.warn(tx, accountId, branch, now, ended));
          sent += await this.db.run({ accountId }, tx => this.warnLong(tx, accountId, branch, now));
        }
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
    return this.send(tx, accountId, branch, now, 'OPEN_TICKET', until, (lang, n) => t(lang, 'Gün bitti, {n} adisyon açık kaldı: {şube}', { n, şube: branch.name }));
  }

  /** Gün içinde: eşikten uzun açık duran adisyon. */
  private async warnLong(tx: Tx, accountId: string, branch: FinBranch, now: Date) {
    const settings = await tx.posSettings.findFirst({ where: { businessId: branch.businessId }, select: { settings: true } });
    const { staleNotice, staleMinutes } = effectiveSettings({ business: settings?.settings }).values;
    if (!staleNotice) return 0;
    const whole = staleMinutes % 60 === 0;
    return this.send(tx, accountId, branch, now, 'LONG_OPEN_TICKET', new Date(+now - staleMinutes * MINUTE), (lang, n) => whole
      ? t(lang, '{n} adisyon {saat} saatten uzun süredir açık: {şube}', { n, saat: staleMinutes / 60, şube: branch.name })
      : t(lang, '{n} adisyon {dakika} dakikadan uzun süredir açık: {şube}', { n, dakika: staleMinutes, şube: branch.name }));
  }

  private async send(tx: Tx, accountId: string, branch: FinBranch, now: Date, kind: 'OPEN_TICKET' | 'LONG_OPEN_TICKET', until: Date, title: (lang: Lang, n: number) => string) {
    const before = Prisma.sql`${until.toISOString()}::timestamp`;
    const kinds = kind === 'OPEN_TICKET' ? [kind] : [kind, 'OPEN_TICKET'];
    // Bildirilmiş olanlar sorguda elenir: çok sayıda eski açık adisyon yenisini gizlemez (pos_open_ticket_account_ids ile aynı koşul).
    const rows = await tx.$queryRaw<OpenTicket[]>(Prisma.sql`
      SELECT t.id, t.number, COALESCE(t.reopened_at, t.opened_at) AS since, tb.name AS "table",
        CASE WHEN d.collected THEN 0 ELSE GREATEST(0, t.total - t.paid_total) END AS unpaid
      FROM pos_tickets t
      LEFT JOIN pos_tables tb ON tb.id = t.table_id
      LEFT JOIN pos_deliveries d ON d.account_id = t.account_id AND d.ticket_id = t.id
      WHERE t.branch_id = ${branch.id}::uuid AND t.status = 'OPEN' AND t.opened_at < ${before}
        AND COALESCE(t.reopened_at, t.opened_at) < ${before}
        AND (d.promised_at IS NULL OR d.promised_at < ${before})
        AND NOT EXISTS (
          SELECT 1 FROM scheduled_notice_logs l
          WHERE l.account_id = t.account_id AND l.entity_id = t.id AND l.kind IN (${Prisma.join(kinds)})
            AND l.created_at >= COALESCE(t.reopened_at, t.opened_at))
      ORDER BY t.opened_at, t.number LIMIT ${BATCH}`);
    if (!rows.length) return 0;
    const name = (r: OpenTicket) => r.table ? `#${r.number} ${r.table}` : `#${r.number}`;
    // İki sunucu aynı anda çalışsa da satırı yalnız biri yazar, bildirimi o gönderir.
    const written = await tx.scheduledNoticeLog.createManyAndReturn({
      data: rows.map(r => ({ accountId, kind, dedupeKey: `${kind}:${r.id}:${r.since.toISOString()}`, branchId: branch.id,
        entityType: 'POS_TICKET', entityId: r.id, summary: `${branch.name} · ${name(r)}`, createdAt: now })),
      skipDuplicates: true, select: { entityId: true },
    });
    const fresh = new Set(written.map(w => w.entityId));
    const left = rows.filter(r => fresh.has(r.id));
    if (!left.length) return 0;
    const business = await tx.business.findUniqueOrThrow({ where: { id: branch.businessId }, select: { currency: true } });
    const unpaid = left.reduce((s, r) => s + r.unpaid, 0);
    const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: currencyCode(business.currency) }).format(unpaid / 100);
    const list = left.slice(0, LISTED).map(name).join(', ') + (left.length > LISTED ? ` +${left.length - LISTED}` : '');
    const managers = (await membersWithAccess(tx, accountId)).filter(m => m.access.coversBranch('POS_MANAGE', branch));
    let recipients = 0;
    // Tutarı yalnız kasa raporunu görebilen kişi okur.
    for (const sees of [true, false]) {
      recipients += await this.notifications.notifyLocalized(tx, accountId, {
        kind: 'POS_OPEN_TICKETS',
        title: lang => title(lang, left.length),
        body: lang => sees ? t(lang, 'Ödenmemiş kalan {kalan}. Adisyonlar: {liste}.', { kalan: money, liste: list }) : t(lang, 'Adisyonlar: {liste}. Tahsil edip kapatın ya da iptal edin.', { liste: list }),
        entityType: 'BRANCH',
        entityId: branch.id,
        link: '/panel/satis-ekrani/kasa?sube=' + branch.id,
        branchId: branch.id,
        recipients: managers.filter(m => m.access.coversBranch('POS_REPORTS_VIEW', branch) === sees).map(m => m.membershipId),
      });
    }
    await tx.scheduledNoticeLog.updateMany({ where: { kind, entityId: { in: left.map(r => r.id) }, createdAt: now }, data: { recipients } });
    return left.length;
  }
}
