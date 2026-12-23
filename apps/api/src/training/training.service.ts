import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { Audience, audienceIsEmpty, emptyAudience, matchesAudience } from '../ack-documents/ack';
import { detectDocumentFile, maxDocumentFileBytes } from '../ack-documents/ack-file-storage';
import type { UploadedDocumentFile } from '../ack-documents/ack-documents.service';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { fileSlug, pdfDate, PdfReport } from '../pdf/pdf';
import { toCsv } from '../reports/csv';
import { dayIn } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import {
  certificateNumber,
  cleanText,
  dueDayFor,
  gradeQuiz,
  isOverdue,
  latestCertificate,
  lessonsDone,
  MAX_COURSES,
  MAX_LESSONS,
  percentDone,
  PersonTrainingState,
  personState,
  rate,
  safeUrl,
  STATE_LABEL,
  verificationCode,
} from './training';
import { certificatePdf, TrainingFileStorage } from './training-files';
import { CourseBaseDto, CreateCourseDto, LessonDto, QuestionsDto, QuizAnswerDto, TrainingAudienceDto, TrainingReportQueryDto, UpdateCourseDto } from './training.dto';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';

const MANAGE = 'PERSONNEL_MANAGE';
const VIEW = 'PERSONNEL_VIEW';
const DEFAULT_TZ = 'Europe/Istanbul';
const DAY_MS = 86_400_000;

const COURSE_INCLUDE = {} as const;

export interface PersonRow {
  membershipId: string;
  name: string;
  roleId: string;
  roleName: string;
  isOwner: boolean;
  joinedAt: Date;
  all: boolean;
  branches: WorkBranch[];
}

type Ctx = TrainingCtx;

export interface TrainingCtx {
  people: PersonRow[];
  personById: Map<string, PersonRow>;
  branches: WorkBranch[];
  branchById: Map<string, WorkBranch>;
  businessName: string;
  tz: string;
  today: string;
  now: Date;
}

type CourseRow = Prisma.TrainingCourseGetPayload<object>;
type LessonRow = Prisma.TrainingLessonGetPayload<object>;
type QuestionRow = Prisma.TrainingQuestionGetPayload<object>;
type ProgressRow = Prisma.TrainingProgressGetPayload<object>;
export type CertRow = Prisma.TrainingCertificateGetPayload<object>;

export interface Course {
  row: CourseRow;
  audience: Audience;
  lessons: LessonRow[];
  questions: QuestionRow[];
}

const uniq = (ids: string[] | undefined) => [...new Set(ids ?? [])];
/** Dışa aktarımdaki durum metni istek dilinde (Türkçesi STATE_LABEL ve "Süresi geçti" ile aynı). */
function stateText(l: Lang, overdue: boolean, state: PersonTrainingState): string {
  if (overdue) return t(l, 'Süresi geçti');
  switch (state) {
    case 'NOT_STARTED': return t(l, 'Başlamadı');
    case 'IN_PROGRESS': return t(l, 'Devam ediyor');
    case 'QUIZ': return t(l, 'Sınav bekliyor');
    case 'FAILED': return t(l, 'Sınavı geçemedi');
    case 'COMPLETED': return t(l, 'Tamamladı');
    case 'EXPIRED': return t(l, 'Sertifika süresi doldu');
    default: return STATE_LABEL[state];
  }
}

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

function audienceFromDto(dto: TrainingAudienceDto | undefined): Audience {
  if (!dto) return emptyAudience();
  return { all: dto.all === true, businessIds: uniq(dto.businessIds), branchIds: uniq(dto.branchIds), roleIds: uniq(dto.roleIds), membershipIds: uniq(dto.membershipIds) };
}

const optionsOf = (q: QuestionRow): string[] => (Array.isArray(q.options) ? (q.options as unknown[]).map(String) : []);

/**
 * Eğitim modülü (kapanış turu, k-egitim).
 *
 * Yönetici (PERSONNEL_MANAGE) kurs hazırlar: dersler (metin, bağlantı,
 * dosya), kısa sınav, hedef kitle (işletme, şube, rol ya da kişi), süre ve
 * sertifika geçerliliği; yayınlar. Hedef kitledeki kişi kursu kendi
 * ekranından açar, dersleri bitirir, sınavı geçer ve sertifikasını PDF olarak
 * alır. Rapor ve kişi durumlarını PERSONNEL_VIEW ya da PERSONNEL_MANAGE ile
 * kişiyi kapsayan yönetici görür.
 *
 * "Atanmış kişi" bir satır olarak saklanmaz; hedef kitleden her okumada
 * hesaplanır. Sonradan katılan ya da rolü, şubesi değişen kişi kendiliğinden
 * doğru kursları görür; süresi katıldığı günden başlar.
 */
@Injectable()
export class TrainingService {
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: TrainingFileStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // Ortak yükleme ve yetki
  // ---------------------------------------------------------------------------

  async context(tx: Tx): Promise<Ctx> {
    const branches = await activeBranches(tx);
    const rows = await tx.membership.findMany({
      where: { status: 'ACTIVE' },
      include: { user: { select: { fullName: true } }, role: { select: { name: true, isOwner: true } }, units: { select: { businessId: true, branchId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const people: PersonRow[] = rows.map((m) => {
      const wp = expandUnits(m.units, branches);
      return { membershipId: m.id, name: m.user.fullName, roleId: m.roleId, roleName: m.role.name, isOwner: m.role.isOwner, joinedAt: m.createdAt, all: wp.all, branches: wp.branches };
    });
    const first = await tx.business.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { name: true, timezone: true } });
    const tz = first?.timezone ?? DEFAULT_TZ;
    const now = this.now();
    return {
      people,
      personById: new Map(people.map((p) => [p.membershipId, p])),
      branches,
      branchById: new Map(branches.map((b) => [b.id, b])),
      businessName: first?.name ?? '',
      tz,
      today: dayIn(now, tz),
      now,
    };
  }

  covers(access: Access, permission: string, p: PersonRow): boolean {
    return access.has(permission) && coversPerson(access, permission, { all: p.all, branches: p.branches });
  }

  sees(access: Access, p: PersonRow): boolean {
    return this.covers(access, VIEW, p) || this.covers(access, MANAGE, p);
  }

  /** Yönetici hedef kitlenin tamamını kapsıyor mu (ack belgeleriyle aynı kural)? */
  private audienceWithinScope(access: Access, a: Audience, ctx: Ctx): boolean {
    if (!access.has(MANAGE)) return false;
    if (access.scopeOf(MANAGE) === 'ACCOUNT') return true;
    if (a.all) return false;
    if (a.businessIds.length + a.branchIds.length === 0 && a.roleIds.length > 0) return false;
    for (const id of a.businessIds) if (!access.coversBusiness(MANAGE, id)) return false;
    for (const id of a.branchIds) {
      const b = ctx.branchById.get(id);
      if (!b || !access.coversBranch(MANAGE, b)) return false;
    }
    for (const id of a.membershipIds) {
      const p = ctx.personById.get(id);
      if (!p || !this.covers(access, MANAGE, p)) return false;
    }
    return true;
  }

  canManage(access: Access, c: Course, ctx: Ctx): boolean {
    if (!access.has(MANAGE)) return false;
    if (access.scopeOf(MANAGE) === 'ACCOUNT') return true;
    if (audienceIsEmpty(c.audience)) return c.row.createdById === access.membershipId;
    return this.audienceWithinScope(access, c.audience, ctx);
  }

  private audiencePeople(c: Course, ctx: Ctx): PersonRow[] {
    return ctx.people.filter((p) => matchesAudience(c.audience, p));
  }

  private canSee(access: Access, c: Course, ctx: Ctx): boolean {
    if (this.canManage(access, c, ctx)) return true;
    if (c.row.status === 'DRAFT') return false;
    if (!access.has(VIEW) && !access.has(MANAGE)) return false;
    return this.audiencePeople(c, ctx).some((p) => this.sees(access, p));
  }

  private async loadCourses(tx: Tx, where: Prisma.TrainingCourseWhereInput): Promise<Course[]> {
    const rows = await tx.trainingCourse.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: MAX_COURSES, ...COURSE_INCLUDE });
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [aud, lessons, questions] = await Promise.all([
      tx.trainingAudience.findMany({ where: { courseId: { in: ids } } }),
      tx.trainingLesson.findMany({ where: { courseId: { in: ids } }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] }),
      tx.trainingQuestion.findMany({ where: { courseId: { in: ids } }, orderBy: [{ position: 'asc' }] }),
    ]);
    return rows.map((row) => {
      const a = emptyAudience();
      a.all = row.audienceAll;
      for (const r of aud.filter((x) => x.courseId === row.id)) {
        if (r.businessId) a.businessIds.push(r.businessId);
        else if (r.branchId) a.branchIds.push(r.branchId);
        else if (r.roleId) a.roleIds.push(r.roleId);
        else if (r.membershipId) a.membershipIds.push(r.membershipId);
      }
      return { row, audience: a, lessons: lessons.filter((l) => l.courseId === row.id), questions: questions.filter((q) => q.courseId === row.id) };
    });
  }

