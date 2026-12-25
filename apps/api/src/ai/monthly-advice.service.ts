import { HttpException, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { PrismaService } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import { recipientLanguage } from '../i18n/language';
import { briefBranches } from '../notifications/assistant-brief';
import { dueMonth, MONTHLY_KIND, nextMonthly } from '../notifications/assistant-monthly';
import { NotificationsService } from '../notifications/notifications.service';
import { wantsInApp } from '../notifications/preferences';
import { addDays } from '../report-delivery/digest';
import { reportQuery } from '../report-delivery/scheduled-report';
import { SalesDepthService } from '../sales/sales-depth.service';
import { AiService } from './ai.service';
import { conversationScope } from './conversation-scope';
import { monthlyAdvice, type MonthFigures } from './monthly-advice';
import { commentContext } from './report-comment';
import { commentPrompt } from './report-comment.service';

/** Hazırlık bu kadar sürede bitmezse (sunucu kapandı) iş yeniden alınır. */
const LEASE_MS = 30 * 60_000;
const RECHECK_MS = 24 * 60 * 60_000;

/** Önceki kişinin yanıtı uzun sürdüyse sonrakinin süresi baştan geçmiş olmasın. */
function clockFrom(now: Date) {
  const started = Date.now();
  return () => new Date(now.getTime() + Date.now() - started);
}

@Injectable()
export class MonthlyAdviceService {
  private readonly logger = new Logger('MonthlyAdvice');

  constructor(
    private readonly db: PrismaService,
    private readonly access: AccessService,
    private readonly depth: SalesDepthService,
    private readonly ai: AiService,
    private readonly notifications: NotificationsService,
  ) {}

  async runDue(now: Date): Promise<number> {
    const accounts = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT assistant_monthly_due_account_ids AS id FROM assistant_monthly_due_account_ids(${now}::timestamp)`));
    const at = clockFrom(now);
    let sent = 0;
    for (const { id } of accounts) sent += await this.runAccount(id, at());
    return sent;
  }

  async runAccount(accountId: string, now: Date): Promise<number> {
    const due = await this.db.run({ accountId }, (tx) => tx.notificationPreference.findMany({ where: { assistantMonthlyNextAt: { lte: now } }, orderBy: { assistantMonthlyNextAt: 'asc' }, take: 100, select: { id: true } }));
    const at = clockFrom(now);
    let sent = 0;
    for (const { id } of due) {
      try {
        sent += (await this.prepare(accountId, id, at())) ? 1 : 0;
      } catch (e) {
        this.logger.error(`Aylık öneri hazırlanamadı (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  private async prepare(accountId: string, id: string, now: Date): Promise<boolean> {
    const pref = await this.db.run({ accountId }, (tx) => tx.notificationPreference.findUnique({ where: { id }, include: { membership: { select: { userId: true } } } }));
    if (!pref?.assistantMonthlyNextAt || pref.assistantMonthlyNextAt > now) return false;
    const loaded = await this.access.load(pref.membership.userId, accountId);
    const access = loaded.ok && ['ACTIVE', 'TRIAL'].includes(loaded.accountStatus) && loaded.access.membershipId === pref.membershipId ? loaded.access : null;
    const branch = access && pref.assistantMonthlyBranchId ? (await this.db.run(access, (tx) => briefBranches(tx, access, pref.assistantMonthlyBranchId!)))[0] : null;
    const month = branch ? dueMonth(branch, pref, now) : null;
    const next = branch ? nextMonthly(branch, now) : new Date(now.getTime() + RECHECK_MS);
    const work = !!month && wantsInApp(pref, MONTHLY_KIND, now);
    // Başlanan ay yazılıysa önceki deneme yarıda kalmıştır; kredisi düşmüş olabileceği için yorum yeniden istenmez.
    const resumed = !!month && pref.assistantMonthlyStarted?.toISOString().slice(0, 10) === month.from;
    const until = work ? new Date(now.getTime() + LEASE_MS) : next;
    const claim = await this.db.run({ accountId }, (tx) => tx.notificationPreference.updateMany({
      where: { id, assistantMonthlyNextAt: pref.assistantMonthlyNextAt, assistantMonthlyBranchId: pref.assistantMonthlyBranchId },
      data: { assistantMonthlyNextAt: until, ...(work ? { assistantMonthlyStarted: new Date(month.from) } : {}) },
    }));
    if (!claim.count || !work || !access || !branch) return false;

    const lang = await this.db.run({ accountId }, (tx) => recipientLanguage(tx, { accountId, membershipId: pref.membershipId }));
    const title = t(lang, 'Aylık öneri') + ' · ' + branch.name + ' · ' + new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(month.from));
    let reply: Awaited<ReturnType<MonthlyAdviceService['write']>> | null = null;
    try {
      reply = await this.write(access, branch, month, lang, pref.assistantMonthlyComment && !resumed);
    } catch (e) {
      // Rapor açılamıyor (ör. ayda iki para birimi): yarım saatte bir denemek düzeltmez, kişiye söylenir.
      if (!(e instanceof HttpException) || e.getStatus() >= 500) throw e;
      this.logger.warn(`Aylık öneri raporu açılamadı (${id}): ${e.message}`);
    }
    return this.db.run({ accountId }, async (tx) => {
      // Kişi bu arada kapattıysa ya da şubeyi değiştirdiyse hiçbir şey yazılmaz.
      const done = await tx.notificationPreference.updateMany({
        where: { id, assistantMonthlyNextAt: until, assistantMonthlyBranchId: branch.id },
        data: { assistantMonthlyNextAt: next, assistantMonthlyLast: new Date(month.from) },
      });
      if (!done.count) return false;
      if (reply && !reply.content) return false;
      let conversationId: string | null = null;
      if (reply) {
        const at = this.ai.now();
        const conv = await tx.aiConversation.create({
          data: { accountId, membershipId: pref.membershipId, title, topic: 'SALES', lastMessageAt: at, messageCount: 2, creditsUsed: reply.credits, unreadCount: 1, model: reply.model },
        });
        conversationId = conv.id;
        const scope = conversationScope(access);
        await tx.aiMessage.create({ data: { accountId, conversationId, role: 'USER', content: title, data: { scope }, createdAt: at } });
        await tx.aiMessage.create({
          data: {
            accountId, conversationId, role: 'ASSISTANT', content: reply.content!, model: reply.model, credits: reply.credits, sources: reply.sources,
            data: { scope, table: reply.table, grounding: 'data', asOf: at.toISOString() }, createdAt: new Date(at.getTime() + 1),
          },
        });
      }
      await this.notifications.notify(tx, accountId, {
        kind: MONTHLY_KIND, recipients: [pref.membershipId], branchId: branch.id,
        title: reply ? title : t(lang, 'Aylık öneri hazırlanamadı'),
        body: reply ? t(lang, 'Ay raporlarınıza göre hazırlandı.') : title,
        ...(conversationId ? { entityType: 'AI_CONVERSATION', entityId: conversationId } : {}),
        link: conversationId ? `/panel/yapay-zeka?sekme=asistan&sohbet=${conversationId}&hesap=${accountId}` : '/panel/satis-raporlari/branches?' + new URLSearchParams({ branchId: branch.id, from: month.from, to: month.to }),
      });
      return true;
    });
  }

  /** `content` boş: iki ayda da satış yok. */
  private async write(access: Access, branch: { id: string }, month: { from: string; to: string }, lang: Lang, comment: boolean) {
    const last = addDays(month.from, -1);
    const previous = { from: last.slice(0, 7) + '-01', to: last };
    const run = (slug: string, period: { from: string; to: string }, params: Record<string, string> = {}) =>
      this.depth.run(access, slug, reportQuery(slug, params, { businessId: null, branchId: branch.id }, period, period.to), lang);
    const figures = async (period: { from: string; to: string }) => {
      const [branches, products] = [await run('branches', period), await run('sell-counts', period, { groupBy: 'product' })];
      return { branches, products, currency: branches.currency, months: { totals: branches.totals ?? {}, products: products.rows } satisfies MonthFigures };
    };
    const now = await figures(month);
    // Önceki ay açılamıyorsa (ör. o ayda iki para birimi) kapanan ay kıyassız gider.
    const before = await figures(previous).catch((e) => {
      if (e instanceof HttpException && e.getStatus() < 500) return null;
      throw e;
    });
    if (!now.branches.totals?.receipts && before && !before.branches.totals?.receipts) return { content: null, credits: 0, model: null, table: null as never, sources: [] };
    // Birimi değişen ayla kıyas yapılmaz.
    const past = before?.branches.totals?.receipts && before.currency === now.currency ? before : null;
    const { advice, table } = monthlyAdvice(now.months, past?.months ?? null, now.currency, lang);
    let text: string | null = null, credits = 0, model: string | null = null;
    if (comment) {
      try {
        await this.ai.assertCommentable(access);
        // Kart ve not gönderilmez; ürün ve şube tablolarında kişi adı yoktur.
        const part = (r: typeof now.branches) => commentContext({ ...r, cards: [], notes: [], sections: [], filters: [] }).context;
        const context = { buAy: [part(now.branches), part(now.products)], oncekiAy: past && [part(past.branches), part(past.products)], hesaplananOneriler: advice };
        const out = await this.ai.comment(access, { system: commentPrompt(lang), question: 'Kapanan ayı önceki ayla karşılaştırıp gelecek ay için en çok beş somut öneri yazar mısın?', context });
        ({ text, credits, model } = out);
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        this.logger.warn(`Aylık öneri yorumsuz gönderiliyor: ${e.message}`);
      }
    }
    const link = '?' + new URLSearchParams({ branchId: branch.id, from: month.from, to: month.to });
    return {
      content: [advice.map((a) => '- ' + a).join('\n'), ...(text ? [text] : comment ? [t(lang, 'Yapay zekâ yorumu hazırlanamadı; kredi düşülmedi.')] : [])].join('\n\n'),
      credits, model, table,
      sources: [
        { label: t(lang, 'Şube gelir raporu (ciro)'), path: '/panel/satis-raporlari/branches' + link },
        { label: t(lang, 'Satış sayıları'), path: '/panel/satis-raporlari/sell-counts' + link + '&groupBy=product' },
      ],
    };
  }
}
