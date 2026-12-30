import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { actorName, allBranches, businessToday, dbDate, financeRuns, requireAny } from '../finance/finance-common';
import { clean, coversAnyBranch, dayOf, ledgerScope } from '../finance/ledger-common';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { CreateTaxDto, GenerateTaxDto, TaxDoneDto, TaxQueryDto, UpdateTaxDto } from './treasury.dto';
import { dayStr, dueReminder, periodLabel, shiftReason, TAX_KIND_INFO, TAX_KINDS, TaxKind, taxDrafts, taxState, tlText, TREASURY_READERS } from './treasury';
import { t, type Lang } from '../i18n/dictionary';
import { labelText, periodText } from '../i18n/label-text';

type EntryRow = Prisma.TaxCalendarEntryGetPayload<object>;
const LINK = '/panel/finans/vergi-takvimi';

/** Vergi ve SGK son günleri: dönemsel takvim, hazineye giden tahmini ödeme, hatırlatma. */
@Injectable()
export class TaxCalendarService {
  private readonly logger = new Logger('TaxCalendar');
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async todayOf(tx: Tx, access: Access, businessId?: string) {
    const scope = await ledgerScope(tx, access, TREASURY_READERS, businessId ? { businessId } : {});
    const today = scope.branches[0] ? businessToday(scope.branches[0], this.now()) : dayStr(this.now());
    return { scope, today };
  }

  private view(r: EntryRow, today: string, canManage: boolean) {
    const due = dayOf(r.dueDate);
    const { state, daysLeft } = taxState(r.status, due, today);
    const kind = r.kind as TaxKind;
    return {
      id: r.id,
      businessId: r.businessId,
      kind,
      kindLabel: labelText(TAX_KIND_INFO[kind]?.label ?? 'Diğer'),
      period: r.period,
      periodLabel: periodText(periodLabel(kind, r.period)),
      title: r.title,
      dueDate: due,
      originalDueDate: dayOf(r.originalDueDate),
      /** s-finans: son gün neden kaydı (hafta sonu, resmî tatil, bayram); elle düzeltilmiş tarihte de görünür. */
      shiftReason: due > dayOf(r.originalDueDate) ? shiftReason(dayOf(r.originalDueDate), due) : null,
      status: r.status as 'OPEN' | 'DONE',
      state,
      daysLeft,
      amount: r.amount,
      paidAmount: r.paidAmount,
      note: r.note,
      doneByName: r.doneByName,
      doneAt: r.doneAt?.toISOString() ?? null,
      canManage,
    };
  }

  private async manageable(tx: Tx, access: Access, businessIds: string[]) {
    const m = new Map<string, boolean>();
    for (const b of businessIds) m.set(b, await coversAnyBranch(tx, access, b, ['FINANCE_MANAGE']));
    return m;
  }

  private async mustManage(tx: Tx, access: Access, businessId: string) {
    // Satır güvenliği altında başka hesabın işletmesi görünmez: önce varlığı denetlenir.
    if (!(await tx.business.findUnique({ where: { id: businessId }, select: { id: true } }))) throw new NotFoundException('İşletme bulunamadı.');
    if (!(await coversAnyBranch(tx, access, businessId, ['FINANCE_MANAGE']))) throw new ForbiddenException('Bu işletme yetki alanınızda değil.');
  }

  private async load(tx: Tx, access: Access, id: string) {
    const r = await tx.taxCalendarEntry.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Takvim kaydı bulunamadı.');
    await this.mustManage(tx, access, r.businessId);
    return r;
  }

  private async one(tx: Tx, access: Access, id: string) {
    const r = await tx.taxCalendarEntry.findUniqueOrThrow({ where: { id } });
    const { today } = await this.todayOf(tx, access, r.businessId);
    return this.view(r, today, true);
  }

  list(access: Access, q: TaxQueryDto) {
    requireAny(access, TREASURY_READERS);
    return this.db.run(access, async (tx) => {
      const { scope, today } = await this.todayOf(tx, access, q.businessId);
      const year = q.year ?? Number(today.slice(0, 4));
      const rows = await tx.taxCalendarEntry.findMany({
        where: { businessId: { in: scope.businessIds }, dueDate: { gte: dbDate(`${year}-01-01`), lte: dbDate(`${year}-12-31`) } },
        orderBy: [{ dueDate: 'asc' }, { kind: 'asc' }],
      });
      const m = await this.manageable(tx, access, scope.businessIds);
      const entries = rows.map((r) => this.view(r, today, !!m.get(r.businessId)));
      return {
        year,
        canManage: [...m.values()].some(Boolean),
        kinds: TAX_KINDS.map((k) => ({ kind: k, label: labelText(TAX_KIND_INFO[k].label), description: labelText(TAX_KIND_INFO[k].description) })),
        entries,
        summary: {
          overdue: entries.filter((e) => e.state === 'OVERDUE').length,
          soon: entries.filter((e) => e.state === 'SOON').length,
          open: entries.filter((e) => e.status === 'OPEN').length,
          done: entries.filter((e) => e.status === 'DONE').length,
        },
      };
    });
  }

