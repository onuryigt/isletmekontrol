import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { changeRows, rowsOf } from '../audit/changes';
import { PrismaService, Tx } from '../db/prisma.service';
import { foldTr, trContains } from '../db/tr-search';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { coversPerson } from '../workforce/workplace';
import { cleanText as clean } from './training';

const cleanText = (raw: string | null | undefined, max = 2000): string => clean(raw, max);
import {
  acceptOutcome,
  attendanceOf,
  checkInCode,
  checkInOpen,
  feedbackSummary,
  hasRoom,
  holdsSeat,
  NEED_PRIORITY_LABEL,
  NEED_STATUS_LABEL,
  needStatusAfterLink,
  needSummary,
  normalizeCode,
  promotions,
  REMINDER_LEAD_MS,
  REMINDER_RSVPS,
  reminderDue,
  RSVP_LABEL,
  Rsvp,
  sessionIcs,
} from './training-sessions';
import {
  CancelSessionDto,
  CreateNeedDto,
  CreateSessionDto,
  FeedbackDto,
  InviteDto,
  MyNeedDto,
  NeedListQueryDto,
  PanelCheckInDto,
  RespondDto,
  SessionListQueryDto,
  UpdateNeedDto,
  UpdateSessionDto,
} from './training-sessions.dto';
import { PersonRow, TrainingCtx, TrainingService } from './training.service';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import { labelText } from '../i18n/label-text';

const MANAGE = 'PERSONNEL_MANAGE';
const VIEW = 'PERSONNEL_VIEW';
const MAX_SESSION_MS = 24 * 60 * 60_000;

/** Bildirimdeki tarih biçimi alıcının dilinde. */
const DATE_LOCALE: Record<Lang, string> = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar-u-nu-latn', nl: 'nl-NL', uz: 'uz-Latn-UZ', pl: 'pl-PL', ro: 'ro-RO', sr: 'sr-Latn-RS' };

/** İhtiyaç durumu etiketi alıcının dilinde (Türkçesi NEED_STATUS_LABEL ile aynı). */
function needStatusLabel(l: Lang, status: string): string {
  switch (status) {
    case 'OPEN': return t(l, 'Açık');
    case 'PLANNED': return t(l, 'Planlandı');
    case 'DONE': return t(l, 'Karşılandı');
    case 'REJECTED': return t(l, 'Reddedildi');
    default: return NEED_STATUS_LABEL[status as keyof typeof NEED_STATUS_LABEL] ?? status;
  }
}

/** İhtiyaç önceliği etiketi alıcının dilinde (Türkçesi NEED_PRIORITY_LABEL ile aynı). */
function needPriorityLabel(l: Lang, priority: string): string {
  switch (priority) {
    case 'LOW': return t(l, 'Düşük');
    case 'MEDIUM': return t(l, 'Orta');
    case 'HIGH': return t(l, 'Yüksek');
    default: return NEED_PRIORITY_LABEL[priority as keyof typeof NEED_PRIORITY_LABEL];
  }
}

type SessionRow = Awaited<ReturnType<Tx['trainingSession']['findUnique']>> & object;
type AttendeeRow = Awaited<ReturnType<Tx['trainingSessionAttendee']['findUnique']>> & object;
type NeedRowDb = Awaited<ReturnType<Tx['trainingNeed']['findUnique']>> & object;

/**
 * Yüz yüze eğitim oturumu ve eğitim ihtiyacı (kapanış turu, k-egitim).
 *
 * Oturum bir kursa bağlı ya da bağımsızdır: tarih, yer, eğitmen, kontenjan.
 * Yönetici davet eder; kişi telefonundan katılacağını ya da katılmayacağını
 * bildirir. Kontenjan doluysa bekleme listesine girer, yer boşalınca sırayla
 * alınır. Yoklama panelden ya da kişinin telefonundan oturum koduyla alınır.
 * Oturum bitirilince katılan herkes tamamlamış sayılır ve sertifika alır
 * (kursa bağlıysa kurs da tamamlanır); oturumdan sonra kısa değerlendirme
 * bırakabilir.
 *
 * İhtiyaç kaydını personel kendisi ya da yönetici açar (konu, gerekçe,
 * öncelik); denetim ya da şikâyet kaydından da açılabilir. Yönetici kursa ya
 * da oturuma bağlar; oturum bitince bağlı ihtiyaç karşılanmış olur.
 */
