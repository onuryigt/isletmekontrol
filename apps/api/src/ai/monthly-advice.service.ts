import { intlLocale } from '../finance/finance-i18n';
import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Access } from '../access/access';
import { AccessService } from '../access/access.service';
import { PrismaService, type Tx } from '../db/prisma.service';
import { t, type Lang } from '../i18n/dictionary';
import { recipientLanguage } from '../i18n/language';
import { briefBranches } from '../notifications/assistant-brief';
import { closedMonths, dueMonth, MONTHLY_KIND, nextMonthly } from '../notifications/assistant-monthly';
import { NotificationsService } from '../notifications/notifications.service';
import { wantsInApp } from '../notifications/preferences';
import { addDays } from '../report-delivery/digest';
import { reportQuery } from '../report-delivery/scheduled-report';
import { SalesDepthService } from '../sales/sales-depth.service';
import type { MonthlyAdviceDto } from './ai.dto';
import { AiService } from './ai.service';
import { conversationScope } from './conversation-scope';
import { monthlyAdvice, type MonthFigures } from './monthly-advice';
import { commentContext } from './report-comment';
import { commentPrompt } from './report-comment.service';

/** Hazırlık bu kadar sürede bitmezse (sunucu kapandı) iş yeniden alınır. */
const LEASE_MS = 30 * 60_000;
const RECHECK_MS = 24 * 60 * 60_000;

const monthName = (lang: Lang, from: string) => new Intl.DateTimeFormat(intlLocale(lang), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(from));
const titleOf = (lang: Lang, branch: string, from: string) => t(lang, 'Aylık öneri') + ' · ' + branch + ' · ' + monthName(lang, from);

/** Önceki kişinin yanıtı uzun sürdüyse sonrakinin süresi baştan geçmiş olmasın. */
function clockFrom(now: Date) {
  const started = Date.now();
  return () => new Date(now.getTime() + Date.now() - started);
}

/** Yinelenen istek aynı sohbeti bulsun: sohbetin kimliği kişiden ve istekten türetilir. */
function conversationIdOf(membershipId: string, requestId: string) {
  const h = createHash('sha256').update(`aylik-oneri:${membershipId}:${requestId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

@Injectable()
export class MonthlyAdviceService {
  /** Hazırlanmakta olan istekler: çift tıklama modele bir kez gider. */
  private readonly inFlight = new Map<string, Promise<{ conversationId: string }>>();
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

  /** Kişinin seçtiği kapanmış ay: öneri hemen hazırlanır, yeni sohbet olarak yazılır. Bildirim gitmez, aylık gönderim değişmez. */
  forMonth(access: Access, dto: MonthlyAdviceDto, lang: Lang) {
    const id = conversationIdOf(access.membershipId, dto.requestId);
    const waiting = this.inFlight.get(id);
    if (waiting) return waiting;
    const work = this.prepareMonth(access, dto, lang, id).finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, work);
    return work;
  }

  private async prepareMonth(access: Access, dto: MonthlyAdviceDto, lang: Lang, id: string) {
    await this.ai.assertAssistantOn(access);
    if (!access.has('SALES_VIEW')) throw new ForbiddenException('Satış raporlarını görme yetkiniz yok.');
    const { known, branch } = await this.db.run(access, async (tx) => ({
      known: await tx.aiConversation.findFirst({ where: { id, membershipId: access.membershipId }, select: { id: true } }),
      branch: (await briefBranches(tx, access, dto.branchId))[0],
    }));
    if (known) return { conversationId: known.id };
    if (!branch) throw new NotFoundException('Şube bulunamadı.');
    const { from, to } = closedMonths(branch, this.ai.now());
    if (dto.month < from || dto.month > to) throw new BadRequestException('Kapanmış bir ay seçin; en çok iki yıl geriye gidilir.');
    const [y, m] = dto.month.split('-').map(Number);
    const month = { from: `${dto.month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
    const reply = await this.write(access, branch, month, lang, dto.comment);
    if (!reply.content) throw new BadRequestException({ statusCode: 400, code: 'AI_NO_SALES', message: 'Bu ayda ve önceki ayda satış yok; öneri hazırlanamadı.' });
    try {
      await this.db.run(access, (tx) => this.saveConversation(tx, access, titleOf(lang, branch.name, month.from), reply, { id, unread: 0 }));
    } catch (e) {
      // Başka bir sunucu süreci aynı isteği önce yazdı: o sohbet açılır.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
    }
    return { conversationId: id };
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
    const title = titleOf(lang, branch.name, month.from);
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
      const conversationId = reply ? await this.saveConversation(tx, access, title, reply, { unread: 1 }) : null;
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

  private async saveConversation(tx: Tx, access: Access, title: string, reply: Awaited<ReturnType<MonthlyAdviceService['write']>>, o: { id?: string; unread: number }) {
    const { accountId, membershipId } = access;
    const at = this.ai.now();
    const { id: conversationId } = await tx.aiConversation.create({
      data: { ...(o.id ? { id: o.id } : {}), accountId, membershipId, title, topic: 'SALES', lastMessageAt: at, messageCount: 2, creditsUsed: reply.credits, unreadCount: o.unread, model: reply.model },
    });
    const scope = conversationScope(access);
    await tx.aiMessage.create({ data: { accountId, conversationId, role: 'USER', content: title, data: { scope }, createdAt: at } });
    await tx.aiMessage.create({
      data: {
        accountId, conversationId, role: 'ASSISTANT', content: reply.content!, model: reply.model, credits: reply.credits, sources: reply.sources,
        data: { scope, table: reply.table, grounding: 'data', asOf: at.toISOString() }, createdAt: new Date(at.getTime() + 1),
      },
    });
    return conversationId;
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
    if (!now.branches.totals?.receipts && !before?.branches.totals?.receipts) return { content: null, credits: 0, model: null, table: null as never, sources: [] };
    // Birimi değişen ayla kıyas yapılmaz.
    const past = before?.branches.totals?.receipts && before.currency === now.currency ? before : null;
    const { advice, table } = monthlyAdvice(now.months, past?.months ?? null, { month: monthName(lang, month.from), previous: monthName(lang, previous.from) }, now.currency, lang);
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
