import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { addDays, zonedInstant } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { membersCoveringBranch } from '../notifications/recipients';
import { dayIn, parseDay } from '../workforce/dates';
import { branchFilter, loadBranch, branchTimeZone, visibility, workplacesOf, worksAt } from '../workforce/workplace';
import {
  allowedBusinessDates,
  CountExpectation,
  CountItemKind,
  defaultExpectation,
  evaluate,
  EXPECTATION_LABEL,
  expectationAllowed,
  MAX_REPORT_DAYS,
  MAX_TEMPLATES_PER_BUSINESS,
  NO_EXPECTED_TEXT,
  normalizeMatch,
  summarize,
  toKurus,
  toTl,
} from './counts';
import {
  CountReportQueryDto,
  CountTemplateItemDto,
  CountTemplateQueryDto,
  CreateCountTemplateDto,
  SubmitCountDto,
  UpdateCountTemplateDto,
  VoidCountDto,
} from './counts.dto';
import { tmsg } from '../i18n/msg';
import { countVarianceNotice } from '../stock/stock-notices';
import { labelText } from '../i18n/label-text';

const DAY_MS = 86_400_000;
/** Önceki sayım bu kadar geriye kadar aranır (gün). */
const PREVIOUS_LOOKBACK_DAYS = 120;

const num = (v: Prisma.Decimal | number | null | undefined): number | null => (v === null || v === undefined ? null : Number(v));
const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
const dateStr = (d: Date) => d.toISOString().slice(0, 10);

type TemplateRow = Prisma.CountTemplateGetPayload<{ include: { items: true; branch: { select: { name: true } }; business: { select: { name: true } } } }>;
type ItemRow = TemplateRow['items'][number];
type SessionRow = Prisma.CountSessionGetPayload<{
  include: { entries: true; branch: { select: { name: true; timezone: true; business: { select: { name: true; timezone: true } } } } };
}>;
type EntryRow = SessionRow['entries'][number];

const SESSION_INCLUDE = {
  entries: true,
  branch: { select: { name: true, timezone: true, business: { select: { name: true, timezone: true } } } },
} satisfies Prisma.CountSessionInclude;

const TEMPLATE_INCLUDE = {
  items: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }] },
  branch: { select: { name: true } },
  business: { select: { name: true } },
} satisfies Prisma.CountTemplateInclude;

/** Kalemin personele görünen hali: beklenen hesabına dair hiçbir şey yok. */
function staffItemView(i: { id: string; kind: CountItemKind; name: string; unit: string | null }) {
  return { id: i.id, kind: i.kind, name: i.name, unit: i.unit };
}

/** Kalemin yöneticiye görünen hali (tutarlar TL). */
function itemView(i: ItemRow) {
  return {
    id: i.id,
    kind: i.kind,
    name: i.name,
    unit: i.unit,
    expectation: i.expectation,
    expectationLabel: labelText(EXPECTATION_LABEL[i.kind][i.expectation]) ?? '',
    productMatch: i.productMatch,
    openingAmount: i.openingAmount === null ? null : toTl(i.openingAmount),
    tolerance: i.tolerance === null ? null : i.kind === 'CASH' ? toTl(Number(i.tolerance)) : Number(i.tolerance),
  };
}

interface SalesWindow {
  from: Date;
  to: Date;
}

interface EntryEval {
  previousCounted: number | null;
  previousAt: Date | null;
  window: SalesWindow | null;
  sales: number | null;
  receipts: number | null;
  missingPayment: number | null;
}

/**
 * Gün sonu kör sayım (33. aşama).
 *
 * Personel (COUNT_SUBMIT, kendi çalıştığı şubelerde) şablondaki kalemleri
 * sayar ve girer; beklenen değeri ve farkı hiçbir uçta görmez. Yönetici
 * (COUNT_MANAGE) şablonları tanımlar, sayımları farklarıyla görür ve bir
 * sayımı geçersiz sayabilir (aynı gün yeniden sayılır).
 *
 * Beklenen değer okunurken hesaplanır: satış verisi sayımdan sonra gelse
 * (ör. ertesi gün dosyayla) fark kendiliğinden düzelir. Kalemin ayarları
 * sayım anında sayılan değerle birlikte yazılır; şablon sonradan değişse de
 * geçmiş sayımın hesabı değişmez.
 */
@Injectable()
export class CountsService {
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ---------------------------------------------------------------------------
  // Personel
  // ---------------------------------------------------------------------------