@Injectable()
export class TrainingSessionService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly training: TrainingService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yetki
  // ---------------------------------------------------------------------------

  private requireRead(access: Access) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Eğitim oturumlarını görme yetkiniz yok.');
  }

  private requireManage(access: Access) {
    if (!access.has(MANAGE)) throw new ForbiddenException('Eğitim oturumlarını yönetme yetkiniz yok.');
  }

  private branchCovered(access: Access, permission: string, branchId: string | null, ctx: TrainingCtx): boolean {
    if (!access.has(permission)) return false;
    if (access.scopeOf(permission) === 'ACCOUNT') return true;
    if (!branchId) return false;
    const b = ctx.branchById.get(branchId);
    return !!b && access.coversBranch(permission, b);
  }

  private canManageSession(access: Access, s: SessionRow, ctx: TrainingCtx): boolean {
    if (!access.has(MANAGE)) return false;
    if (this.branchCovered(access, MANAGE, s.branchId, ctx)) return true;
    return !s.branchId && s.createdById === access.membershipId;
  }

  private canSeeSession(access: Access, s: SessionRow, rows: AttendeeRow[], ctx: TrainingCtx): boolean {
    if (this.canManageSession(access, s, ctx)) return true;
    if (this.branchCovered(access, VIEW, s.branchId, ctx)) return true;
    if (!access.has(VIEW) && !access.has(MANAGE)) return false;
    return rows.some((r) => {
      const p = ctx.personById.get(r.membershipId);
      return !!p && this.training.sees(access, p);
    });
  }

  /** Kişinin görebildiği katılımcılar; arama da yalnız bunların adına bakar. */
  private shownAttendees(access: Access, rows: AttendeeRow[], ctx: TrainingCtx, canManage: boolean): AttendeeRow[] {
    return rows.filter((r) => {
      const p = ctx.personById.get(r.membershipId);
      return canManage || (p ? this.training.sees(access, p) : false);
    });
  }

  private async loadSession(tx: Tx, id: string): Promise<SessionRow> {
    const s = await tx.trainingSession.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Oturum bulunamadı.');
    return s;
  }

  /** Davet yanıtı, yoklama, puan ve kapanış aynı oturumda sırayla işlenir: son yer iki kişiye verilmez. */
  private lock(tx: Tx, id: string) {
    return tx.$queryRaw(Prisma.sql`SELECT id FROM training_sessions WHERE id = ${id}::uuid FOR UPDATE`);
  }

  /** Yöneticinin değiştireceği oturum; kilitlenmiş döner. */
  private async managed(tx: Tx, access: Access, id: string) {
    this.requireManage(access);
    await this.lock(tx, id);
    const ctx = await this.training.context(tx);
    const s = await this.loadSession(tx, id);
    if (!this.canManageSession(access, s, ctx)) throw new NotFoundException('Oturum bulunamadı.');
    return { s, ctx };
  }

  private requirePlanned(s: SessionRow) {
    if (s.status === 'CANCELLED') throw new ConflictException('Oturum iptal edildi.');
    if (s.status === 'DONE') throw new ConflictException('Oturum bitti; değiştirilemez.');
  }

  private async actorName(tx: Tx, access: Access): Promise<string> {
    const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return me?.user.fullName ?? '';
  }

  private range(startsAt: string, endsAt: string) {
    const a = new Date(startsAt);
    const b = new Date(endsAt);
    if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) throw new BadRequestException('Tarih geçersiz.');
    if (b <= a) throw new BadRequestException('Bitiş başlangıçtan sonra olmalı.');
    if (b.getTime() - a.getTime() > MAX_SESSION_MS) throw new BadRequestException('Bir oturum en fazla 24 saat sürebilir.');
    return { startsAt: a, endsAt: b };
  }

  private async checkLinks(tx: Tx, access: Access, ctx: TrainingCtx, d: { courseId?: string | null; branchId?: string | null; trainerMembershipId?: string | null }) {
    let course: { id: string; title: string; status: string } | null = null;
    if (d.courseId) {
      course = await tx.trainingCourse.findUnique({ where: { id: d.courseId }, select: { id: true, title: true, status: true } });
      if (!course || course.status === 'ARCHIVED') throw new BadRequestException('Kurs bulunamadı.');
    }
    if (d.branchId) {
      if (!ctx.branchById.get(d.branchId)) throw new BadRequestException('Şube bulunamadı.');
      if (!this.branchCovered(access, MANAGE, d.branchId, ctx)) throw new ForbiddenException('Bu şubede oturum açma yetkiniz yok.');
    } else if (d.branchId === null && access.scopeOf(MANAGE) !== 'ACCOUNT') {
      // Şubesiz oturum yalnız açan yöneticinin kapsamında kalır; izin verilir.
    }
    if (d.trainerMembershipId && !ctx.personById.get(d.trainerMembershipId)) throw new BadRequestException('Eğitmen bulunamadı.');
    return course;
  }

  // ---------------------------------------------------------------------------
  // Görünümler
  // ---------------------------------------------------------------------------

  private counts(rows: AttendeeRow[], status: string) {
    return {
      invited: rows.length,
      accepted: rows.filter((r) => r.rsvp === 'ACCEPTED').length,
      declined: rows.filter((r) => r.rsvp === 'DECLINED').length,
      waitlist: rows.filter((r) => r.rsvp === 'WAITLIST').length,
      pending: rows.filter((r) => r.rsvp === 'INVITED').length,
      attended: rows.filter((r) => !!r.checkedInAt).length,
      absent: rows.filter((r) => attendanceOf(r, status) === 'ABSENT').length,
    };
  }

  private sessionView(s: SessionRow, rows: AttendeeRow[], ctx: TrainingCtx, courseTitle: string | null) {
    const b = s.branchId ? ctx.branchById.get(s.branchId) : null;
    return {
      id: s.id,
      title: s.title,
      description: s.description,
      courseId: s.courseId,
      courseTitle,
      branchId: s.branchId,
      branchName: b ? b.name : null,
      location: s.location,
      trainerName: s.trainerName,
      trainerMembershipId: s.trainerMembershipId,
      startsAt: s.startsAt,
      endsAt: s.endsAt,
      capacity: s.capacity,
      waitlist: s.waitlist,
      certificate: s.certificate,
      status: s.status,
      closedAt: s.closedAt,
      cancelledAt: s.cancelledAt,
      cancelReason: s.cancelReason,
      counts: this.counts(rows, s.status),
      full: !hasRoom(s.capacity, rows),
    };
  }

  private async courseTitles(tx: Tx, ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map<string, string>();
    const rows = await tx.trainingCourse.findMany({ where: { id: { in: list } }, select: { id: true, title: true } });
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  // ---------------------------------------------------------------------------
  // Yönetici: oturumlar
  // ---------------------------------------------------------------------------

  async list(access: Access, q: SessionListQueryDto) {
    this.requireRead(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const term = q.q?.trim();
      // Aday oturumlar veritabanında seçilir: liste sınırının dışında kalan eski oturum da bulunur.
      const courses = term ? (await tx.trainingCourse.findMany({ where: trContains('title', term), select: { id: true } })).map((c) => c.id) : [];
      const people = term ? [...ctx.personById.values()].filter((p) => foldTr(p.name).includes(foldTr(term))).map((p) => p.membershipId) : [];
      const invited = term ? (await tx.trainingSessionAttendee.findMany({ where: { OR: [{ membershipId: { in: people } }, trContains('personName', term)] }, select: { sessionId: true }, distinct: ['sessionId'] })).map((a) => a.sessionId) : [];
      const sessions = await tx.trainingSession.findMany({
        where: { ...(q.status ? { status: q.status } : {}), ...(q.branchId ? { branchId: q.branchId } : {}), ...(q.courseId ? { courseId: q.courseId } : {}),
          ...(term ? { OR: [trContains('title', term), trContains('trainerName', term), trContains('location', term), { courseId: { in: courses } }, { id: { in: invited } }] } : {}) },
        orderBy: { startsAt: 'desc' },
        take: 300,
      });
      const ids = sessions.map((s) => s.id);
      const att = ids.length ? await tx.trainingSessionAttendee.findMany({ where: { sessionId: { in: ids } } }) : [];
      const by = new Map<string, AttendeeRow[]>();
      for (const a of att) by.set(a.sessionId, [...(by.get(a.sessionId) ?? []), a]);
      const titles = await this.courseTitles(tx, sessions.map((s) => s.courseId));
      const has = (text: string | null | undefined) => !!text && foldTr(text).includes(foldTr(term!));
      const found = (s: SessionRow) => !term || has(s.title) || has(s.trainerName) || has(s.location) || has(s.courseId && titles.get(s.courseId))
        || this.shownAttendees(access, by.get(s.id) ?? [], ctx, this.canManageSession(access, s, ctx)).some((r) => has(ctx.personById.get(r.membershipId)?.name ?? r.personName));
      const visible = sessions.filter((s) => this.canSeeSession(access, s, by.get(s.id) ?? [], ctx) && found(s));
      return {
        canManage: access.has(MANAGE),
        items: visible.map((s) => ({ ...this.sessionView(s, by.get(s.id) ?? [], ctx, s.courseId ? (titles.get(s.courseId) ?? null) : null), canManage: this.canManageSession(access, s, ctx) })),
      };
    });
  }

  async detail(access: Access, id: string) {
    this.requireRead(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const s = await this.loadSession(tx, id);
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id }, orderBy: [{ createdAt: 'asc' }] });
      if (!this.canSeeSession(access, s, rows, ctx)) throw new NotFoundException('Oturum bulunamadı.');
      const canManage = this.canManageSession(access, s, ctx);
      const titles = await this.courseTitles(tx, [s.courseId]);
      const needs = await tx.trainingNeed.findMany({ where: { sessionId: id }, select: { id: true, subject: true, status: true } });
      const order: Record<string, number> = { ACCEPTED: 0, INVITED: 1, WAITLIST: 2, DECLINED: 3 };
      return {
        ...this.sessionView(s, rows, ctx, s.courseId ? (titles.get(s.courseId) ?? null) : null),
        canManage,
        checkInCode: canManage && s.status === 'PLANNED' ? s.checkInCode : null,
        checkInOpen: checkInOpen(s, new Date()),
        attendees: this.shownAttendees(access, rows, ctx, canManage)
          .sort((a, b) => (order[a.rsvp] ?? 9) - (order[b.rsvp] ?? 9) || (a.waitlistedAt?.getTime() ?? 0) - (b.waitlistedAt?.getTime() ?? 0) || a.personName.localeCompare(b.personName, 'tr'))
          .map((r) => ({
            membershipId: r.membershipId,
            personName: ctx.personById.get(r.membershipId)?.name ?? r.personName,
            rsvp: r.rsvp,
            rsvpLabel: labelText(RSVP_LABEL[r.rsvp as Rsvp]) ?? r.rsvp,
            respondedAt: r.respondedAt,
            declineReason: r.declineReason,
            waitlistedAt: r.waitlistedAt,
            checkedInAt: r.checkedInAt,
            checkInMethod: r.checkInMethod,
            attendance: attendanceOf(r, s.status),
            score: r.score,
            completedAt: r.completedAt,
            certificateId: r.certificateId,
          })),
        // Değerlendirme adsız gösterilir.
        feedback: feedbackSummary(rows),
        needs,
      };
    });
  }

  async create(access: Access, dto: CreateSessionDto) {
    this.requireManage(access);
    const when = this.range(dto.startsAt, dto.endsAt);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const course = await this.checkLinks(tx, access, ctx, dto);
      // İhtiyaçtan kısayol: ihtiyaç görülebilir ve yönetilebilir olmalı, kapanmış olmamalı.
      const need = dto.needId ? await tx.trainingNeed.findUnique({ where: { id: dto.needId } }) : null;
      if (dto.needId) {
        if (!need || !this.needVisible(access, need, ctx)) throw new NotFoundException('İhtiyaç bulunamadı.');
        if (!this.needManageable(access, need, ctx)) throw new ForbiddenException('Bu ihtiyacı değiştirme yetkiniz yok.');
        if (need.status === 'DONE' || need.status === 'REJECTED') throw new ConflictException('Bu ihtiyaç kapandı; yeni oturum bağlanamaz.');
      }
      const title = cleanText(dto.title ?? '') || course?.title || (need ? need.subject : undefined);
      if (!title) throw new BadRequestException('Oturuma bir ad verin ya da kurs seçin.');
      if (!dto.branchId && access.scopeOf(MANAGE) !== 'ACCOUNT' && (dto.membershipIds ?? []).length === 0) {
        // Şube kapsamlı yönetici şubesiz oturumu yalnız kendi kapsamındakilere açabilir; davetler aşağıda denetlenir.
      }
      const name = await this.actorName(tx, access);
      const s = await tx.trainingSession.create({
        data: {
          accountId: access.accountId,
          courseId: dto.courseId ?? null,
          branchId: dto.branchId ?? null,
          title,
          description: dto.description ? cleanText(dto.description) : null,
          location: cleanText(dto.location),
          trainerName: cleanText(dto.trainerName),
          trainerMembershipId: dto.trainerMembershipId ?? null,
          ...when,
          capacity: dto.capacity ?? null,
          waitlist: dto.waitlist ?? true,
          certificate: dto.certificate ?? true,
          checkInCode: checkInCode(),
          createdById: access.membershipId,
          createdByName: name,
        },
      });
      await audit(tx, access, { action: 'training.session_created', entityType: 'TRAINING_SESSION', entityId: s.id, meta: { title, startsAt: s.startsAt, course: course?.title ?? null } });
      const invitees = [...(dto.membershipIds ?? []), ...(need?.membershipId ? [need.membershipId] : [])];
      if (invitees.length) await this.inviteIn(tx, access, s, invitees, ctx);
      if (need) {
        const status = needStatusAfterLink(need.status, true);
        await tx.trainingNeed.update({ where: { id: need.id }, data: { sessionId: s.id, courseId: need.courseId ?? s.courseId, status } });
        await audit(tx, access, { action: 'training.need_updated', entityType: 'TRAINING_NEED', entityId: need.id, meta: { subject: need.subject, status, changed: ['sessionId'] } });
        if (status !== need.status && need.requestedById && need.requestedById !== access.membershipId) {
          await notifyLocalized(this.notifications, tx, access.accountId, {
            kind: 'TRAINING_NEED',
            title: (l) => t(l, 'Eğitim ihtiyacınız: {durum}', { durum: needStatusLabel(l, status) }),
            body: need.subject,
            link: '/m/egitim',
            recipients: [need.requestedById],
          });
        }
      }
      return { id: s.id };
    });
  }

  async update(access: Access, id: string, dto: UpdateSessionDto) {
    return this.db.run(access, async (tx) => {
      const { s, ctx } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      await this.checkLinks(tx, access, ctx, dto);
      const when = dto.startsAt || dto.endsAt ? this.range(dto.startsAt ?? s.startsAt.toISOString(), dto.endsAt ?? s.endsAt.toISOString()) : {};
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id } });
      if (dto.capacity != null && dto.capacity < rows.filter(holdsSeat).length) {
        throw new ConflictException(tmsg('Kontenjan katılacağını bildiren {sayi} kişiden az olamaz.', { sayi: rows.filter(holdsSeat).length }));
      }
      const updated = await tx.trainingSession.update({
        where: { id },
        data: {
          ...(dto.title !== undefined ? { title: cleanText(dto.title) } : {}),
          ...(dto.description !== undefined ? { description: dto.description ? cleanText(dto.description) : null } : {}),
          ...(dto.courseId !== undefined ? { courseId: dto.courseId } : {}),
          ...(dto.branchId !== undefined ? { branchId: dto.branchId } : {}),
          ...(dto.location !== undefined ? { location: cleanText(dto.location) } : {}),
          ...(dto.trainerName !== undefined ? { trainerName: cleanText(dto.trainerName) } : {}),
          ...(dto.trainerMembershipId !== undefined ? { trainerMembershipId: dto.trainerMembershipId } : {}),
          ...(dto.capacity !== undefined ? { capacity: dto.capacity } : {}),
          ...(dto.waitlist !== undefined ? { waitlist: dto.waitlist } : {}),
          ...(dto.certificate !== undefined ? { certificate: dto.certificate } : {}),
          ...when,
        },
      });
      const changed = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
      await audit(tx, access, { action: 'training.session_updated', entityType: 'TRAINING_SESSION', entityId: id, meta: { title: updated.title, changed } });
      // Kontenjan arttıysa ya da kalktıysa bekleme listesinden alınır.
      await this.promote(tx, access, updated);
      const timeChanged = !!dto.startsAt || !!dto.endsAt || dto.location !== undefined;
      if (timeChanged) {
        const notify = rows.filter((r) => r.rsvp === 'ACCEPTED' || r.rsvp === 'INVITED' || r.rsvp === 'WAITLIST').map((r) => r.membershipId);
        if (notify.length) {
          await notifyLocalized(this.notifications, tx, access.accountId, {
            kind: 'TRAINING_SESSION',
            title: (l) => t(l, 'Oturum değişti: {oturum}', { oturum: updated.title }),
            body: (l) => `${this.whenText(updated, ctx, l)} · ${updated.location}`,
            link: '/m/egitim',
            recipients: notify,
            exclude: access.membershipId,
          });
        }
      }
      return { ok: true };
    });
  }

  private whenText(s: { startsAt: Date; endsAt: Date }, ctx: TrainingCtx, lang: Lang = 'tr'): string {
    const locale = DATE_LOCALE[lang];
    const d = new Intl.DateTimeFormat(locale, { timeZone: ctx.tz, day: 'numeric', month: 'long', weekday: 'long', hour: '2-digit', minute: '2-digit' }).format(s.startsAt);
    const e = new Intl.DateTimeFormat(locale, { timeZone: ctx.tz, hour: '2-digit', minute: '2-digit' }).format(s.endsAt);
    return `${d}–${e}`;
  }

  async invite(access: Access, id: string, dto: InviteDto) {
    return this.db.run(access, async (tx) => {
      const { s, ctx } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      const added = await this.inviteIn(tx, access, s, dto.membershipIds, ctx);
      return { added };
    });
  }

  private async inviteIn(tx: Tx, access: Access, s: SessionRow, ids: string[], ctx: TrainingCtx): Promise<number> {
    const people: PersonRow[] = [];
    for (const id of [...new Set(ids)]) {
      const p = ctx.personById.get(id);
      if (!p || !this.training.covers(access, MANAGE, p)) throw new BadRequestException('Davet edilen kişilerden biri kapsamınızda değil.');
      people.push(p);
    }
    const existing = new Set((await tx.trainingSessionAttendee.findMany({ where: { sessionId: s.id }, select: { membershipId: true } })).map((r) => r.membershipId));
    const fresh = people.filter((p) => !existing.has(p.membershipId));
    if (!fresh.length) return 0;
    await tx.trainingSessionAttendee.createMany({ data: fresh.map((p) => ({ accountId: access.accountId, sessionId: s.id, membershipId: p.membershipId, personName: p.name })) });
    await audit(tx, access, { action: 'training.session_invited', entityType: 'TRAINING_SESSION', entityId: s.id, meta: { title: s.title, count: fresh.length } });
    await notifyLocalized(this.notifications, tx, access.accountId, {
      kind: 'TRAINING_SESSION',
      title: (l) => t(l, 'Eğitim daveti: {oturum}', { oturum: s.title }),
      body: (l) => t(l, '{zaman} · {yer}. Katılıp katılmayacağınızı Eğitimlerim ekranından bildirin.', { zaman: this.whenText(s, ctx, l), yer: s.location }),
      link: '/m/egitim',
      recipients: fresh.map((p) => p.membershipId),
      exclude: access.membershipId,
    });
    return fresh.length;
  }

  async removeAttendee(access: Access, id: string, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const { s } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      const row = await tx.trainingSessionAttendee.findUnique({ where: { sessionId_membershipId: { sessionId: id, membershipId } } });
      if (!row) throw new NotFoundException('Davetli bulunamadı.');
      if (row.checkedInAt) throw new ConflictException('Yoklamada bulunan kişi çıkarılamaz; önce yoklamayı geri alın.');
      await tx.trainingSessionAttendee.delete({ where: { id: row.id } });
      await audit(tx, access, { action: 'training.session_updated', entityType: 'TRAINING_SESSION', entityId: id, meta: { title: s.title, removed: row.personName } });
      await this.promote(tx, access, s);
      return { ok: true };
    });
  }

  /** Boşalan yerlere bekleme listesinden sırayla alır ve haber verir. */
  private async promote(tx: Tx, access: Access, s: SessionRow) {
    if (s.status !== 'PLANNED') return;
    const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: s.id } });
    const ids = promotions(s.capacity, rows);
    if (!ids.length) return;
    const now = new Date();
    await tx.trainingSessionAttendee.updateMany({ where: { sessionId: s.id, membershipId: { in: ids } }, data: { rsvp: 'ACCEPTED', respondedAt: now } });
    await notifyLocalized(this.notifications, tx, access.accountId, {
      kind: 'TRAINING_SESSION',
      title: (l) => t(l, 'Yer açıldı: {oturum}', { oturum: s.title }),
      body: (l) => t(l, 'Bekleme listesindeydiniz; oturuma katılımınız onaylandı. Gelemeyecekseniz Eğitimlerim ekranından bildirin.'),
      link: '/m/egitim',
      recipients: ids,
    });
  }

  async panelCheckIn(access: Access, id: string, dto: PanelCheckInDto) {
    if (dto.present ? dto.absent : dto.score != null) throw new BadRequestException('Puan yalnız katılana verilir; aynı kişi hem katıldı hem katılmadı olamaz.');
    return this.db.run(access, async (tx) => {
      const { s } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      const row = await tx.trainingSessionAttendee.findUnique({ where: { sessionId_membershipId: { sessionId: id, membershipId: dto.membershipId } } });
      if (!row) throw new NotFoundException('Davetli bulunamadı.');
      // Katılmadı işareti kalkan kişi, katılacağını bildirmişse yerini geri ister.
      if (dto.present ? !row.checkedInAt : !dto.absent && row.absentAt && row.rsvp === 'ACCEPTED') {
        const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id } });
        if (!holdsSeat(row) && !hasRoom(s.capacity, rows)) throw new ConflictException('Kontenjan dolu. Önce kontenjanı artırın.');
      }
      const name = await this.actorName(tx, access);
      await tx.trainingSessionAttendee.update({
        where: { id: row.id },
        data: dto.present
          ? { checkedInAt: row.checkedInAt ?? new Date(), checkInMethod: row.checkInMethod ?? 'PANEL', checkedInByName: row.checkedInByName ?? name, rsvp: 'ACCEPTED', absentAt: null, score: dto.score }
          : { checkedInAt: null, checkInMethod: null, checkedInByName: null, score: null, absentAt: dto.absent ? (row.absentAt ?? new Date()) : null },
      });
      await audit(tx, access, { action: 'training.session_checked_in', entityType: 'TRAINING_SESSION', entityId: id, meta: { title: s.title, member: row.personName, present: dto.present, ...(dto.absent ? { absent: true } : {}), method: 'PANEL' } });
      if (dto.present && dto.score !== undefined && dto.score !== row.score) await this.auditScore(tx, access, s, row, dto.score);
      return { ok: true };
    });
  }

  private auditScore(tx: Tx, access: Access, s: SessionRow, row: AttendeeRow, score: number | null) {
    return audit(tx, access, { action: 'training.session_scored', entityType: 'TRAINING_SESSION', entityId: s.id, meta: { title: s.title, member: row.personName, score, previousScore: row.score, ...changeRows(rowsOf({ item: row.personName }, { score: row.score }, { score })) } });
  }

  /** Katılanın puanını yazar, düzeltir ya da siler. Belgesi verildiyse belgedeki puan da değişir. */
  async setScore(access: Access, id: string, membershipId: string, score: number | null) {
    return this.db.run(access, async (tx) => {
      const { s } = await this.managed(tx, access, id);
      if (s.status === 'CANCELLED') throw new ConflictException('Oturum iptal edildi.');
      const row = await tx.trainingSessionAttendee.findUnique({ where: { sessionId_membershipId: { sessionId: id, membershipId } } });
      if (!row) throw new NotFoundException('Davetli bulunamadı.');
      if (!row.checkedInAt) throw new ConflictException({ statusCode: 409, code: 'ATTENDEE_NOT_PRESENT', message: 'Puan yalnız yoklamada bulunan kişiye verilir.' });
      if (score !== row.score) {
        await tx.trainingSessionAttendee.update({ where: { id: row.id }, data: { score } });
        if (row.certificateId) await tx.trainingCertificate.updateMany({ where: { id: row.certificateId }, data: { score } });
        await this.auditScore(tx, access, s, row, score);
      }
      return { ok: true, score };
    });
  }

  async newCode(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { s } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      const code = checkInCode();
      await tx.trainingSession.update({ where: { id }, data: { checkInCode: code } });
      return { checkInCode: code };
    });
  }

  async close(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { s, ctx } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      if (ctx.now < s.startsAt) throw new ConflictException('Oturum başlamadan bitirilemez.');
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id } });
      const present = rows.filter((r) => !!r.checkedInAt);
      const course = s.courseId ? await tx.trainingCourse.findUnique({ where: { id: s.courseId } }) : null;
      let certificates = 0;
      for (const r of present) {
        let certificateId: string | null = null;
        if (course) {
          await tx.trainingProgress.upsert({
            where: { courseId_membershipId: { courseId: course.id, membershipId: r.membershipId } },
            create: { accountId: access.accountId, courseId: course.id, membershipId: r.membershipId, startedAt: ctx.now, completedAt: ctx.now },
            update: { completedAt: ctx.now },
          });
        }
        if (s.certificate) {
          const x = await this.training.issueCertificate(
            tx,
            access,
            { courseId: course?.id ?? null, sessionId: s.id, title: course?.title ?? s.title, validDays: course?.certificateValidDays ?? null, membershipId: r.membershipId, personName: ctx.personById.get(r.membershipId)?.name ?? r.personName, score: r.score },
            ctx,
          );
          certificateId = x.id;
          certificates++;
        }
        await tx.trainingSessionAttendee.update({ where: { id: r.id }, data: { completedAt: ctx.now, certificateId } });
      }
      const missing = rows.filter((r) => attendanceOf(r, 'DONE') === 'ABSENT');
      await tx.trainingSessionAttendee.updateMany({ where: { id: { in: missing.filter((r) => !r.absentAt).map((r) => r.id) } }, data: { absentAt: ctx.now } });
      await tx.trainingSession.update({ where: { id }, data: { status: 'DONE', closedAt: ctx.now } });
      // Bu oturuma bağlı ihtiyaçlar karşılanmış olur.
      const met = await tx.trainingNeed.updateMany({ where: { sessionId: id, status: { in: ['OPEN', 'PLANNED'] } }, data: { status: 'DONE', closedAt: ctx.now } });
      await audit(tx, access, { action: 'training.session_closed', entityType: 'TRAINING_SESSION', entityId: id, meta: { title: s.title, attended: present.length, absent: missing.length, invited: rows.length, certificates, needsMet: met.count } });
      if (present.length) {
        await notifyLocalized(this.notifications, tx, access.accountId, {
          kind: 'TRAINING_SESSION',
          title: (l) => t(l, 'Katıldığınız eğitim: {oturum}', { oturum: s.title }),
          body: (l) => (s.certificate ? t(l, 'Sertifikanız hazır. Oturumu kısaca değerlendirir misiniz?') : t(l, 'Oturumu kısaca değerlendirir misiniz?')),
          link: '/m/egitim',
          recipients: present.map((r) => r.membershipId),
          exclude: access.membershipId,
        });
      }
      return { attended: present.length, absent: missing.length, certificates, needsMet: met.count };
    });
  }

  async cancel(access: Access, id: string, dto: CancelSessionDto) {
    return this.db.run(access, async (tx) => {
      const { s, ctx } = await this.managed(tx, access, id);
      this.requirePlanned(s);
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id } });
      if (rows.some((r) => r.checkedInAt)) throw new ConflictException('Yoklama alınmış oturum iptal edilemez; bitirin ya da yoklamayı geri alın.');
      const reason = cleanText(dto.reason);
      await tx.trainingSession.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: ctx.now, cancelReason: reason } });
      // Bağlı ihtiyaçlar yeniden açılır.
      await tx.trainingNeed.updateMany({ where: { sessionId: id, status: 'PLANNED' }, data: { sessionId: null, status: 'OPEN' } });
      await audit(tx, access, { action: 'training.session_cancelled', entityType: 'TRAINING_SESSION', entityId: id, meta: { title: s.title, reason } });
      const notify = rows.filter((r) => r.rsvp !== 'DECLINED').map((r) => r.membershipId);
      if (notify.length) {
        await notifyLocalized(this.notifications, tx, access.accountId, {
          kind: 'TRAINING_SESSION',
          title: (l) => t(l, 'Oturum iptal edildi: {oturum}', { oturum: s.title }),
          body: reason,
          link: '/m/egitim',
          recipients: notify,
          exclude: access.membershipId,
        });
      }
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Personel: oturumlarım
  // ---------------------------------------------------------------------------

  async my(access: Access) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const mine = await tx.trainingSessionAttendee.findMany({ where: { membershipId: access.membershipId } });
      if (!mine.length) return { items: [] };
      const sessions = await tx.trainingSession.findMany({ where: { id: { in: mine.map((r) => r.sessionId) } }, orderBy: { startsAt: 'desc' } });
      const all = await tx.trainingSessionAttendee.findMany({ where: { sessionId: { in: sessions.map((s) => s.id) } }, select: { sessionId: true, membershipId: true, rsvp: true, waitlistedAt: true, checkedInAt: true, absentAt: true } });
      const titles = await this.courseTitles(tx, sessions.map((s) => s.courseId));
      const now = ctx.now;
      return {
        items: sessions.map((s) => {
          const me = mine.find((r) => r.sessionId === s.id)!;
          const rows = all.filter((r) => r.sessionId === s.id);
          const queue = rows.filter((r) => r.rsvp === 'WAITLIST').sort((a, b) => (a.waitlistedAt?.getTime() ?? 0) - (b.waitlistedAt?.getTime() ?? 0));
          const b = s.branchId ? ctx.branchById.get(s.branchId) : null;
          return {
            id: s.id,
            title: s.title,
            description: s.description,
            courseId: s.courseId,
            courseTitle: s.courseId ? (titles.get(s.courseId) ?? null) : null,
            branchName: b?.name ?? null,
            location: s.location,
            trainerName: s.trainerName,
            startsAt: s.startsAt,
            endsAt: s.endsAt,
            status: s.status,
            cancelReason: s.cancelReason,
            capacity: s.capacity,
            seatsLeft: s.capacity == null ? null : Math.max(0, s.capacity - rows.filter(holdsSeat).length),
            rsvp: me.rsvp,
            rsvpLabel: labelText(RSVP_LABEL[me.rsvp as Rsvp]) ?? me.rsvp,
            waitlistPosition: me.rsvp === 'WAITLIST' ? queue.findIndex((r) => r.membershipId === access.membershipId) + 1 : null,
            checkedInAt: me.checkedInAt,
            attendance: attendanceOf(me, s.status),
            score: me.score,
            completedAt: me.completedAt,
            certificateId: me.certificateId,
            rating: me.rating,
            feedback: me.feedback,
            canRespond: s.status === 'PLANNED' && !me.checkedInAt && s.endsAt > now,
            canCheckIn: !me.checkedInAt && me.rsvp !== 'DECLINED' && checkInOpen(s, now),
            canRate: !!me.checkedInAt && s.status !== 'CANCELLED' && me.rating == null,
          };
        }),
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Üstünlük turu (u-personel): takvim daveti (.ics) ve bir gün önce hatırlatma
  // ---------------------------------------------------------------------------

  /** Personel: davet edildiği oturumun takvim dosyası. */
  async myIcs(access: Access, id: string, lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const { s } = await this.myRow(tx, access, id);
      const ctx = await this.training.context(tx);
      return sessionIcs(s, { branchName: s.branchId ? (ctx.branchById.get(s.branchId)?.name ?? null) : null, now: ctx.now, lang });
    });
  }

  /** Yönetici: oturumun takvim dosyası (görebildiği oturum). */
  async ics(access: Access, id: string, lang: Lang = 'tr') {
    this.requireRead(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const s = await this.loadSession(tx, id);
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id } });
      if (!this.canSeeSession(access, s, rows, ctx)) throw new NotFoundException('Oturum bulunamadı.');
      return sessionIcs(s, { branchName: s.branchId ? (ctx.branchById.get(s.branchId)?.name ?? null) : null, now: ctx.now, lang });
    });
  }

  private readonly logger = new Logger('TrainingReminder');

  /**
   * Bir gün önce hatırlatma: 24 saat içinde başlayacak planlı oturumun
   * katılacak ya da henüz yanıt vermemiş davetlilerine bir kez bildirim
   * gider (`reminderSentAt`). Bekleme listesi ve reddeden almaz.
   */
  async sendReminders(now = new Date()): Promise<{ sessions: number; people: number }> {
    const until = new Date(now.getTime() + REMINDER_LEAD_MS);
    const accounts = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT training_reminder_account_ids AS id FROM training_reminder_account_ids(${now}::timestamp, ${until}::timestamp)`),
    );
    const total = { sessions: 0, people: 0 };
    for (const { id: accountId } of accounts) {
      try {
        const r = await this.db.run({ accountId }, (tx) => this.remindIn(tx, accountId, now), { timeoutMs: 30_000 });
        total.sessions += r.sessions;
        total.people += r.people;
      } catch (e) {
        this.logger.error(`Eğitim hatırlatması gönderilemedi (${accountId}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  private async remindIn(tx: Tx, accountId: string, now: Date) {
    const until = new Date(now.getTime() + REMINDER_LEAD_MS);
    const due = (await tx.trainingSession.findMany({ where: { status: 'PLANNED', reminderSentAt: null, startsAt: { gt: now, lte: until } } })).filter((s) => reminderDue(s, now));
    let people = 0;
    let ctx: TrainingCtx | null = null;
    for (const s of due) {
      // Aynı anda iki sunucu çalışırsa ikinci kez gitmesin: damgayı koşullu at.
      const claimed = await tx.trainingSession.updateMany({ where: { id: s.id, reminderSentAt: null }, data: { reminderSentAt: now } });
      if (!claimed.count) continue;
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: s.id, rsvp: { in: [...REMINDER_RSVPS] } }, select: { membershipId: true } });
      if (!rows.length) continue;
      ctx ??= await this.training.context(tx);
      const sctx = ctx;
      await notifyLocalized(this.notifications, tx, accountId, {
        kind: 'TRAINING_SESSION',
        title: (l) => t(l, 'Yarın eğitim: {oturum}', { oturum: s.title }),
        body: (l) => t(l, '{zaman} · {yer}. Takviminize eklemek ve katılımınızı bildirmek için Eğitimlerim ekranını açın.', { zaman: this.whenText(s, sctx, l), yer: s.location }),
        link: '/m/egitim',
        branchId: s.branchId,
        recipients: rows.map((r) => r.membershipId),
        staleAt: s.startsAt,
      });
      people += rows.length;
    }
    return { sessions: due.length, people };
  }

  private async myRow(tx: Tx, access: Access, id: string) {
    const s = await tx.trainingSession.findUnique({ where: { id } });
    const me = s ? await tx.trainingSessionAttendee.findUnique({ where: { sessionId_membershipId: { sessionId: id, membershipId: access.membershipId } } }) : null;
    if (!s || !me) throw new NotFoundException('Oturum bulunamadı.');
    return { s, me };
  }

  async respond(access: Access, id: string, dto: RespondDto) {
    return this.db.run(access, async (tx) => {
      await this.lock(tx, id);
      const { s, me } = await this.myRow(tx, access, id);
      this.requirePlanned(s);
      if (me.checkedInAt) throw new ConflictException('Yoklamada bulunuyorsunuz; yanıt değiştirilemez.');
      const now = new Date();
      if (s.endsAt <= now) throw new ConflictException('Oturum bitti.');
      if (dto.answer === 'DECLINE') {
        const was = me.rsvp;
        await tx.trainingSessionAttendee.update({ where: { id: me.id }, data: { rsvp: 'DECLINED', respondedAt: now, waitlistedAt: null, declineReason: dto.reason ? cleanText(dto.reason) : null } });
        if (was === 'ACCEPTED') await this.promote(tx, access, s);
        return { rsvp: 'DECLINED' };
      }
      if (holdsSeat(me) || me.rsvp === 'WAITLIST') return { rsvp: me.rsvp };
      const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: id, NOT: { id: me.id } } });
      const outcome = acceptOutcome(s.capacity, s.waitlist, rows);
      if (outcome === 'FULL') throw new ConflictException('Kontenjan dolu ve bekleme listesi kapalı.');
      await tx.trainingSessionAttendee.update({ where: { id: me.id }, data: { rsvp: outcome, respondedAt: now, declineReason: null, absentAt: null, waitlistedAt: outcome === 'WAITLIST' ? now : null } });
      return { rsvp: outcome };
    });
  }

  /** Telefondan yoklama: kişi oturum kodunu yazar; kod, davetli olduğu açık oturumla eşleşir. */
  async codeCheckIn(access: Access, code: string) {
    const want = normalizeCode(code);
    return this.db.run(access, async (tx) => {
      const now = new Date();
      const mine = await tx.trainingSessionAttendee.findMany({ where: { membershipId: access.membershipId, rsvp: { not: 'DECLINED' } } });
      const sessions = mine.length ? await tx.trainingSession.findMany({ where: { id: { in: mine.map((r) => r.sessionId) }, status: 'PLANNED', checkInCode: want } }) : [];
      const found = sessions.find((x) => checkInOpen(x, now));
      if (!found) {
        throw new BadRequestException(sessions.length ? 'Bu oturumun yoklaması şu an açık değil (başlamadan bir saat önce açılır).' : 'Kod eşleşmedi. Eğitmenin gösterdiği kodu kontrol edin.');
      }
      // Oturum bu arada bitirilmiş ya da son yer dolmuş olabilir: kilitten sonra yeniden okunur.
      await this.lock(tx, found.id);
      const { s, me } = await this.myRow(tx, access, found.id);
      this.requirePlanned(s);
      if (me.checkedInAt) return { sessionId: s.id, title: s.title, already: true };
      if (!holdsSeat(me)) {
        const rows = await tx.trainingSessionAttendee.findMany({ where: { sessionId: s.id, NOT: { id: me.id } } });
        if (!hasRoom(s.capacity, rows)) throw new ConflictException('Kontenjan dolu. Eğitmene haber verin.');
      }
      await tx.trainingSessionAttendee.update({ where: { id: me.id }, data: { checkedInAt: now, checkInMethod: 'CODE', checkedInByName: me.personName, rsvp: 'ACCEPTED', respondedAt: me.respondedAt ?? now, waitlistedAt: null, absentAt: null } });
      await audit(tx, access, { action: 'training.session_checked_in', entityType: 'TRAINING_SESSION', entityId: s.id, meta: { title: s.title, member: me.personName, present: true, method: 'CODE' } });
      return { sessionId: s.id, title: s.title, already: false };
    });
  }

  async feedback(access: Access, id: string, dto: FeedbackDto) {
    return this.db.run(access, async (tx) => {
      const { s, me } = await this.myRow(tx, access, id);
      if (!me.checkedInAt || s.status === 'CANCELLED') throw new ConflictException('Yalnız katıldığınız oturumu değerlendirebilirsiniz.');
      await tx.trainingSessionAttendee.update({ where: { id: me.id }, data: { rating: dto.rating, feedback: dto.comment ? cleanText(dto.comment) : null, feedbackAt: new Date() } });
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Eğitim ihtiyacı
  // ---------------------------------------------------------------------------

  private needVisible(access: Access, n: NeedRowDb, ctx: TrainingCtx): boolean {
    if (n.requestedById === access.membershipId) return true;
    if (!access.has(MANAGE) && !access.has(VIEW)) return false;
    const p = n.membershipId ? ctx.personById.get(n.membershipId) : null;
    if (p && this.training.sees(access, p)) return true;
    if (n.branchId) return this.branchCovered(access, VIEW, n.branchId, ctx) || this.branchCovered(access, MANAGE, n.branchId, ctx);
    return access.scopeOf(VIEW) === 'ACCOUNT' || access.scopeOf(MANAGE) === 'ACCOUNT';
  }

  private needManageable(access: Access, n: { membershipId: string | null; branchId: string | null }, ctx: TrainingCtx): boolean {
    if (!access.has(MANAGE)) return false;
    if (access.scopeOf(MANAGE) === 'ACCOUNT') return true;
    const p = n.membershipId ? ctx.personById.get(n.membershipId) : null;
    if (p && this.training.covers(access, MANAGE, p)) return true;
    return !!n.branchId && this.branchCovered(access, MANAGE, n.branchId, ctx);
  }

  private needView(n: NeedRowDb, ctx: TrainingCtx, links: { courses: Map<string, string>; sessions: Map<string, string> }, canManage: boolean) {
    const b = n.branchId ? ctx.branchById.get(n.branchId) : null;
    return {
      id: n.id,
      subject: n.subject,
      reason: n.reason,
      priority: n.priority,
      priorityLabel: labelText(NEED_PRIORITY_LABEL[n.priority as keyof typeof NEED_PRIORITY_LABEL]) ?? n.priority,
      status: n.status,
      statusLabel: labelText(NEED_STATUS_LABEL[n.status as keyof typeof NEED_STATUS_LABEL]) ?? n.status,
      membershipId: n.membershipId,
      personName: n.membershipId ? (ctx.personById.get(n.membershipId)?.name ?? null) : null,
      branchId: n.branchId,
      branchName: b?.name ?? null,
      requestedByName: n.requestedByName,
      sourceType: n.sourceType,
      sourceId: n.sourceId,
      sourceLabel: n.sourceLabel,
      courseId: n.courseId,
      courseTitle: n.courseId ? (links.courses.get(n.courseId) ?? null) : null,
      sessionId: n.sessionId,
      sessionTitle: n.sessionId ? (links.sessions.get(n.sessionId) ?? null) : null,
      note: n.note,
      createdAt: n.createdAt,
      closedAt: n.closedAt,
      canManage,
    };
  }

  private async needLinks(tx: Tx, rows: NeedRowDb[]) {
    const courses = await this.courseTitles(tx, rows.map((r) => r.courseId));
    const sIds = [...new Set(rows.map((r) => r.sessionId).filter((x): x is string => !!x))];
    const ss = sIds.length ? await tx.trainingSession.findMany({ where: { id: { in: sIds } }, select: { id: true, title: true } }) : [];
    return { courses, sessions: new Map(ss.map((s) => [s.id, s.title])) };
  }

  async needs(access: Access, q: NeedListQueryDto) {
    this.requireRead(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const rows = await tx.trainingNeed.findMany({
        where: {
          ...(q.status ? { status: q.status } : {}),
          ...(q.priority ? { priority: q.priority } : {}),
          ...(q.branchId ? { branchId: q.branchId } : {}),
          ...(q.sourceId ? { sourceId: q.sourceId } : {}),
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 500,
      });
      const visible = rows.filter((n) => this.needVisible(access, n, ctx));
      const links = await this.needLinks(tx, visible);
      const rank: Record<string, number> = { HIGH: 0, MEDIUM: 1, LOW: 2 };
      const items = visible
        .sort((a, b) => Number(a.status !== 'OPEN') - Number(b.status !== 'OPEN') || (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9) || b.createdAt.getTime() - a.createdAt.getTime())
        .map((n) => this.needView(n, ctx, links, this.needManageable(access, n, ctx)));
      const summary = needSummary(visible).map((x) => ({ ...x, branchName: x.branchId ? (ctx.branchById.get(x.branchId)?.name ?? '—') : 'Şubesiz' }));
      return { canManage: access.has(MANAGE), items, summary };
    });
  }

  private async sourceOf(tx: Tx, access: Access, ctx: TrainingCtx, type: string, id: string): Promise<{ branchId: string; label: string }> {
    if (type === 'INSPECTION') {
      const x = await tx.inspection.findUnique({ where: { id }, select: { branchId: true, formName: true, plannedDay: true } });
      if (!x) throw new BadRequestException('Denetim bulunamadı.');
      const day = new Intl.DateTimeFormat('tr-TR', { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(x.plannedDay);
      return { branchId: x.branchId, label: `Denetim: ${x.formName} · ${day}` };
    }
    const c = await tx.posComplaint.findUnique({ where: { id }, select: { branchId: true, number: true, summary: true } });
    if (!c) throw new BadRequestException('Şikâyet bulunamadı.');
    const summary = c.summary.length > 80 ? `${c.summary.slice(0, 77)}…` : c.summary;
    return { branchId: c.branchId, label: `Şikâyet #${c.number}: ${summary}` };
  }

  async createNeed(access: Access, dto: CreateNeedDto) {
    this.requireManage(access);
    if (!!dto.sourceType !== !!dto.sourceId) throw new BadRequestException('Kaynak türü ve kaydı birlikte verilmeli.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      let branchId = dto.branchId ?? null;
      let sourceLabel: string | null = null;
      if (dto.sourceType && dto.sourceId) {
        const src = await this.sourceOf(tx, access, ctx, dto.sourceType, dto.sourceId);
        branchId = branchId ?? src.branchId;
        sourceLabel = src.label;
      }
      if (branchId && !ctx.branchById.get(branchId)) throw new BadRequestException('Şube bulunamadı.');
      if (dto.membershipId && !ctx.personById.get(dto.membershipId)) throw new BadRequestException('Kişi bulunamadı.');
      if (!this.needManageable(access, { membershipId: dto.membershipId ?? null, branchId }, ctx)) throw new ForbiddenException('Bu ihtiyacı açma yetkiniz yok (kişi ya da şube kapsamınızda değil).');
      const name = await this.actorName(tx, access);
      const n = await tx.trainingNeed.create({
        data: {
          accountId: access.accountId,
          membershipId: dto.membershipId ?? null,
          branchId,
          subject: cleanText(dto.subject),
          reason: cleanText(dto.reason),
          priority: dto.priority ?? 'MEDIUM',
          requestedById: access.membershipId,
          requestedByName: name,
          sourceType: dto.sourceType ?? null,
          sourceId: dto.sourceId ?? null,
          sourceLabel,
        },
      });
      await audit(tx, access, { action: 'training.need_created', entityType: 'TRAINING_NEED', entityId: n.id, meta: { subject: n.subject, priority: n.priority, source: sourceLabel } });
      return { id: n.id };
    });
  }

  async updateNeed(access: Access, id: string, dto: UpdateNeedDto) {
    this.requireManage(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const n = await tx.trainingNeed.findUnique({ where: { id } });
      if (!n || !this.needVisible(access, n, ctx)) throw new NotFoundException('İhtiyaç bulunamadı.');
      if (!this.needManageable(access, n, ctx)) throw new ForbiddenException('Bu ihtiyacı değiştirme yetkiniz yok.');
      if (dto.courseId) {
        const c = await tx.trainingCourse.findUnique({ where: { id: dto.courseId }, select: { status: true } });
        if (!c || c.status === 'ARCHIVED') throw new BadRequestException('Kurs bulunamadı.');
      }
      if (dto.sessionId) {
        const s = await tx.trainingSession.findUnique({ where: { id: dto.sessionId }, select: { status: true } });
        if (!s || s.status === 'CANCELLED') throw new BadRequestException('Oturum bulunamadı.');
      }
      const courseId = dto.courseId === undefined ? n.courseId : dto.courseId;
      const sessionId = dto.sessionId === undefined ? n.sessionId : dto.sessionId;
      const linksChanged = dto.courseId !== undefined || dto.sessionId !== undefined;
      let status = dto.status ?? n.status;
      if (!dto.status && linksChanged) status = needStatusAfterLink(n.status, !!(courseId || sessionId));
      const closed = status === 'DONE' || status === 'REJECTED';
      await tx.trainingNeed.update({
        where: { id },
        data: {
          ...(dto.subject !== undefined ? { subject: cleanText(dto.subject) } : {}),
          ...(dto.reason !== undefined ? { reason: cleanText(dto.reason) } : {}),
          ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
          ...(dto.note !== undefined ? { note: dto.note ? cleanText(dto.note) : null } : {}),
          courseId,
          sessionId,
          status,
          closedAt: closed ? (n.closedAt ?? new Date()) : null,
        },
      });
      const changed = Object.keys(dto).filter((k) => (dto as Record<string, unknown>)[k] !== undefined);
      await audit(tx, access, { action: 'training.need_updated', entityType: 'TRAINING_NEED', entityId: id, meta: { subject: n.subject, status, changed } });
      if (status !== n.status && n.requestedById && n.requestedById !== access.membershipId) {
        await notifyLocalized(this.notifications, tx, access.accountId, {
          kind: 'TRAINING_NEED',
          title: (l) => t(l, 'Eğitim ihtiyacınız: {durum}', { durum: needStatusLabel(l, status) }),
          body: n.subject,
          link: '/m/egitim',
          recipients: [n.requestedById],
        });
      }
      return { ok: true };
    });
  }

  async myNeeds(access: Access) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const rows = await tx.trainingNeed.findMany({ where: { requestedById: access.membershipId }, orderBy: { createdAt: 'desc' }, take: 100 });
      const links = await this.needLinks(tx, rows);
      return { items: rows.map((n) => this.needView(n, ctx, links, false)) };
    });
  }

  async createMyNeed(access: Access, dto: MyNeedDto) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.training.context(tx);
      const me = ctx.personById.get(access.membershipId);
      if (!me) throw new ForbiddenException('Hesapta etkin değilsiniz.');
      const open = await tx.trainingNeed.count({ where: { requestedById: access.membershipId, status: 'OPEN' } });
      if (open >= 20) throw new ConflictException('Açık en fazla 20 ihtiyacınız olabilir.');
      const branchId = !me.all && me.branches.length === 1 ? me.branches[0].id : null;
      const n = await tx.trainingNeed.create({
        data: {
          accountId: access.accountId,
          membershipId: me.membershipId,
          branchId,
          subject: cleanText(dto.subject),
          reason: cleanText(dto.reason),
          priority: dto.priority ?? 'MEDIUM',
          requestedById: me.membershipId,
          requestedByName: me.name,
        },
      });
      await audit(tx, access, { action: 'training.need_created', entityType: 'TRAINING_NEED', entityId: n.id, meta: { subject: n.subject, priority: n.priority, self: true } });
      // Kişiyi kapsayan yöneticilere haber ver.
      const managers = (await memberAccesses(tx, access.accountId)).filter((a) => a.membershipId !== me.membershipId && a.has(MANAGE) && coversPerson(a, MANAGE, { all: me.all, branches: me.branches }));
      if (managers.length) {
        await notifyLocalized(this.notifications, tx, access.accountId, {
          kind: 'TRAINING_NEED',
          title: (l) => t(l, 'Yeni eğitim ihtiyacı: {konu}', { konu: n.subject }),
          body: (l) => `${me.name} · ${needPriorityLabel(l, n.priority)}`,
          link: '/panel/egitim?sekme=ihtiyaclar',
          recipients: managers.map((a) => a.membershipId),
        });
      }
      return { id: n.id };
    });
  }
}