  generate(access: Access, dto: GenerateTaxDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      await this.mustManage(tx, access, dto.businessId);
      const drafts = taxDrafts(dto.year, dto.kinds as TaxKind[]);
      const actor = await actorName(tx, access);
      const res = await tx.taxCalendarEntry.createMany({
        data: drafts.map((d) => ({
          accountId: access.accountId,
          businessId: dto.businessId,
          kind: d.kind,
          period: d.period,
          title: d.title,
          dueDate: dbDate(d.dueDate),
          originalDueDate: dbDate(d.originalDueDate),
          createdById: access.membershipId,
          createdByName: actor,
        })),
        skipDuplicates: true,
      });
      await audit(tx, access, { action: 'tax.calendar_generated', entityType: 'BUSINESS', entityId: dto.businessId, meta: { year: dto.year, kinds: dto.kinds, created: res.count, existing: drafts.length - res.count } });
      return { created: res.count, existing: drafts.length - res.count };
    });
  }

  create(access: Access, dto: CreateTaxDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      await this.mustManage(tx, access, dto.businessId);
      const actor = await actorName(tx, access);
      const title = clean(dto.title) as string;
      const row = await tx.taxCalendarEntry.create({
        data: {
          accountId: access.accountId,
          businessId: dto.businessId,
          kind: 'CUSTOM',
          // Özel kayıtta dönem tekil anahtardır: aynı başlık aynı güne iki kez yazılmaz.
          period: `${dto.dueDate}:${title.toLocaleLowerCase('tr-TR')}`.slice(0, 160),
          title,
          dueDate: dbDate(dto.dueDate),
          originalDueDate: dbDate(dto.dueDate),
          amount: dto.amount ?? null,
          note: clean(dto.note ?? null),
          createdById: access.membershipId,
          createdByName: actor,
        },
      }).catch((e: unknown) => {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Bu gün için aynı başlıkta bir kayıt zaten var.');
        throw e;
      });
      await audit(tx, access, { action: 'tax.entry_saved', entityType: 'TAX_ENTRY', entityId: row.id, meta: { title, dueDate: dto.dueDate, amount: dto.amount ?? null, created: true } });
      return this.one(tx, access, row.id);
    });
  }

  update(access: Access, id: string, dto: UpdateTaxDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      const data: Prisma.TaxCalendarEntryUpdateInput = {};
      if (dto.dueDate !== undefined) {
        data.dueDate = dbDate(dto.dueDate);
        // Elle değiştirilen günde hatırlatma yeniden kurulur.
        data.remindedDays = [];
      }
      if (dto.amount !== undefined) data.amount = dto.amount;
      if (dto.note !== undefined) data.note = clean(dto.note);
      await tx.taxCalendarEntry.update({ where: { id }, data });
      await audit(tx, access, { action: 'tax.entry_saved', entityType: 'TAX_ENTRY', entityId: id, meta: { title: r.title, changes: dto } });
      return this.one(tx, access, id);
    });
  }

  done(access: Access, id: string, dto: TaxDoneDto) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      if (r.status === 'DONE') throw new ConflictException('Kayıt zaten tamamlandı.');
      const actor = await actorName(tx, access);
      await tx.taxCalendarEntry.update({
        where: { id },
        data: { status: 'DONE', paidAmount: dto.paidAmount ?? null, ...(dto.note ? { note: clean(dto.note) } : {}), doneAt: this.now(), doneById: access.membershipId, doneByName: actor },
      });
      await audit(tx, access, { action: 'tax.entry_done', entityType: 'TAX_ENTRY', entityId: id, meta: { title: r.title, dueDate: dayOf(r.dueDate), paidAmount: dto.paidAmount ?? null } });
      return this.one(tx, access, id);
    });
  }

  reopen(access: Access, id: string, reason: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      if (r.status !== 'DONE') throw new ConflictException('Kayıt zaten açık.');
      await tx.taxCalendarEntry.update({ where: { id }, data: { status: 'OPEN', paidAmount: null, doneAt: null, doneById: null, doneByName: null } });
      await audit(tx, access, { action: 'tax.entry_reopened', entityType: 'TAX_ENTRY', entityId: id, meta: { title: r.title, reason: clean(reason) } });
      return this.one(tx, access, id);
    });
  }

  remove(access: Access, id: string) {
    requireAny(access, ['FINANCE_MANAGE']);
    return this.db.run(access, async (tx) => {
      const r = await this.load(tx, access, id);
      if (r.status !== 'OPEN') throw new ConflictException('Tamamlanan kayıt silinemez; önce yeniden açın.');
      await tx.taxCalendarEntry.delete({ where: { id } });
      await audit(tx, access, { action: 'tax.entry_deleted', entityType: 'TAX_ENTRY', entityId: id, meta: { title: r.title, dueDate: dayOf(r.dueDate) } });
    });
  }

  /** Telefon takvimine eklenebilen .ics dosyası (yalnız açık kayıtlar; tüm gün etkinliği, bir gün önce uyarı). */
  async ics(access: Access, q: TaxQueryDto, lang: Lang = 'tr') {
    const data = await this.list(access, q);
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    const stamp = this.now().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//isletmekontrol//vergi-takvimi//TR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(t(lang, 'Vergi takvimi {year}', { year: data.year }))}`];
    for (const e of data.entries.filter((x) => x.status === 'OPEN')) {
      const d = e.dueDate.replace(/-/g, '');
      const next = dayStr(new Date(dbDate(e.dueDate).getTime() + 86_400_000)).replace(/-/g, '');
      lines.push(
        'BEGIN:VEVENT',
        `UID:${e.id}@vergi-takvimi`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${d}`,
        `DTEND;VALUE=DATE:${next}`,
        `SUMMARY:${esc(e.title)}`,
        `DESCRIPTION:${esc([e.amount != null ? t(lang, 'Tahmini tutar: {amount}', { amount: tlText(e.amount) }) : '', e.note ?? ''].filter(Boolean).join('\n'))}`,
        'BEGIN:VALARM',
        'ACTION:DISPLAY',
        `DESCRIPTION:${esc(e.title)}`,
        'TRIGGER:-P1D',
        'END:VALARM',
        'END:VEVENT',
      );
    }
    lines.push('END:VCALENDAR');
    return { filename: `vergi-takvimi-${data.year}.ics`, body: lines.join('\r\n') + '\r\n', count: data.entries.length };
  }

  /** Hazine projeksiyonu için açık ve tutarı girilmiş kayıtlar. */
  async openWithAmount(tx: Tx, businessIds: string[], to: string) {
    return tx.taxCalendarEntry.findMany({ where: { businessId: { in: businessIds }, status: 'OPEN', amount: { gt: 0 }, dueDate: { lte: dbDate(to) } }, orderBy: { dueDate: 'asc' } });
  }

  /** Vadeye 3 ve 1 gün kala FINANCE_MANAGE yetkililerine bildirim. Her eşik bir kez gider. */
  async runReminders(): Promise<number> {
    const now = this.now();
    const ids = await this.db.run({}, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT finance_account_ids AS id FROM finance_account_ids()`));
    let sent = 0;
    for (const { id: accountId } of ids) {
      try {
        sent += await this.db.run({ accountId }, async (tx) => {
          if (!(await financeRuns(tx, accountId, now))) return 0;
          const branches = await allBranches(tx);
          if (!branches.length) return 0;
          const byBusiness = new Map(branches.map((b) => [b.businessId, b]));
          const horizon = dayStr(new Date(now.getTime() + 5 * 86_400_000));
          const rows = await tx.taxCalendarEntry.findMany({ where: { status: 'OPEN', dueDate: { lte: dbDate(horizon) }, businessId: { in: [...byBusiness.keys()] } } });
          let n = 0;
          for (const r of rows) {
            const branch = byBusiness.get(r.businessId)!;
            const today = businessToday(branch, now);
            const day = dueReminder(dayOf(r.dueDate), today, r.remindedDays);
            if (day == null) continue;
            // Aynı eşik iki sunucudan iki kez gitmesin: işaret koşullu yazılır.
            const marked = await tx.taxCalendarEntry.updateMany({ where: { id: r.id, NOT: { remindedDays: { has: day } } }, data: { remindedDays: { push: day } } });
            if (!marked.count) continue;
            const recipients = new Set<string>();
            for (const b of branches.filter((x) => x.businessId === r.businessId)) for (const m of await membersCoveringBranch(tx, accountId, 'FINANCE_MANAGE', b)) recipients.add(m);
            const left = Math.max(0, Math.round((dbDate(dayOf(r.dueDate)).getTime() - dbDate(today).getTime()) / 86_400_000));
            const due = dayOf(r.dueDate).split('-').reverse().join('.');
            await this.notifications.notifyLocalized(tx, accountId, {
              kind: 'FINANCE_TAX_DUE',
              title: (lang) => (left === 0 ? t(lang, 'Bugün son gün: {title}', { title: r.title }) : t(lang, '{days} gün kaldı: {title}', { days: left, title: r.title })),
              body: (lang) => (r.amount ? t(lang, 'Son gün {date}, tahmini tutar {amount}.', { date: due, amount: tlText(r.amount) }) : t(lang, 'Son gün {date}.', { date: due })),
              link: LINK,
              recipients: [...recipients],
            });
            n += 1;
          }
          return n;
        });
      } catch (e) {
        this.logger.error(`Vergi takvimi hatırlatması çalışmadı (${accountId}): ${(e as Error).message}`);
      }
    }
    return sent;
  }
}