  async loadCourse(tx: Tx, id: string): Promise<Course> {
    const [c] = await this.loadCourses(tx, { id });
    if (!c) throw new NotFoundException('Kurs bulunamadı.');
    return c;
  }

  private async managed(tx: Tx, access: Access, id: string): Promise<{ c: Course; ctx: Ctx }> {
    const ctx = await this.context(tx);
    const c = await this.loadCourse(tx, id);
    if (!this.canSee(access, c, ctx)) throw new NotFoundException('Kurs bulunamadı.');
    if (!this.canManage(access, c, ctx)) throw new ForbiddenException('Bu kursun hedef kitlesi yetki kapsamınızı aşıyor; kursu değiştiremezsiniz.');
    return { c, ctx };
  }

  private actorName(access: Access, ctx: Ctx): string {
    return ctx.personById.get(access.membershipId)?.name ?? 'Yönetici';
  }

  /** Kursun kişi durumları (ilerleme ve sertifikalardan). */
  private async statuses(tx: Tx, courses: Course[], ctx: Ctx, people?: (c: Course) => PersonRow[]) {
    const ids = courses.map((c) => c.row.id);
    const [progress, certs] = ids.length
      ? await Promise.all([tx.trainingProgress.findMany({ where: { courseId: { in: ids } } }), tx.trainingCertificate.findMany({ where: { courseId: { in: ids } } })])
      : [[], []];
    const pKey = (c: string, m: string) => `${c}:${m}`;
    const pMap = new Map(progress.map((p) => [pKey(p.courseId, p.membershipId), p]));
    const cMap = new Map<string, CertRow[]>();
    for (const x of certs) if (x.courseId) cMap.set(pKey(x.courseId, x.membershipId), [...(cMap.get(pKey(x.courseId, x.membershipId)) ?? []), x]);
    return (c: Course) =>
      (people ? people(c) : this.audiencePeople(c, ctx)).map((person) => this.personStatus(c, ctx, person, pMap.get(pKey(c.row.id, person.membershipId)) ?? null, cMap.get(pKey(c.row.id, person.membershipId)) ?? []));
  }

  private personStatus(c: Course, ctx: Ctx, person: PersonRow, progress: ProgressRow | null, certs: CertRow[]) {
    const lessonIds = c.lessons.map((l) => l.id);
    const certificate = latestCertificate(certs);
    const state: PersonTrainingState = personState({ lessonIds, questionCount: c.questions.length, maxAttempts: c.row.maxAttempts, progress, certificate, now: ctx.now });
    const dueDay = dueDayFor({ dueDays: c.row.dueDays, publishedDay: c.row.publishedAt ? dayIn(c.row.publishedAt, ctx.tz) : null, joinedDay: dayIn(person.joinedAt, ctx.tz) });
    return {
      person,
      progress,
      certificate,
      state,
      dueDay,
      overdue: isOverdue(state, dueDay, ctx.today),
      percent: percentDone({ lessonIds, questionCount: c.questions.length, progress }),
      lessonsDone: lessonsDone(lessonIds, progress),
    };
  }

  private statusView(s: ReturnType<TrainingService['personStatus']>) {
    return {
      membershipId: s.person.membershipId,
      name: s.person.name,
      roleName: s.person.roleName,
      branchNames: s.person.all ? [] : s.person.branches.map((b) => b.name),
      state: s.state,
      stateLabel: s.overdue ? 'Süresi geçti' : STATE_LABEL[s.state],
      percent: s.percent,
      lessonsDone: s.lessonsDone,
      attempts: s.progress?.attempts ?? 0,
      bestScore: s.progress?.bestScore ?? null,
      startedAt: s.progress?.startedAt ?? null,
      completedAt: s.progress?.completedAt ?? null,
      dueDay: s.dueDay,
      overdue: s.overdue,
      certificate: s.certificate ? { id: s.certificate.id, number: s.certificate.number, issuedAt: s.certificate.issuedAt, expiresAt: s.certificate.expiresAt } : null,
    };
  }

  private audienceSummary(a: Audience, names: { business: Map<string, string>; branch: Map<string, string>; role: Map<string, string> }, ctx: Ctx): string {
    if (a.all) return a.membershipIds.length ? `Herkes ve ${a.membershipIds.length} kişi` : 'Herkes';
    const parts: string[] = [];
    const units = [...a.businessIds.map((id) => names.business.get(id)), ...a.branchIds.map((id) => names.branch.get(id))].filter((n): n is string => !!n);
    const roles = a.roleIds.map((id) => names.role.get(id)).filter((n): n is string => !!n);
    if (units.length) parts.push(units.slice(0, 3).join(', ') + (units.length > 3 ? ` +${units.length - 3}` : ''));
    if (roles.length) parts.push(roles.slice(0, 3).join(', ') + (roles.length > 3 ? ` +${roles.length - 3}` : ''));
    if (a.membershipIds.length) {
      const people = a.membershipIds.map((id) => ctx.personById.get(id)?.name).filter((n): n is string => !!n);
      parts.push(people.length <= 2 && parts.length === 0 ? people.join(', ') : `${a.membershipIds.length} kişi`);
    }
    return parts.length ? parts.join(' · ') : 'Seçilmedi';
  }