  /** Kişinin sayım girebileceği şubeler, şablonlar ve bugün/dün girilen sayımlar. */
  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      if (wp.branches.length === 0) return { branches: [] };
      const businessIds = [...new Set(wp.branches.map((b) => b.businessId))];
      const templates = await tx.countTemplate.findMany({
        where: { archivedAt: null, businessId: { in: businessIds } },
        include: { items: { where: { archivedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] } },
        orderBy: { createdAt: 'asc' },
      });
      const now = this.now();
      const todays = new Map(wp.branches.map((b) => [b.id, dayIn(now, b.timezone)]));
      const oldest = [...todays.values()].sort()[0];
      const sessions = await tx.countSession.findMany({
        where: {
          status: 'ACTIVE',
          branchId: { in: wp.branches.map((b) => b.id) },
          templateId: { in: templates.map((t) => t.id) },
          businessDate: { gte: parseDay(addDays(oldest, -1))! },
        },
        select: { id: true, templateId: true, branchId: true, businessDate: true, submittedAt: true, countedById: true, countedByName: true },
      });
      return {
        branches: wp.branches
          .map((b) => {
            const today = todays.get(b.id)!;
            const dates = allowedBusinessDates(today);
            return {
              id: b.id,
              name: b.name,
              businessId: b.businessId,
              businessName: b.businessName,
              today,
              dates,
              templates: templates
                .filter((t) => t.businessId === b.businessId && (!t.branchId || t.branchId === b.id) && t.items.length > 0)
                .map((t) => ({
                  id: t.id,
                  name: t.name,
                  items: t.items.map(staffItemView),
                  counts: sessions
                    .filter((s) => s.templateId === t.id && s.branchId === b.id && dates.includes(dateStr(s.businessDate)))
                    .map((s) => ({
                      id: s.id,
                      businessDate: dateStr(s.businessDate),
                      submittedAt: s.submittedAt,
                      countedByName: s.countedByName,
                      mine: s.countedById === access.membershipId,
                    })),
                })),
            };
          })
          .filter((b) => b.templates.length > 0),
      };
    });
  }

  /** Kör sayımı kaydeder. Yanıtta beklenen değer ya da fark yoktur. */
  async submit(access: Access, dto: SubmitCountDto) {
    return this.db.run(access, async (tx) => {
      const wp = await workplacesOf(tx, access.membershipId);
      if (!worksAt(wp, dto.branchId)) throw new ForbiddenException('Bu şubede sayım giremezsiniz.');
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      const template = await tx.countTemplate.findUnique({
        where: { id: dto.templateId },
        include: { items: { where: { archivedAt: null } } },
      });
      if (!template || template.archivedAt || template.businessId !== branch.businessId || (template.branchId && template.branchId !== branch.id)) {
        throw new NotFoundException('Sayım şablonu bulunamadı.');
      }
      const tz = branchTimeZone(branch);
      const now = this.now();
      const today = dayIn(now, tz);
      const businessDate = dto.businessDate ?? today;
      if (!allowedBusinessDates(today).includes(businessDate)) {
        throw new BadRequestException('Sayım yalnızca bugün ya da dün için girilebilir.');
      }
      const byId = new Map(template.items.map((i) => [i.id, i]));
      const seen = new Set<string>();
      for (const e of dto.entries) {
        const item = byId.get(e.itemId);
        if (!item) throw new BadRequestException('Şablonda olmayan bir kalem gönderildi. Sayfayı yenileyip tekrar deneyin.');
        if (seen.has(e.itemId)) throw new BadRequestException(tmsg('"{ad}" iki kez gönderildi.', { ad: item.name }));
        seen.add(e.itemId);
        if (item.kind === 'CASH' && e.received !== undefined && e.received !== null) {
          throw new BadRequestException(tmsg('"{ad}" nakit kalemi: gelen miktar girilmez.', { ad: item.name }));
        }
        if (item.kind === 'ITEM' && e.cashOuts?.length) {
          throw new BadRequestException(tmsg('"{ad}" ürün kalemi: kasadan çıkan girilmez.', { ad: item.name }));
        }
        if (item.kind === 'CASH' && Math.round(e.counted * 100) !== e.counted * 100 && Math.abs(Math.round(e.counted * 100) - e.counted * 100) > 1e-6) {
          throw new BadRequestException(tmsg('"{ad}": tutar en fazla iki ondalık olmalı.', { ad: item.name }));
        }
      }
      const missing = template.items.filter((i) => !seen.has(i.id));
      if (missing.length) {
        throw new BadRequestException(tmsg('Bütün kalemleri sayın. Eksik: {liste}.', { liste: missing.map((m) => m.name).join(', ') }));
      }
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, include: { user: { select: { fullName: true } } } });
      let session;
      try {
        session = await tx.countSession.create({
          data: {
            accountId: access.accountId,
            businessId: branch.businessId,
            branchId: branch.id,
            templateId: template.id,
            templateName: template.name,
            businessDate: parseDay(businessDate)!,
            countedById: access.membershipId,
            countedByName: me?.user.fullName ?? '',
            submittedAt: now,
            note: dto.note?.trim() || null,
          },
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw new ConflictException('Bu şubenin bu güne ait sayımı zaten girildi.');
        throw e;
      }
      await tx.countEntry.createMany({
        data: dto.entries.map((e) => {
          const item = byId.get(e.itemId)!;
          const cashOuts = item.kind === 'CASH' ? (e.cashOuts ?? []).map((c) => ({ amount: toKurus(c.amount), note: c.note.trim() })) : [];
          return {
            accountId: access.accountId,
            sessionId: session.id,
            itemId: item.id,
            kind: item.kind,
            name: item.name,
            unit: item.unit,
            sortOrder: item.sortOrder,
            expectation: item.expectation,
            productMatch: item.productMatch,
            openingAmount: item.openingAmount,
            tolerance: item.tolerance,
            countedQty: item.kind === 'ITEM' ? new Prisma.Decimal(e.counted) : null,
            countedAmount: item.kind === 'CASH' ? toKurus(e.counted) : null,
            receivedQty: item.kind === 'ITEM' && e.received !== undefined && e.received !== null ? new Prisma.Decimal(e.received) : null,
            cashOutTotal: cashOuts.reduce((a, c) => a + c.amount, 0),
            cashOuts,
          };
        }),
      });
      await audit(tx, access, {
        action: 'count.submitted',
        entityType: 'CountSession',
        entityId: session.id,
        meta: { branch: branch.name, template: template.name, businessDate },
      });
      // Fark çıkarsa yöneticilere haber ver (sayan kişiye değil).
      const full = await tx.countSession.findUniqueOrThrow({ where: { id: session.id }, include: SESSION_INCLUDE });
      const [view] = await this.evaluateSessions(tx, access.moduleEnabled('SALES'), [full]);
      const flagged = view.entries.filter((e) => e.flagged);
      if (flagged.length) {
        const recipients = await membersCoveringBranch(tx, access.accountId, 'COUNT_MANAGE', { id: branch.id, businessId: branch.businessId });
        const diffs = flagged.map((e) => `${e.name} ${formatDiff(e.kind, e.difference!, e.unit)}`).join(', ');
        await this.notifications.notifyLocalized(tx, access.accountId, {
          kind: 'COUNT_VARIANCE',
          title: (lang) => countVarianceNotice(lang, { branch: branch.name, template: template.name, day: businessDate, diffs }).title,
          body: (lang) => countVarianceNotice(lang, { branch: branch.name, template: template.name, day: businessDate, diffs }).body,
          link: `/panel/sayim?sayim=${session.id}`,
          entityType: 'COUNT_SESSION',
          entityId: session.id,
          branchId: branch.id,
          recipients,
          exclude: access.membershipId,
        });
      }
      return { id: session.id, businessDate, submittedAt: session.submittedAt, items: dto.entries.length };
    });
  }

  // ---------------------------------------------------------------------------
  // Yönetici: şablonlar
  // ---------------------------------------------------------------------------

  async templates(access: Access, q: CountTemplateQueryDto) {
    return this.db.run(access, async (tx) => {
      const where = access.branchWhere('COUNT_MANAGE');
      if (!where) return [];
      // Yönetilen şubeler: şubeye özel şablonlar ve bu şubelerin işletmesindeki genel şablonlar görünür.
      const branches = await tx.branch.findMany({ where: { ...where, archivedAt: null }, select: { id: true, businessId: true } });
      const branchIds = new Set(branches.map((b) => b.id));
      const businessIds = new Set(branches.map((b) => b.businessId));
      const rows = await tx.countTemplate.findMany({
        where: { archivedAt: null, ...(q.businessId ? { businessId: q.businessId } : {}) },
        include: TEMPLATE_INCLUDE,
        orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }],
      });
      return rows
        .filter((t) => (t.branchId ? branchIds.has(t.branchId) : businessIds.has(t.businessId) || access.coversBusiness('COUNT_MANAGE', t.businessId)))
        .map((t) => this.templateView(access, t));
    });
  }

  async createTemplate(access: Access, dto: CreateCountTemplateDto) {
    return this.db.run(access, async (tx) => {
      const business = await tx.business.findUnique({ where: { id: dto.businessId } });
      if (!business || business.archivedAt) throw new NotFoundException('İşletme bulunamadı.');
      await this.assertCanEdit(tx, access, business.id, dto.branchId ?? null);
      const count = await tx.countTemplate.count({ where: { businessId: business.id, archivedAt: null } });
      if (count >= MAX_TEMPLATES_PER_BUSINESS) {
        throw new BadRequestException(tmsg('Bir işletmede en fazla {sayi} sayım şablonu olabilir.', { sayi: MAX_TEMPLATES_PER_BUSINESS }));
      }
      const items = dto.items.map((i, idx) => this.itemData(i, idx));
      const created = await tx.countTemplate.create({
        data: {
          accountId: access.accountId,
          businessId: business.id,
          branchId: dto.branchId ?? null,
          name: dto.name.trim(),
          createdById: access.userId,
        },
      });
      await tx.countTemplateItem.createMany({ data: items.map((i) => ({ ...i, accountId: access.accountId, templateId: created.id })) });
      const row = await tx.countTemplate.findUniqueOrThrow({ where: { id: created.id }, include: TEMPLATE_INCLUDE });
      await audit(tx, access, {
        action: 'count_template.created',
        entityType: 'CountTemplate',
        entityId: row.id,
        meta: { name: row.name, items: items.length },
      });
      return this.templateView(access, row);
    });
  }

  async updateTemplate(access: Access, id: string, dto: UpdateCountTemplateDto) {
    return this.db.run(access, async (tx) => {
      const current = await tx.countTemplate.findUnique({ where: { id }, include: { items: { where: { archivedAt: null } } } });
      if (!current || current.archivedAt) throw new NotFoundException('Sayım şablonu bulunamadı.');
      await this.assertCanEdit(tx, access, current.businessId, current.branchId);
      const branchId = dto.branchId === undefined ? current.branchId : dto.branchId;
      if (branchId !== current.branchId) await this.assertCanEdit(tx, access, current.businessId, branchId);
      await tx.countTemplate.update({
        where: { id },
        data: { name: dto.name?.trim() ?? current.name, branchId },
      });
      if (dto.items) {
        const existing = new Map(current.items.map((i) => [i.id, i]));
        const keep = new Set<string>();
        for (const [idx, item] of dto.items.entries()) {
          const data = this.itemData(item, idx);
          if (item.id) {
            const prev = existing.get(item.id);
            if (!prev) throw new BadRequestException('Şablonda olmayan bir kalem güncellenmek istendi.');
            if (prev.kind !== data.kind) {
              throw new BadRequestException(tmsg('"{ad}": kalemin türü değiştirilemez. Kaldırıp yenisini ekleyin.', { ad: prev.name }));
            }
            if (keep.has(item.id)) throw new BadRequestException(tmsg('"{ad}" iki kez gönderildi.', { ad: prev.name }));
            keep.add(item.id);
            await tx.countTemplateItem.update({ where: { id: item.id }, data });
          } else {
            await tx.countTemplateItem.create({ data: { ...data, accountId: access.accountId, templateId: id } });
          }
        }
        const removed = current.items.filter((i) => !keep.has(i.id)).map((i) => i.id);
        if (removed.length) {
          await tx.countTemplateItem.updateMany({ where: { id: { in: removed } }, data: { archivedAt: this.now() } });
        }
      }
      const row = await tx.countTemplate.findUniqueOrThrow({ where: { id }, include: TEMPLATE_INCLUDE });
      await audit(tx, access, { action: 'count_template.updated', entityType: 'CountTemplate', entityId: id, meta: { name: row.name } });
      return this.templateView(access, row);
    });
  }

  async archiveTemplate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = await tx.countTemplate.findUnique({ where: { id } });
      if (!current || current.archivedAt) throw new NotFoundException('Sayım şablonu bulunamadı.');
      await this.assertCanEdit(tx, access, current.businessId, current.branchId);
      await tx.countTemplate.update({ where: { id }, data: { archivedAt: this.now() } });
      await audit(tx, access, { action: 'count_template.archived', entityType: 'CountTemplate', entityId: id, meta: { name: current.name } });
    });
  }

  private itemData(i: CountTemplateItemDto, idx: number) {
    const kind = i.kind;
    const expectation: CountExpectation = i.expectation ?? defaultExpectation(kind);
    if (!expectationAllowed(kind, expectation)) {
      throw new BadRequestException(tmsg('"{ad}": nakit kalemde beklenen yalnızca satıştan hesaplanabilir.', { ad: i.name }));
    }
    const productMatch = kind === 'ITEM' && expectation === 'SALES' ? normalizeMatch(i.productMatch) : [];
    if (kind === 'ITEM' && expectation === 'SALES' && productMatch.length === 0) {
      throw new BadRequestException(tmsg('"{ad}": satıştan beklenen için satıştaki ürün adını ya da kodunu yazın.', { ad: i.name }));
    }
    const tolerance = i.tolerance === undefined || i.tolerance === null ? null : kind === 'CASH' ? toKurus(i.tolerance) : i.tolerance;
    return {
      kind,
      name: i.name.trim(),
      unit: kind === 'ITEM' ? i.unit?.trim() || null : null,
      sortOrder: idx,
      expectation,
      productMatch,
      openingAmount: kind === 'CASH' && i.openingAmount !== undefined && i.openingAmount !== null ? toKurus(i.openingAmount) : null,
      tolerance: tolerance === null ? null : new Prisma.Decimal(tolerance),
    };
  }

  /** İşletme geneli şablonu işletmeyi kapsayan, şubeye özel şablonu şubeyi kapsayan yönetir. */
  private async assertCanEdit(tx: Tx, access: Access, businessId: string, branchId: string | null) {
    if (!branchId) {
      if (!access.coversBusiness('COUNT_MANAGE', businessId)) {
        throw new ForbiddenException('İşletmenin bütün şubeleri için şablonu yalnızca işletmeyi yöneten tanımlar. Bir şube seçin.');
      }
      return;
    }
    const branch = await tx.branch.findUnique({ where: { id: branchId } });
    if (!branch || branch.archivedAt || branch.businessId !== businessId) throw new BadRequestException('Şube bu işletmeye ait değil.');
    if (!access.coversBranch('COUNT_MANAGE', branch)) throw new ForbiddenException('Bu şubenin sayım şablonunu yönetemezsiniz.');
  }

  private templateView(access: Access, t: TemplateRow) {
    const canEdit = t.branchId
      ? access.coversBranch('COUNT_MANAGE', { id: t.branchId, businessId: t.businessId })
      : access.coversBusiness('COUNT_MANAGE', t.businessId);
    return {
      id: t.id,
      businessId: t.businessId,
      businessName: t.business.name,
      branchId: t.branchId,
      branchName: t.branch?.name ?? null,
      name: t.name,
      canEdit,
      items: t.items.map(itemView),
      updatedAt: t.updatedAt,
    };
  }

  // ---------------------------------------------------------------------------
  // Yönetici: sayımlar ve farklar
  // ---------------------------------------------------------------------------

  async report(access: Access, q: CountReportQueryDto) {
    return this.db.run(access, async (tx) => {
      const today = dayIn(this.now(), 'Europe/Istanbul');
      const to = q.to ?? today;
      const from = q.from ?? addDays(to, -6);
      const fromD = parseDay(from);
      const toD = parseDay(to);
      if (!fromD || !toD) throw new BadRequestException('Tarih geçersiz.');
      if (toD < fromD) throw new BadRequestException('Bitiş, başlangıçtan önce olamaz.');
      if ((toD.getTime() - fromD.getTime()) / DAY_MS + 1 > MAX_REPORT_DAYS) {
        throw new BadRequestException(tmsg('Tarih aralığı en fazla {sayi} gün olabilir.', { sayi: MAX_REPORT_DAYS }));
      }
      const vis = await visibility(tx, access, 'COUNT_MANAGE');
      const filter = branchFilter(vis);
      const salesModuleOn = access.moduleEnabled('SALES');
      const empty = { from, to, salesModuleOn, sessions: [], totals: { sessions: 0, flaggedSessions: 0, flaggedItems: 0, cashDifference: null } };
      if (!filter) return empty;
      const rows = await tx.countSession.findMany({
        where: {
          // Süzgeçler yetki kapsamıyla kesişir; istenen şube ya da işletme kapsamı genişletmez.
          AND: [filter, q.businessId ? { businessId: q.businessId } : {}, q.branchId ? { branchId: q.branchId } : {}],
          ...(q.templateId ? { templateId: q.templateId } : {}),
          ...(q.includeVoided === 'true' ? {} : { status: 'ACTIVE' as const }),
          businessDate: { gte: fromD, lte: toD },
        },
        include: SESSION_INCLUDE,
        orderBy: [{ businessDate: 'desc' }, { submittedAt: 'desc' }],
        take: 2000,
      });
      let sessions = await this.evaluateSessions(tx, salesModuleOn, rows);
      if (q.flagged === 'true') sessions = sessions.filter((s) => s.summary.flagged > 0);
      const cash = sessions.filter((s) => s.status === 'ACTIVE' && s.summary.cashDifference !== null);
      return {
        from,
        to,
        salesModuleOn,
        sessions,
        totals: {
          sessions: sessions.filter((s) => s.status === 'ACTIVE').length,
          flaggedSessions: sessions.filter((s) => s.status === 'ACTIVE' && s.summary.flagged > 0).length,
          flaggedItems: sessions.filter((s) => s.status === 'ACTIVE').reduce((a, s) => a + s.summary.flagged, 0),
          cashDifference: cash.length ? cash.reduce((a, s) => a + s.summary.cashDifference!, 0) : null,
        },
      };
    });
  }

  async detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const row = await tx.countSession.findUnique({ where: { id }, include: SESSION_INCLUDE });
      if (!row || !access.coversBranch('COUNT_MANAGE', { id: row.branchId, businessId: row.businessId })) {
        throw new NotFoundException('Sayım bulunamadı.');
      }
      const [view] = await this.evaluateSessions(tx, access.moduleEnabled('SALES'), [row]);
      return view;
    });
  }

  /** Sayımı geçersiz sayar; aynı gün için yeniden sayım girilebilir. */
  async void(access: Access, id: string, dto: VoidCountDto) {
    return this.db.run(access, async (tx) => {
      const row = await tx.countSession.findUnique({ where: { id }, include: { branch: { select: { name: true } } } });
      if (!row || !access.coversBranch('COUNT_MANAGE', { id: row.branchId, businessId: row.businessId })) {
        throw new NotFoundException('Sayım bulunamadı.');
      }
      if (row.status === 'VOIDED') throw new ConflictException('Bu sayım zaten geçersiz sayıldı.');
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, include: { user: { select: { fullName: true } } } });
      await tx.countSession.update({
        where: { id },
        data: { status: 'VOIDED', voidedAt: this.now(), voidedById: access.membershipId, voidedByName: me?.user.fullName ?? '', voidReason: dto.reason.trim() },
      });
      await audit(tx, access, {
        action: 'count.voided',
        entityType: 'CountSession',
        entityId: id,
        meta: { branch: row.branch.name, template: row.templateName, businessDate: dateStr(row.businessDate), reason: dto.reason.trim() },
      });
      const full = await tx.countSession.findUniqueOrThrow({ where: { id }, include: SESSION_INCLUDE });
      const [view] = await this.evaluateSessions(tx, access.moduleEnabled('SALES'), [full]);
      return view;
    });
  }

  // ---------------------------------------------------------------------------
  // Beklenen değer
  // ---------------------------------------------------------------------------

  /**
   * Sayımların beklenen değerini, farkını ve işaretini hesaplar.
   *
   * - Önceki sayım: aynı kalemin aynı şubedeki, bu sayımdan önce girilmiş en
   *   son geçerli sayımı.
   * - Nakit satış penceresi: önceki iş gününün ya da bu günün sayımından
   *   sonrası; öyle bir sayım yoksa iş gününün başı. Bitiş: sayımın girildiği an.
   * - Ürün satış penceresi: önceki sayımdan bu sayıma.
   */
  private async evaluateSessions(tx: Tx, salesModuleOn: boolean, sessions: SessionRow[]) {
    const evals = new Map<string, EntryEval>();
    if (sessions.length) {
      const itemIds = [...new Set(sessions.flatMap((s) => s.entries.map((e) => e.itemId)))];
      const branchIds = [...new Set(sessions.map((s) => s.branchId))];
      const minAt = new Date(Math.min(...sessions.map((s) => s.submittedAt.getTime())) - PREVIOUS_LOOKBACK_DAYS * DAY_MS);
      const maxAt = new Date(Math.max(...sessions.map((s) => s.submittedAt.getTime())));
      const history = itemIds.length
        ? await tx.countEntry.findMany({
            where: {
              itemId: { in: itemIds },
              session: { status: 'ACTIVE', branchId: { in: branchIds }, submittedAt: { gte: minAt, lt: maxAt } },
            },
            select: { itemId: true, countedQty: true, countedAmount: true, session: { select: { branchId: true, submittedAt: true } } },
          })
        : [];
      const byKey = new Map<string, { at: Date; value: number }[]>();
      for (const h of history) {
        const key = `${h.session.branchId}:${h.itemId}`;
        const list = byKey.get(key) ?? [];
        list.push({ at: h.session.submittedAt, value: h.countedAmount ?? num(h.countedQty) ?? 0 });
        byKey.set(key, list);
      }
      for (const list of byKey.values()) list.sort((a, b) => b.at.getTime() - a.at.getTime());

      const cashWindows: { key: string; branchId: string; w: SalesWindow }[] = [];
      const itemWindows: { key: string; branchId: string; w: SalesWindow; match: string[] }[] = [];
      for (const s of sessions) {
        const tz = s.branch.timezone ?? s.branch.business.timezone;
        const day = dateStr(s.businessDate);
        for (const e of s.entries) {
          const prev = (byKey.get(`${s.branchId}:${e.itemId}`) ?? []).find((h) => h.at < s.submittedAt) ?? null;
          const ev: EntryEval = { previousCounted: prev?.value ?? null, previousAt: prev?.at ?? null, window: null, sales: null, receipts: null, missingPayment: null };
          if (salesModuleOn && e.expectation === 'SALES') {
            if (e.kind === 'CASH') {
              const dayStart = zonedInstant(day, 0, tz);
              const prevDayStart = zonedInstant(addDays(day, -1), 0, tz);
              const from = prev && prev.at >= prevDayStart ? prev.at : dayStart;
              ev.window = { from: from < s.submittedAt ? from : s.submittedAt, to: s.submittedAt };
              cashWindows.push({ key: e.id, branchId: s.branchId, w: ev.window });
            } else if (prev && e.productMatch.length) {
              ev.window = { from: prev.at, to: s.submittedAt };
              itemWindows.push({ key: e.id, branchId: s.branchId, w: ev.window, match: e.productMatch });
            }
          }
          evals.set(e.id, ev);
        }
      }
      for (const r of await this.cashSales(tx, cashWindows)) {
        const ev = evals.get(r.key)!;
        ev.sales = r.amount;
        ev.receipts = r.receipts;
        ev.missingPayment = r.missing;
      }
      for (const r of await this.itemSales(tx, itemWindows)) {
        const ev = evals.get(r.key)!;
        ev.sales = r.qty;
        ev.receipts = r.receipts;
      }
      for (const w of [...cashWindows, ...itemWindows]) {
        const ev = evals.get(w.key)!;
        if (ev.sales === null) {
          ev.sales = 0;
          ev.receipts = 0;
          if (cashWindows.some((c) => c.key === w.key)) ev.missingPayment = 0;
        }
      }
    }
    return sessions.map((s) => {
      const entries = [...s.entries]
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'tr'))
        .map((e) => this.entryView(e, evals.get(e.id)!, salesModuleOn));
      return {
        id: s.id,
        businessId: s.businessId,
        businessName: s.branch.business.name,
        branchId: s.branchId,
        branchName: s.branch.name,
        templateId: s.templateId,
        templateName: s.templateName,
        businessDate: dateStr(s.businessDate),
        countedBy: { id: s.countedById, name: s.countedByName },
        submittedAt: s.submittedAt,
        note: s.note,
        status: s.status,
        voided: s.status === 'VOIDED' ? { at: s.voidedAt, byName: s.voidedByName, reason: s.voidReason } : null,
        entries,
        summary: (() => {
          const sum = summarize(entries.map((e) => ({ kind: e.kind, difference: e.kind === 'CASH' && e.difference !== null ? toKurus(e.difference) : e.difference, flagged: e.flagged })));
          return { ...sum, cashDifference: sum.cashDifference === null ? null : toTl(sum.cashDifference) };
        })(),
      };
    });
  }

  private entryView(e: EntryRow, ev: EntryEval, salesModuleOn: boolean) {
    const counted = e.kind === 'CASH' ? e.countedAmount ?? 0 : num(e.countedQty) ?? 0;
    const tolerance = num(e.tolerance);
    const r = evaluate(
      {
        kind: e.kind,
        expectation: e.expectation,
        openingAmount: e.openingAmount,
        productMatch: e.productMatch,
        tolerance,
        counted,
        received: num(e.receivedQty),
        cashOutTotal: e.cashOutTotal,
      },
      { salesModuleOn, previousCounted: ev.previousCounted, sales: ev.sales },
    );
    const money = (v: number | null) => (v === null ? null : toTl(v));
    const cash = e.kind === 'CASH';
    const cashOuts = Array.isArray(e.cashOuts) ? (e.cashOuts as { amount: number; note: string }[]) : [];
    return {
      id: e.id,
      itemId: e.itemId,
      kind: e.kind,
      name: e.name,
      unit: e.unit,
      expectation: e.expectation,
      counted: cash ? toTl(counted) : counted,
      received: num(e.receivedQty),
      openingAmount: money(e.openingAmount),
      cashOutTotal: cash ? toTl(e.cashOutTotal) : null,
      cashOuts: cashOuts.map((c) => ({ amount: toTl(c.amount), note: c.note })),
      previous: ev.previousCounted === null ? null : { value: cash ? toTl(ev.previousCounted) : ev.previousCounted, at: ev.previousAt },
      sales:
        ev.window && ev.sales !== null
          ? {
              from: ev.window.from,
              to: ev.window.to,
              value: cash ? toTl(ev.sales) : ev.sales,
              receipts: ev.receipts ?? 0,
              missingPayment: ev.missingPayment,
            }
          : null,
      expected: r.expected === null ? null : cash ? toTl(r.expected) : r.expected,
      difference: r.difference === null ? null : cash ? toTl(r.difference) : r.difference,
      tolerance: tolerance === null ? null : cash ? toTl(tolerance) : tolerance,
      flagged: r.flagged,
      reason: r.reason,
      reasonText: r.reason ? NO_EXPECTED_TEXT[r.reason] : null,
    };
  }

  private windowsSql(rows: { key: string; branchId: string; w: SalesWindow }[]) {
    return Prisma.join(
      rows.map(
        (r) =>
          Prisma.sql`(${r.key}::text, ${r.branchId}::uuid, (${r.w.from.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${r.w.to.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`,
      ),
    );
  }

  /** Pencerelerdeki net nakit tahsilat (kuruş), fiş sayısı ve ödeme bilgisi olmayan fiş sayısı. */
  private async cashSales(tx: Tx, rows: { key: string; branchId: string; w: SalesWindow }[]) {
    if (!rows.length) return [];
    const res = await tx.$queryRaw<{ key: string; amount: number; receipts: number; missing: number }[]>(Prisma.sql`
      SELECT w.k AS key,
        COALESCE(SUM(c.amount), 0)::float8 AS amount,
        COUNT(s.id)::int AS receipts,
        COUNT(s.id) FILTER (WHERE NOT EXISTS (SELECT 1 FROM sale_payments p2 WHERE p2.sale_id = s.id))::int AS missing
      FROM (VALUES ${this.windowsSql(rows)}) AS w(k, branch_id, s_from, s_to)
      JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.s_from AND s.sold_at < w.s_to AND s.status = 'COMPLETED'
      LEFT JOIN LATERAL (
        SELECT SUM(CASE WHEN s.type = 'RETURN' THEN -p.amount ELSE p.amount END) AS amount
        FROM sale_payments p WHERE p.sale_id = s.id AND p.method = 'CASH'
      ) c ON true
      GROUP BY w.k`);
    return res.map((r) => ({ key: r.key, amount: Math.round(Number(r.amount)), receipts: Number(r.receipts), missing: Number(r.missing) }));
  }

  /** Pencerelerde eşleşen ürünlerin net satılan miktarı (iadeler düşülür; 1,5 porsiyon 1,5 sayılır). */
  private async itemSales(tx: Tx, rows: { key: string; branchId: string; w: SalesWindow; match: string[] }[]) {
    if (!rows.length) return [];
    const values = Prisma.join(
      rows.map(
        (r) =>
          Prisma.sql`(${r.key}::text, ${r.branchId}::uuid, (${r.w.from.toISOString()}::timestamptz AT TIME ZONE 'UTC'), (${r.w.to.toISOString()}::timestamptz AT TIME ZONE 'UTC'), ${r.match.map((m) => m.toLowerCase())}::text[])`,
      ),
    );
    const res = await tx.$queryRaw<{ key: string; qty: number; receipts: number }[]>(Prisma.sql`
      SELECT w.k AS key,
        COALESCE(SUM((CASE WHEN s.type = 'RETURN' THEN -i.quantity ELSE i.quantity END) * COALESCE(i.portion_milli, 1000) / 1000), 0)::float8 AS qty,
        COUNT(DISTINCT s.id)::int AS receipts
      FROM (VALUES ${values}) AS w(k, branch_id, s_from, s_to, m)
      JOIN sales s ON s.branch_id = w.branch_id AND s.sold_at >= w.s_from AND s.sold_at < w.s_to AND s.status = 'COMPLETED'
      JOIN sale_items i ON i.sale_id = s.id
        AND (lower(i.name) = ANY(w.m) OR lower(COALESCE(i.product_code, '')) = ANY(w.m))
      GROUP BY w.k`);
    return res.map((r) => ({ key: r.key, qty: Math.round(Number(r.qty) * 1000) / 1000, receipts: Number(r.receipts) }));
  }
}

function formatDiff(kind: CountItemKind, diff: number, unit: string | null): string {
  const sign = diff > 0 ? '+' : diff < 0 ? '−' : '';
  const abs = Math.abs(diff);
  if (kind === 'CASH') return `${sign}${abs.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
  return `${sign}${abs.toLocaleString('tr-TR', { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ''}`;
}