  private async nameMaps(tx: Tx) {
    const [businesses, branches, roles] = await Promise.all([
      tx.business.findMany({ select: { id: true, name: true } }),
      tx.branch.findMany({ select: { id: true, name: true } }),
      tx.role.findMany({ select: { id: true, name: true } }),
    ]);
    return { business: new Map(businesses.map((b) => [b.id, b.name])), branch: new Map(branches.map((b) => [b.id, b.name])), role: new Map(roles.map((r) => [r.id, r.name])) };
  }

  private lessonView(l: LessonRow) {
    return { id: l.id, title: l.title, kind: l.kind, body: l.body, url: l.url, minutes: l.minutes, file: l.fileKey ? { name: l.fileName, mime: l.fileMime, size: l.fileSize } : null };
  }

  // ---------------------------------------------------------------------------
  // Yönetici: kurslar
  // ---------------------------------------------------------------------------

  /** Hedef kitle seçenekleri: yöneticinin kapsadığı işletme, şube, rol ve kişiler. */
  async options(access: Access) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Eğitimleri görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const businesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
      const roles = await tx.role.findMany({ where: { isOwner: false }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
      return {
        accountScope: access.scopeOf(MANAGE) === 'ACCOUNT',
        businesses: businesses.filter((b) => access.coversBusiness(MANAGE, b.id)),
        branches: ctx.branches.filter((b) => access.coversBranch(MANAGE, b) || access.coversBranch(VIEW, b)).map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName })),
        roles,
        people: ctx.people.filter((p) => !p.isOwner && this.sees(access, p)).map((p) => ({ id: p.membershipId, name: p.name, roleName: p.roleName })),
      };
    });
  }

  async list(access: Access, status?: string) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Eğitimleri görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const courses = (await this.loadCourses(tx, status ? { status } : {})).filter((c) => this.canSee(access, c, ctx));
      const names = await this.nameMaps(tx);
      const of = await this.statuses(tx, courses, ctx, (c) => this.audiencePeople(c, ctx).filter((p) => this.sees(access, p)));
      return courses.map((c) => {
        const st = of(c);
        return {
          id: c.row.id,
          title: c.row.title,
          category: c.row.category,
          status: c.row.status,
          publishedAt: c.row.publishedAt,
          lessonCount: c.lessons.length,
          questionCount: c.questions.length,
          minutes: c.lessons.reduce((s, l) => s + l.minutes, 0),
          audienceSummary: this.audienceSummary(c.audience, names, ctx),
          canManage: this.canManage(access, c, ctx),
          counts: {
            assigned: st.length,
            completed: st.filter((s) => s.state === 'COMPLETED').length,
            inProgress: st.filter((s) => ['IN_PROGRESS', 'QUIZ'].includes(s.state)).length,
            overdue: st.filter((s) => s.overdue).length,
            expired: st.filter((s) => s.state === 'EXPIRED').length,
          },
        };
      });
    });
  }

  async detail(access: Access, id: string) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Eğitimleri görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const c = await this.loadCourse(tx, id);
      if (!this.canSee(access, c, ctx)) throw new NotFoundException('Kurs bulunamadı.');
      const names = await this.nameMaps(tx);
      const of = await this.statuses(tx, [c], ctx, (x) => this.audiencePeople(x, ctx).filter((p) => this.sees(access, p)));
      return {
        id: c.row.id,
        title: c.row.title,
        description: c.row.description,
        category: c.row.category,
        status: c.row.status,
        passScore: c.row.passScore,
        maxAttempts: c.row.maxAttempts,
        dueDays: c.row.dueDays,
        certificateValidDays: c.row.certificateValidDays,
        publishedAt: c.row.publishedAt,
        createdByName: c.row.createdByName,
        audience: c.audience,
        audienceSummary: this.audienceSummary(c.audience, names, ctx),
        canManage: this.canManage(access, c, ctx),
        lessons: c.lessons.map((l) => this.lessonView(l)),
        questions: c.questions.map((q) => ({ id: q.id, text: q.text, options: optionsOf(q), correctIndex: q.correctIndex, explanation: q.explanation })),
        people: of(c)
          .map((s) => this.statusView(s))
          .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.name.localeCompare(b.name, 'tr')),
      };
    });
  }

  private settings(dto: CourseBaseDto): Prisma.TrainingCourseUncheckedUpdateInput {
    const out: Prisma.TrainingCourseUncheckedUpdateInput = {};
    if (dto.description !== undefined) out.description = cleanText(dto.description, 5000);
    if (dto.category !== undefined) out.category = cleanText(dto.category ?? '', 60) || null;
    if (dto.passScore !== undefined) out.passScore = dto.passScore;
    if (dto.maxAttempts !== undefined) out.maxAttempts = dto.maxAttempts;
    if (dto.dueDays !== undefined) out.dueDays = dto.dueDays;
    if (dto.certificateValidDays !== undefined) out.certificateValidDays = dto.certificateValidDays;
    return out;
  }

  private async writeAudience(tx: Tx, access: Access, courseId: string, a: Audience, ctx: Ctx) {
    if (!audienceIsEmpty(a) && !this.audienceWithinScope(access, a, ctx)) throw new ForbiddenException('Seçilen hedef kitle yetki kapsamınızı aşıyor.');
    for (const id of a.branchIds) if (!ctx.branchById.has(id)) throw new BadRequestException('Şube bulunamadı.');
    for (const id of a.membershipIds) if (!ctx.personById.has(id)) throw new BadRequestException('Kişi bulunamadı.');
    await tx.trainingAudience.deleteMany({ where: { courseId } });
    const rows = [
      ...a.businessIds.map((businessId) => ({ businessId })),
      ...a.branchIds.map((branchId) => ({ branchId })),
      ...a.roleIds.map((roleId) => ({ roleId })),
      ...a.membershipIds.map((membershipId) => ({ membershipId })),
    ];
    if (rows.length) await tx.trainingAudience.createMany({ data: rows.map((r) => ({ ...r, accountId: access.accountId, courseId })) });
    await tx.trainingCourse.update({ where: { id: courseId }, data: { audienceAll: a.all } });
  }

  async create(access: Access, dto: CreateCourseDto) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const title = cleanText(dto.title, 160);
      if (title.length < 3) throw new BadRequestException('Kurs adı en az 3 karakter olmalı.');
      const count = await tx.trainingCourse.count({ where: { status: { not: 'ARCHIVED' } } });
      if (count >= MAX_COURSES) throw new ConflictException(tmsg('En fazla {sayi} etkin kurs olabilir.', { sayi: MAX_COURSES }));
      const row = await tx.trainingCourse.create({
        data: { ...(this.settings(dto) as Prisma.TrainingCourseUncheckedCreateInput), accountId: access.accountId, title, createdById: access.membershipId, createdByName: this.actorName(access, ctx) },
      });
      await this.writeAudience(tx, access, row.id, audienceFromDto(dto.audience), ctx);
      await audit(tx, access, { action: 'training.course_created', entityType: 'TRAINING_COURSE', entityId: row.id, meta: { title } });
      return { id: row.id };
    });
  }

  async update(access: Access, id: string, dto: UpdateCourseDto) {
    return this.db.run(access, async (tx) => {
      const { c, ctx } = await this.managed(tx, access, id);
      if (c.row.status === 'ARCHIVED') throw new ConflictException('Kaldırılmış kurs değiştirilemez; önce geri alın.');
      const data = this.settings(dto);
      if (dto.title !== undefined) {
        const title = cleanText(dto.title, 160);
        if (title.length < 3) throw new BadRequestException('Kurs adı en az 3 karakter olmalı.');
        data.title = title;
      }
      await tx.trainingCourse.update({ where: { id }, data });
      if (dto.audience) {
        const a = audienceFromDto(dto.audience);
        if (c.row.status === 'PUBLISHED' && audienceIsEmpty(a)) throw new BadRequestException('Yayındaki kursun hedef kitlesi boş bırakılamaz.');
        await this.writeAudience(tx, access, id, a, ctx);
        if (c.row.status === 'PUBLISHED') {
          // Yeni eklenen kişilere haber ver.
          const before = new Set(this.audiencePeople(c, ctx).map((p) => p.membershipId));
          const added = ctx.people.filter((p) => matchesAudience(a, p) && !before.has(p.membershipId));
          await this.notifyAssigned(tx, access, { ...c, audience: a }, added);
        }
      }
      await audit(tx, access, { action: 'training.course_updated', entityType: 'TRAINING_COURSE', entityId: id, meta: { title: c.row.title } });
      return { ok: true };
    });
  }

  private async notifyAssigned(tx: Tx, access: Access, c: Course, people: PersonRow[]) {
    if (people.length === 0) return;
    const dueDays = c.row.dueDays;
    await notifyLocalized(this.notifications, tx, access.accountId, {
      kind: 'TRAINING_ASSIGNED',
      title: (l) => t(l, 'Yeni eğitim: {kurs}', { kurs: c.row.title }),
      body: (l) => t(l, 'Eğitimlerim ekranından başlayabilirsiniz.') + (dueDays ? ` ${t(l, '{gun} gün içinde tamamlayın.', { gun: dueDays })}` : ''),
      link: `/m/egitim/${c.row.id}`,
      recipients: people.map((p) => p.membershipId),
      exclude: access.membershipId,
    });
  }

  async publish(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c, ctx } = await this.managed(tx, access, id);
      if (c.row.status === 'PUBLISHED') throw new ConflictException('Kurs zaten yayında.');
      if (c.lessons.length === 0 && c.questions.length === 0) throw new BadRequestException('Yayından önce en az bir ders ya da sınav sorusu ekleyin.');
      if (audienceIsEmpty(c.audience)) throw new BadRequestException('Yayından önce hedef kitleyi seçin.');
      const emptyFile = c.lessons.find((l) => l.kind === 'FILE' && !l.fileKey);
      if (emptyFile) throw new BadRequestException(tmsg('"{ders}" dersine dosya yüklenmedi.', { ders: emptyFile.title }));
      const restored = c.row.status === 'ARCHIVED';
      await tx.trainingCourse.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: c.row.publishedAt ?? ctx.now } });
      const people = this.audiencePeople(c, ctx);
      if (!restored) await this.notifyAssigned(tx, access, c, people);
      await audit(tx, access, { action: restored ? 'training.course_restored' : 'training.course_published', entityType: 'TRAINING_COURSE', entityId: id, meta: { title: c.row.title, people: people.length } });
      return { ok: true, assigned: people.length };
    });
  }

  async archive(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      if (c.row.status !== 'PUBLISHED') throw new ConflictException('Yalnız yayındaki kurs kaldırılabilir; taslağı silebilirsiniz.');
      await tx.trainingCourse.update({ where: { id }, data: { status: 'ARCHIVED' } });
      await audit(tx, access, { action: 'training.course_archived', entityType: 'TRAINING_COURSE', entityId: id, meta: { title: c.row.title } });
      return { ok: true };
    });
  }

  async remove(access: Access, id: string) {
    const keys = await this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      if (c.row.status !== 'DRAFT') throw new ConflictException('Yalnız taslak kurs silinebilir; yayındaki kursu kaldırın.');
      if (await tx.trainingProgress.count({ where: { courseId: id } })) throw new ConflictException('Bu kursta ilerleme kaydı var; silinemez.');
      await tx.trainingCourse.delete({ where: { id } });
      await audit(tx, access, { action: 'training.course_deleted', entityType: 'TRAINING_COURSE', entityId: id, meta: { title: c.row.title } });
      return c.lessons.map((l) => l.fileKey);
    });
    await this.storage.remove(keys);
  }

  // ---------------------------------------------------------------------------
  // Yönetici: dersler ve sınav
  // ---------------------------------------------------------------------------

  private lessonData(dto: LessonDto) {
    const title = cleanText(dto.title, 160);
    if (!title) throw new BadRequestException('Ders adı boş olamaz.');
    const body = cleanText(dto.body, 50_000);
    let url: string | null = null;
    if (dto.kind === 'LINK') {
      url = safeUrl(dto.url);
      if (!url) throw new BadRequestException('Bağlantı dersi için http(s) ile başlayan geçerli bir adres yazın.');
    }
    if (dto.kind === 'TEXT' && !body) throw new BadRequestException('Metin dersinin içeriği boş olamaz.');
    return { title, kind: dto.kind, body, url, minutes: dto.minutes ?? 0 };
  }

  async addLesson(access: Access, id: string, dto: LessonDto) {
    return this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      if (c.row.status === 'ARCHIVED') throw new ConflictException('Kaldırılmış kursa ders eklenemez.');
      if (c.lessons.length >= MAX_LESSONS) throw new ConflictException(tmsg('Bir kursta en fazla {sayi} ders olabilir.', { sayi: MAX_LESSONS }));
      const position = c.lessons.reduce((m, l) => Math.max(m, l.position), -1) + 1;
      const row = await tx.trainingLesson.create({ data: { accountId: access.accountId, courseId: id, position, ...this.lessonData(dto) } });
      return this.lessonView(row);
    });
  }

  async updateLesson(access: Access, id: string, lessonId: string, dto: LessonDto) {
    const old = await this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      const l = c.lessons.find((x) => x.id === lessonId);
      if (!l) throw new NotFoundException('Ders bulunamadı.');
      const data = this.lessonData(dto);
      const dropFile = l.fileKey && data.kind !== 'FILE';
      await tx.trainingLesson.update({ where: { id: lessonId }, data: { ...data, ...(dropFile ? { fileKey: null, fileName: null, fileMime: null, fileSize: null } : {}) } });
      return dropFile ? l.fileKey : null;
    });
    await this.storage.remove([old]);
    return { ok: true };
  }

  async removeLesson(access: Access, id: string, lessonId: string) {
    const key = await this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      const l = c.lessons.find((x) => x.id === lessonId);
      if (!l) throw new NotFoundException('Ders bulunamadı.');
      if (c.row.status === 'PUBLISHED' && c.lessons.length === 1 && c.questions.length === 0) throw new ConflictException('Yayındaki kursun son dersi silinemez.');
      await tx.trainingLesson.delete({ where: { id: lessonId } });
      return l.fileKey;
    });
    await this.storage.remove([key]);
  }

  async orderLessons(access: Access, id: string, ids: string[]) {
    return this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      const known = new Set(c.lessons.map((l) => l.id));
      if (ids.length !== known.size || !ids.every((x) => known.has(x)) || new Set(ids).size !== ids.length) throw new BadRequestException('Sıra, kursun bütün derslerini bir kez içermeli.');
      for (const [i, lessonId] of ids.entries()) await tx.trainingLesson.update({ where: { id: lessonId }, data: { position: i } });
      return { ok: true };
    });
  }

  async attachFile(access: Access, id: string, lessonId: string, file: UploadedDocumentFile | undefined) {
    if (!file?.buffer?.length) throw new BadRequestException('Dosya seçilmedi.');
    if (file.size > maxDocumentFileBytes()) throw new PayloadTooLargeException('Dosya çok büyük.');
    const kind = detectDocumentFile(file.buffer);
    if (!kind) throw new BadRequestException('Yalnız PDF ya da görsel (JPEG, PNG, WebP) yüklenebilir.');
    const fileName = cleanText(file.originalname ?? '', 120).replace(/[\\/]/g, '_') || `ders.${kind.ext}`;
    const key = TrainingFileStorage.keyFor(access.accountId, id, randomUUID(), kind.ext);
    // Önce yetki: dosya yazılmadan önce ders ve kurs denetlenir.
    await this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      const l = c.lessons.find((x) => x.id === lessonId);
      if (!l) throw new NotFoundException('Ders bulunamadı.');
      if (l.kind !== 'FILE') throw new BadRequestException('Dosya yalnız dosya dersine yüklenir.');
    });
    await this.storage.save(key, file.buffer);
    try {
      const old = await this.db.run(access, async (tx) => {
        const l = await tx.trainingLesson.findUnique({ where: { id: lessonId } });
        if (!l) throw new NotFoundException('Ders bulunamadı.');
        await tx.trainingLesson.update({ where: { id: lessonId }, data: { fileKey: key, fileName, fileMime: kind.mime, fileSize: file.size } });
        return l.fileKey;
      });
      await this.storage.remove([old]);
    } catch (e) {
      await this.storage.remove([key]);
      throw e;
    }
    return { name: fileName, mime: kind.mime, size: file.size };
  }

  async lessonFile(access: Access, id: string, lessonId: string) {
    const l = await this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const c = await this.loadCourse(tx, id);
      if (!this.canSee(access, c, ctx)) throw new NotFoundException('Kurs bulunamadı.');
      return c.lessons.find((x) => x.id === lessonId) ?? null;
    });
    return this.readLessonFile(l);
  }

  private async readLessonFile(l: LessonRow | null) {
    if (!l?.fileKey) throw new NotFoundException('Dosya bulunamadı.');
    return { data: await this.storage.read(l.fileKey), mime: l.fileMime ?? 'application/octet-stream', name: l.fileName ?? 'ders' };
  }

  async setQuestions(access: Access, id: string, dto: QuestionsDto) {
    return this.db.run(access, async (tx) => {
      const { c } = await this.managed(tx, access, id);
      if (c.row.status === 'ARCHIVED') throw new ConflictException('Kaldırılmış kurs değiştirilemez.');
      const rows = dto.questions.map((q, i) => {
        const options = q.options.map((o) => cleanText(o, 200)).filter(Boolean);
        if (options.length < 2) throw new BadRequestException(tmsg('{no}. soruda en az iki şık olmalı.', { no: i + 1 }));
        if (q.correctIndex >= options.length) throw new BadRequestException(tmsg('{no}. sorunun doğru şıkkı geçersiz.', { no: i + 1 }));
        const text = cleanText(q.text, 500);
        if (text.length < 3) throw new BadRequestException(tmsg('{no}. sorunun metni çok kısa.', { no: i + 1 }));
        return { accountId: access.accountId, courseId: id, position: i, text, options, correctIndex: q.correctIndex, explanation: cleanText(q.explanation, 500) || null };
      });
      if (c.row.status === 'PUBLISHED' && rows.length === 0 && c.lessons.length === 0) throw new ConflictException('Yayındaki kurs boş kalamaz.');
      await tx.trainingQuestion.deleteMany({ where: { courseId: id } });
      if (rows.length) await tx.trainingQuestion.createMany({ data: rows });
      return { count: rows.length };
    });
  }

  /** Deneme hakkı biten kişiye yeni hak (denemeler geçmişte kalır). */
  async resetAttempts(access: Access, id: string, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const { c, ctx } = await this.managed(tx, access, id);
      const person = ctx.personById.get(membershipId);
      if (!person || !this.covers(access, MANAGE, person)) throw new NotFoundException('Kişi bulunamadı.');
      const p = await tx.trainingProgress.findUnique({ where: { courseId_membershipId: { courseId: id, membershipId } } });
      if (!p || p.completedAt) throw new ConflictException('Bu kişinin yenilenecek bir sınav hakkı yok.');
      await tx.trainingProgress.update({ where: { id: p.id }, data: { attempts: 0 } });
      await audit(tx, access, { action: 'training.attempts_reset', entityType: 'TRAINING_COURSE', entityId: id, meta: { title: c.row.title, member: person.name } });
      return { ok: true };
    });
  }

  // ---------------------------------------------------------------------------
  // Sertifikalar
  // ---------------------------------------------------------------------------

  certView(x: CertRow, ctx: Ctx) {
    const valid = !x.revokedAt && (!x.expiresAt || x.expiresAt > ctx.now);
    return {
      id: x.id,
      number: x.number,
      courseId: x.courseId,
      courseTitle: x.courseTitle,
      personName: x.personName,
      score: x.score,
      issuedAt: x.issuedAt,
      expiresAt: x.expiresAt,
      revokedAt: x.revokedAt,
      valid,
      validity: x.revokedAt ? 'İptal edildi' : x.expiresAt && x.expiresAt <= ctx.now ? 'Süresi doldu' : 'Geçerli',
      verification: verificationCode(x),
    };
  }

  async verify(access: Access, number: string) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Sertifikaları görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const x = await tx.trainingCertificate.findUnique({ where: { accountId_number: { accountId: access.accountId, number: number.toUpperCase() } } });
      const person = x ? ctx.personById.get(x.membershipId) : null;
      // Hesaptan ayrılmış kişinin sertifikasını yalnız hesap kapsamındaki yönetici görür.
      const visible = x && (person ? this.sees(access, person) : access.scopeOf(VIEW) === 'ACCOUNT' || access.scopeOf(MANAGE) === 'ACCOUNT');
      if (!x || !visible) throw new NotFoundException('Bu numarada sertifika bulunamadı.');
      return this.certView(x, ctx);
    });
  }

  async revoke(access: Access, certId: string) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const x = await tx.trainingCertificate.findUnique({ where: { id: certId } });
      const person = x ? ctx.personById.get(x.membershipId) : null;
      if (!x || !person || !this.covers(access, MANAGE, person)) throw new NotFoundException('Sertifika bulunamadı.');
      if (x.revokedAt) throw new ConflictException('Sertifika zaten iptal edilmiş.');
      await tx.trainingCertificate.update({ where: { id: certId }, data: { revokedAt: ctx.now } });
      // Kişi eğitimi yeniden tamamlamalı.
      if (x.courseId) await tx.trainingProgress.updateMany({ where: { courseId: x.courseId, membershipId: x.membershipId }, data: { completedAt: null, passedAt: null, attempts: 0 } });
      await audit(tx, access, { action: 'training.certificate_revoked', entityType: 'TRAINING_CERTIFICATE', entityId: certId, meta: { number: x.number, member: x.personName } });
      return { ok: true };
    });
  }

  private async renderCert(x: CertRow, ctx: Ctx, lang: Lang = 'tr') {
    const data = await certificatePdf({
      number: x.number,
      personName: x.personName,
      courseTitle: x.courseTitle,
      businessName: ctx.businessName,
      issuedAt: x.issuedAt,
      expiresAt: x.expiresAt,
      score: x.score,
      verification: verificationCode(x),
      revoked: !!x.revokedAt,
      timeZone: ctx.tz,
      lang,
    });
    return { data, mime: 'application/pdf', name: `sertifika-${fileSlug(x.personName)}-${x.number}.pdf` };
  }

  async certificateFile(access: Access, certId: string, lang: Lang = 'tr') {
    const { x, ctx } = await this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const x = await tx.trainingCertificate.findUnique({ where: { id: certId } });
      const person = x ? ctx.personById.get(x.membershipId) : null;
      const mine = x?.membershipId === access.membershipId;
      if (!x || !(mine || (person && this.sees(access, person)))) throw new NotFoundException('Sertifika bulunamadı.');
      return { x, ctx };
    });
    return this.renderCert(x, ctx, lang);
  }

  // ---------------------------------------------------------------------------
  // Tamamlama raporu
  // ---------------------------------------------------------------------------

  async report(access: Access, q: TrainingReportQueryDto) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Eğitim raporunu görme yetkiniz yok.');
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      let courses = (await this.loadCourses(tx, { status: 'PUBLISHED', ...(q.courseId ? { id: q.courseId } : {}) })).filter((c) => this.canSee(access, c, ctx));
      courses = courses.sort((a, b) => a.row.title.localeCompare(b.row.title, 'tr'));
      const branch = q.branchId ? ctx.branchById.get(q.branchId) : null;
      if (q.branchId && !branch) throw new NotFoundException('Şube bulunamadı.');
      const inBranch = (p: PersonRow) => !branch || p.branches.some((b) => b.id === branch.id);
      // Kapsam dışındaki şube (görülebilen kimse de orada çalışmıyorsa) olmayan şube gibidir; adı dönmez.
      if (branch && ![MANAGE, VIEW, 'BRANCH_VIEW'].some((p) => access.coversBranch(p, branch)) && !ctx.people.some((p) => this.sees(access, p) && inBranch(p))) {
        throw new NotFoundException('Şube bulunamadı.');
      }
      const of = await this.statuses(tx, courses, ctx, (c) => this.audiencePeople(c, ctx).filter((p) => this.sees(access, p) && inBranch(p)));
      const rows = courses.flatMap((c) => of(c).map((s) => ({ course: c, s })));
      const summarize = (list: typeof rows) => {
        const assigned = list.length;
        const completed = list.filter((r) => r.s.state === 'COMPLETED').length;
        return {
          assigned,
          completed,
          inProgress: list.filter((r) => ['IN_PROGRESS', 'QUIZ', 'FAILED'].includes(r.s.state)).length,
          notStarted: list.filter((r) => r.s.state === 'NOT_STARTED').length,
          expired: list.filter((r) => r.s.state === 'EXPIRED').length,
          overdue: list.filter((r) => r.s.overdue).length,
          rate: rate(completed, assigned),
        };
      };
      const byCourse = courses.map((c) => ({ id: c.row.id, title: c.row.title, category: c.row.category, ...summarize(rows.filter((r) => r.course === c)) }));
      // Şube kırılımı: kişi çalıştığı her şubede sayılır; birimi olmayan (hesabın tamamında çalışan) kişi ayrı satırdadır.
      const branchRows = ctx.branches
        .filter((b) => !branch || b.id === branch.id)
        .map((b) => ({ id: b.id, name: b.name, businessName: b.businessName, ...summarize(rows.filter((r) => !r.s.person.all && r.s.person.branches.some((x) => x.id === b.id))) }))
        .filter((b) => b.assigned > 0);
      const wide = rows.filter((r) => r.s.person.all);
      if (wide.length && !branch) branchRows.push({ id: '', name: 'Tüm şubelerde çalışanlar', businessName: '', ...summarize(wide) });
      const soon = new Date(ctx.now.getTime() + 30 * DAY_MS);
      const people = rows
        .map((r) => ({ courseId: r.course.row.id, courseTitle: r.course.row.title, ...this.statusView(r.s) }))
        .sort((a, b) => Number(b.overdue) - Number(a.overdue) || a.name.localeCompare(b.name, 'tr') || a.courseTitle.localeCompare(b.courseTitle, 'tr'));
      return {
        generatedAt: ctx.now,
        timeZone: ctx.tz,
        scope: branch ? branch.name : 'Tüm şubeler',
        totals: summarize(rows),
        courses: byCourse,
        branches: branchRows,
        people,
        /** 30 gün içinde süresi dolacak geçerli sertifikalar: yenileme planı için. */
        expiringSoon: people.filter((p) => p.state === 'COMPLETED' && p.certificate?.expiresAt && new Date(p.certificate.expiresAt) <= soon),
      };
    });
  }

  reportCsv(r: Awaited<ReturnType<TrainingService['report']>>, lang: Lang = 'tr'): { body: string; filename: string } {
    type P = (typeof r.people)[number];
    const day = (d: Date | string | null | undefined) => (d ? dayIn(new Date(d), r.timeZone) : '');
    const body = toCsv<P>(
      [
        { header: t(lang, 'Kişi'), value: (p) => p.name },
        { header: t(lang, 'Rol'), value: (p) => p.roleName },
        { header: t(lang, 'Şube'), value: (p) => p.branchNames.join(', ') || t(lang, 'Tümü') },
        { header: t(lang, 'Kurs'), value: (p) => p.courseTitle },
        { header: t(lang, 'Durum'), value: (p) => (lang === 'tr' ? p.stateLabel : stateText(lang, p.overdue, p.state as PersonTrainingState)) },
        { header: t(lang, 'İlerleme (%)'), value: (p) => p.percent },
        { header: t(lang, 'En iyi puan'), value: (p) => p.bestScore ?? '' },
        { header: t(lang, 'Son gün'), value: (p) => p.dueDay ?? '' },
        { header: t(lang, 'Tamamlama'), value: (p) => day(p.completedAt) },
        { header: t(lang, 'Sertifika no'), value: (p) => p.certificate?.number ?? '' },
        { header: t(lang, 'Sertifika bitişi'), value: (p) => day(p.certificate?.expiresAt) },
      ],
      r.people,
    );
    return { body, filename: `egitim-tamamlama-${day(r.generatedAt)}.csv` };
  }

  async reportPdf(r: Awaited<ReturnType<TrainingService['report']>>, lang: Lang = 'tr'): Promise<{ data: Buffer; filename: string }> {
    const pdf = new PdfReport({
      title: t(lang, 'Eğitim tamamlama raporu'),
      subtitle: r.scope === 'Tüm şubeler' ? t(lang, 'Tüm şubeler') : r.scope,
      meta: [[t(lang, 'Kurs'), String(r.courses.length)], [t(lang, 'Atama'), String(r.totals.assigned)]],
      landscape: true,
      footerNote: t(lang, 'Yalnız yayındaki kurslar; kişi çalıştığı her şubede sayılır.'),
      generatedAt: r.generatedAt,
      timeZone: r.timeZone,
      lang,
    });
    pdf.stats([
      { label: t(lang, 'Tamamlama oranı'), value: `%${r.totals.rate}` },
      { label: t(lang, 'Tamamladı'), value: String(r.totals.completed) },
      { label: t(lang, 'Süresi geçti'), value: String(r.totals.overdue) },
      { label: t(lang, 'Sertifikası doldu'), value: String(r.totals.expired) },
    ]);
    type S = (typeof r.courses)[number];
    const cols = (first: string) => [
      { header: first, width: 3, value: (x: S) => x.title },
      { header: t(lang, 'Atanan'), width: 1, align: 'right' as const, value: (x: S) => String(x.assigned) },
      { header: t(lang, 'Tamamladı'), width: 1, align: 'right' as const, value: (x: S) => String(x.completed) },
      { header: t(lang, 'Sürüyor'), width: 1, align: 'right' as const, value: (x: S) => String(x.inProgress) },
      { header: t(lang, 'Başlamadı'), width: 1, align: 'right' as const, value: (x: S) => String(x.notStarted) },
      { header: t(lang, 'Gecikti'), width: 1, align: 'right' as const, value: (x: S) => String(x.overdue) },
      { header: t(lang, 'Oran'), width: 1, align: 'right' as const, value: (x: S) => `%${x.rate}` },
    ];
    pdf.heading(t(lang, 'Kurslar'));
    pdf.table(cols(t(lang, 'Kurs')), r.courses, { empty: t(lang, 'Yayında kurs yok.'), tone: (x) => (x.overdue > 0 ? 'warn' : null) });
    pdf.heading(t(lang, 'Şubeler'));
    pdf.table(cols(t(lang, 'Şube')), r.branches.map((b) => ({ ...b, title: b.name, category: null })), { empty: t(lang, 'Atama yok.') });
    const late = r.people.filter((p) => p.overdue);
    if (late.length) {
      pdf.heading(t(lang, 'Süresi geçenler ({sayi})', { sayi: late.length }));
      type P = (typeof late)[number];
      pdf.table<P>(
        [
          { header: t(lang, 'Kişi'), width: 2, value: (p) => p.name },
          { header: t(lang, 'Şube'), width: 2, value: (p) => p.branchNames.join(', ') || t(lang, 'Tümü') },
          { header: t(lang, 'Kurs'), width: 3, value: (p) => p.courseTitle },
          { header: t(lang, 'Durum'), width: 1.5, value: (p) => (lang === 'tr' ? STATE_LABEL[p.state as PersonTrainingState] : stateText(lang, false, p.state as PersonTrainingState)) },
          { header: t(lang, 'İlerleme'), width: 1, align: 'right', value: (p) => `%${p.percent}` },
          { header: t(lang, 'Son gün'), width: 1.3, value: (p) => (p.dueDay ? pdfDate(p.dueDay, false) : '') },
        ],
        late,
        { tone: () => 'crit' },
      );
    }
    return { data: await pdf.toBuffer(), filename: `egitim-tamamlama-${dayIn(r.generatedAt, r.timeZone)}.pdf` };
  }

  // ---------------------------------------------------------------------------
  // Personel: kendi eğitimleri
  // ---------------------------------------------------------------------------

  private async myCourse(tx: Tx, access: Access, id: string) {
    const ctx = await this.context(tx);
    const me = ctx.personById.get(access.membershipId);
    const c = await this.loadCourse(tx, id).catch(() => null);
    if (!me || !c || c.row.status !== 'PUBLISHED' || !matchesAudience(c.audience, me)) throw new NotFoundException('Eğitim bulunamadı.');
    const [progress, certs] = await Promise.all([
      tx.trainingProgress.findUnique({ where: { courseId_membershipId: { courseId: id, membershipId: me.membershipId } } }),
      tx.trainingCertificate.findMany({ where: { courseId: id, membershipId: me.membershipId }, orderBy: { issuedAt: 'desc' } }),
    ]);
    return { ctx, me, c, progress, certs, status: this.personStatus(c, ctx, me, progress, certs) };
  }

  async my(access: Access) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const me = ctx.personById.get(access.membershipId);
      if (!me) return { courses: [], certificates: [] };
      const courses = (await this.loadCourses(tx, { status: 'PUBLISHED' })).filter((c) => matchesAudience(c.audience, me));
      const of = await this.statuses(tx, courses, ctx, () => [me]);
      const certs = await tx.trainingCertificate.findMany({ where: { membershipId: me.membershipId }, orderBy: { issuedAt: 'desc' }, take: 200 });
      const order: Record<PersonTrainingState, number> = { EXPIRED: 0, QUIZ: 1, IN_PROGRESS: 2, NOT_STARTED: 3, FAILED: 4, COMPLETED: 5 };
      return {
        courses: courses
          .map((c) => {
            const s = of(c)[0];
            return { id: c.row.id, title: c.row.title, category: c.row.category, lessonCount: c.lessons.length, questionCount: c.questions.length, minutes: c.lessons.reduce((m, l) => m + l.minutes, 0), ...this.statusView(s) };
          })
          .sort((a, b) => Number(b.overdue) - Number(a.overdue) || order[a.state] - order[b.state] || a.title.localeCompare(b.title, 'tr')),
        certificates: certs.map((x) => this.certView(x, ctx)),
      };
    });
  }

  async myDetail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { ctx, c, progress, certs, status } = await this.myCourse(tx, access, id);
      const attempts = await tx.trainingAttempt.findMany({ where: { courseId: id, membershipId: access.membershipId }, orderBy: { createdAt: 'desc' }, take: 20, select: { score: true, passed: true, createdAt: true } });
      const done = new Set(progress?.completedLessonIds ?? []);
      const quizOpen = status.state === 'QUIZ';
      return {
        id: c.row.id,
        title: c.row.title,
        description: c.row.description,
        category: c.row.category,
        passScore: c.row.passScore,
        maxAttempts: c.row.maxAttempts,
        certificateValidDays: c.row.certificateValidDays,
        ...this.statusView(status),
        lessons: c.lessons.map((l) => ({ ...this.lessonView(l), done: done.has(l.id) })),
        questionCount: c.questions.length,
        /** Sınav yalnız dersler bitince ve hak varken açılır; doğru şık gönderilmez. */
        quiz: quizOpen ? c.questions.map((q) => ({ id: q.id, text: q.text, options: optionsOf(q) })) : null,
        attemptsLeft: c.row.maxAttempts > 0 ? Math.max(0, c.row.maxAttempts - (progress?.attempts ?? 0)) : null,
        attemptHistory: attempts,
        certificates: certs.map((x) => this.certView(x, ctx)),
      };
    });
  }

  async myLessonDone(access: Access, id: string, lessonId: string) {
    return this.db.run(access, async (tx) => {
      const { ctx, me, c, progress, status } = await this.myCourse(tx, access, id);
      if (!c.lessons.some((l) => l.id === lessonId)) throw new NotFoundException('Ders bulunamadı.');
      if (status.state === 'COMPLETED') return { state: status.state, completed: true, certificate: null };
      if (status.state === 'EXPIRED') throw new ConflictException('Sertifikanızın süresi doldu; eğitimi yeniden başlatın.');
      const ids = [...new Set([...(progress?.completedLessonIds ?? []), lessonId])];
      const row = progress
        ? await tx.trainingProgress.update({ where: { id: progress.id }, data: { completedLessonIds: ids } })
        : await tx.trainingProgress.create({ data: { accountId: access.accountId, courseId: id, membershipId: me.membershipId, completedLessonIds: ids, startedAt: ctx.now } });
      const allDone = c.lessons.every((l) => ids.includes(l.id));
      if (allDone && c.questions.length === 0) {
        const cert = await this.complete(tx, access, c, me, row, null, ctx);
        return { state: 'COMPLETED', completed: true, certificate: cert };
      }
      return { state: allDone ? 'QUIZ' : 'IN_PROGRESS', completed: false, certificate: null };
    });
  }

  async myLessonFile(access: Access, id: string, lessonId: string) {
    const l = await this.db.run(access, async (tx) => {
      const { c } = await this.myCourse(tx, access, id);
      return c.lessons.find((x) => x.id === lessonId) ?? null;
    });
    return this.readLessonFile(l);
  }

  async myQuiz(access: Access, id: string, dto: QuizAnswerDto) {
    return this.db.run(access, async (tx) => {
      const { ctx, me, c, progress, status } = await this.myCourse(tx, access, id);
      if (c.questions.length === 0) throw new BadRequestException('Bu eğitimde sınav yok.');
      if (status.state === 'COMPLETED') throw new ConflictException('Bu eğitimi zaten tamamladınız.');
      if (status.state === 'FAILED') throw new ConflictException('Deneme hakkınız bitti; yöneticinizden yeni hak isteyin.');
      if (status.state !== 'QUIZ' || !progress) throw new ConflictException('Sınava girmeden önce bütün dersleri bitirin.');
      if (dto.answers.length !== c.questions.length) throw new BadRequestException('Her soru için bir cevap gönderin (boş bırakılan için null).');
      const g = gradeQuiz(
        c.questions.map((q) => ({ id: q.id, options: optionsOf(q), correctIndex: q.correctIndex })),
        dto.answers,
      );
      const passed = g.score >= c.row.passScore;
      await tx.trainingAttempt.create({ data: { accountId: access.accountId, courseId: id, membershipId: me.membershipId, score: g.score, correct: g.correct, total: g.total, passed, answers: g.results } });
      const attempts = progress.attempts + 1;
      const row = await tx.trainingProgress.update({
        where: { id: progress.id },
        data: { attempts, bestScore: Math.max(progress.bestScore ?? 0, g.score), ...(passed ? { passedAt: ctx.now } : {}) },
      });
      const exhausted = !passed && c.row.maxAttempts > 0 && attempts >= c.row.maxAttempts;
      const reveal = passed || exhausted;
      const certificate = passed ? await this.complete(tx, access, c, me, row, g.score, ctx) : null;
      return {
        score: g.score,
        correct: g.correct,
        total: g.total,
        passScore: c.row.passScore,
        passed,
        attemptsLeft: c.row.maxAttempts > 0 ? Math.max(0, c.row.maxAttempts - attempts) : null,
        /** Doğru şık geçince ya da hak bitince gösterilir; aksi halde yalnız doğru/yanlış. */
        results: g.results.map((r, i) => ({
          id: r.id,
          correct: r.correct,
          chosen: r.chosen,
          correctIndex: reveal ? c.questions[i].correctIndex : null,
          explanation: reveal ? c.questions[i].explanation : null,
        })),
        certificate,
      };
    });
  }

  /** Süresi dolan sertifikayı yenilemek için eğitimi baştan başlatır (eski sertifikalar kalır). */
  async myRestart(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { ctx, progress, status } = await this.myCourse(tx, access, id);
      if (status.state !== 'EXPIRED' || !progress) throw new ConflictException('Yalnız sertifikasının süresi dolan eğitim yeniden başlatılır.');
      await tx.trainingProgress.update({ where: { id: progress.id }, data: { completedLessonIds: [], attempts: 0, bestScore: null, passedAt: null, completedAt: null, startedAt: ctx.now } });
      return { ok: true };
    });
  }

  private async complete(tx: Tx, access: Access, c: Course, me: PersonRow, progress: ProgressRow, score: number | null, ctx: Ctx) {
    await tx.trainingProgress.update({ where: { id: progress.id }, data: { completedAt: ctx.now } });
    const x = await this.issueCertificate(tx, access, { courseId: c.row.id, sessionId: null, title: c.row.title, validDays: c.row.certificateValidDays, membershipId: me.membershipId, personName: me.name, score }, ctx);
    return this.certView(x, ctx);
  }

  /**
   * Sertifika yazar (kurs sonu ya da yüz yüze oturum). Numara çakışırsa
   * kayıt noktasına dönüp yeni numara dener.
   */
  async issueCertificate(
    tx: Tx,
    access: Access,
    o: { courseId: string | null; sessionId: string | null; title: string; validDays: number | null; membershipId: string; personName: string; score: number | null },
    ctx: Ctx,
  ): Promise<CertRow> {
    const expiresAt = o.validDays ? new Date(ctx.now.getTime() + o.validDays * DAY_MS) : null;
    const year = Number(ctx.today.slice(0, 4));
    for (let i = 0; i < 5; i++) {
      const number = certificateNumber(year);
      try {
        // Çakışma olursa işlemi bozmasın diye kayıt noktası.
        await tx.$executeRawUnsafe('SAVEPOINT cert_no');
        const x = await tx.trainingCertificate.create({
          data: { accountId: access.accountId, courseId: o.courseId, sessionId: o.sessionId, membershipId: o.membershipId, number, courseTitle: o.title, personName: o.personName, score: o.score, issuedAt: ctx.now, expiresAt },
        });
        await tx.$executeRawUnsafe('RELEASE SAVEPOINT cert_no');
        await audit(tx, access, { action: 'training.completed', entityType: 'TRAINING_CERTIFICATE', entityId: x.id, meta: { course: o.title, number, score: o.score, sessionId: o.sessionId } });
        return x;
      } catch (e) {
        if (!isUnique(e)) throw e;
        await tx.$executeRawUnsafe('ROLLBACK TO SAVEPOINT cert_no');
      }
    }
    throw new ConflictException('Sertifika numarası üretilemedi; yeniden deneyin.');
  }
}
