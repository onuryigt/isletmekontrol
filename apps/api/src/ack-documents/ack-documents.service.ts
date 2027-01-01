import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { verifyPassword } from '../auth/password';
import { PrismaService, Tx } from '../db/prisma.service';
import { currentRequestMeta } from '../db/request-context';
import { NotificationsService } from '../notifications/notifications.service';
import { memberAccesses } from '../notifications/recipients';
import { toCsv } from '../reports/csv';
import { dayIn, parseDay } from '../workforce/dates';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import {
  ACK_LEGAL_NOTE,
  ACK_STATEMENT,
  Audience,
  audienceIsEmpty,
  baselineVersion,
  BUILT_IN_TYPES,
  builtInTypeName,
  contentHash,
  currentVersion,
  effectiveDueDay,
  emptyAudience,
  matchesAudience,
  MAX_DOCUMENTS,
  MAX_TYPES,
  normalizeBody,
  normalizeTitle,
  PersonState,
  personState,
  Progress,
  recordNo,
  reminderWait,
  safeFileName,
  sha256Hex,
  STATE_LABEL,
  summarize,
} from './ack';
import {
  AckAudienceDto,
  AckDocumentListQueryDto,
  AckRecordsQueryDto,
  AnswerAckResponseDto,
  ConfirmAckDocumentDto,
  CreateAckDocumentDto,
  CreateAckTypeDto,
  OpenAckDocumentDto,
  PublishAckDocumentDto,
  RespondAckDocumentDto,
  UpdateAckDocumentDto,
} from './ack-documents.dto';
import { AckFileStorage, detectDocumentFile, maxDocumentFileBytes } from './ack-file-storage';
import { tmsg } from '../i18n/msg';
import { t, type Lang } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import { PANEL_USERS } from '../members/login-type';
import { foldTr, trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const MANAGE = 'DOC_ACK_MANAGE';
const VIEW = 'DOC_ACK_VIEW';
const DEFAULT_TZ = 'Europe/Istanbul';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sürümün metni dışındaki alanları: listelerde metin (50 bin karaktere kadar) taşınmaz. */
const VERSION_META = {
  id: true,
  number: true,
  title: true,
  fileKey: true,
  fileName: true,
  fileMime: true,
  fileSize: true,
  fileSha256: true,
  contentHash: true,
  requiresReconfirm: true,
  changeNote: true,
  publishedAt: true,
  publishedByName: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AckDocumentVersionSelect;

const DOC_INCLUDE = {
  audiences: { select: { businessId: true, branchId: true, roleId: true, membershipId: true } },
  versions: { select: VERSION_META, orderBy: { number: 'asc' as const } },
  type: { select: { id: true, name: true } },
} satisfies Prisma.AckDocumentInclude;

type DocRow = Prisma.AckDocumentGetPayload<{ include: typeof DOC_INCLUDE }>;
type VersionMeta = DocRow['versions'][number];
type PublishedMeta = VersionMeta & { publishedAt: Date };

/** Yüklenen dosya (multer, bellekte). */
export interface UploadedDocumentFile {
  buffer: Buffer;
  size: number;
  originalname?: string;
}

interface PersonRow {
  membershipId: string;
  userId: string;
  name: string;
  roleId: string;
  roleName: string;
  isOwner: boolean;
  joinedAt: Date;
  /** Birimi yok: hesabın bütün şubelerinde çalışır. */
  all: boolean;
  branches: WorkBranch[];
}

interface Ctx {
  people: PersonRow[];
  personById: Map<string, PersonRow>;
  branches: WorkBranch[];
  branchById: Map<string, WorkBranch>;
  tz: string;
  today: string;
  now: Date;
}

interface ConfRef {
  membershipId: string;
  versionNumber: number;
}

interface RespRef {
  membershipId: string;
  kind: 'QUESTION' | 'REJECTION';
  versionNumber: number;
}

interface PersonStatus {
  person: PersonRow;
  state: PersonState;
  dueDay: string | null;
}

const isPublished = (v: VersionMeta): v is PublishedMeta => v.publishedAt !== null;
const publishedOf = (doc: DocRow) => doc.versions.filter(isPublished);
const draftOf = (doc: DocRow) => doc.versions.find((v) => v.publishedAt === null) ?? null;
const dayStr = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);
const uniq = (ids: string[] | undefined) => [...new Set(ids ?? [])];

function audienceOf(doc: Pick<DocRow, 'audienceAll' | 'audiences'>): Audience {
  const a = emptyAudience();
  a.all = doc.audienceAll;
  for (const r of doc.audiences) {
    if (r.businessId) a.businessIds.push(r.businessId);
    else if (r.branchId) a.branchIds.push(r.branchId);
    else if (r.roleId) a.roleIds.push(r.roleId);
    else if (r.membershipId) a.membershipIds.push(r.membershipId);
  }
  return a;
}

function audienceFromDto(dto: AckAudienceDto): Audience {
  return {
    all: dto.all === true,
    businessIds: uniq(dto.businessIds),
    branchIds: uniq(dto.branchIds),
    roleIds: uniq(dto.roleIds),
    membershipIds: uniq(dto.membershipIds),
  };
}

const fileView = (v: Pick<VersionMeta, 'fileKey' | 'fileName' | 'fileMime' | 'fileSize'>) =>
  v.fileKey ? { name: v.fileName!, mime: v.fileMime!, size: v.fileSize! } : null;

/** "2027-02-10" → "10 Şubat 2027". */
function fmtDayTr(day: string, lang: Lang = 'tr'): string {
  return new Intl.DateTimeFormat(DATE_LOCALE[lang], { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${day}T00:00:00.000Z`));
}

/** Dışa aktarımdaki onay durumu istek dilinde (Türkçesi STATE_LABEL ile aynı). */
function ackStateText(l: Lang, state: PersonState | 'FORMER'): string {
  switch (state) {
    case 'FORMER': return t(l, 'Onayladı (artık hedef kitlede değil)');
    case 'INFO': return t(l, 'Onay istenmiyor');
    case 'CONFIRMED': return t(l, 'Onayladı');
    case 'REJECTED': return t(l, 'İtiraz etti');
    case 'OVERDUE': return t(l, 'Süresi geçti');
    case 'PENDING': return t(l, 'Bekliyor');
    default: return STATE_LABEL[state];
  }
}

/** Bildirimdeki tarih biçimi alıcının dilinde. */
const DATE_LOCALE: Record<Lang, string> = { tr: 'tr-TR', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', es: 'es-ES', ru: 'ru-RU', ar: 'ar-u-nu-latn', nl: 'nl-NL', uz: 'uz-Latn-UZ', pl: 'pl-PL', ro: 'ro-RO', sr: 'sr-Latn-RS' };

/** Zamanı hesabın saat diliminde "13.12.2026 14:05" biçiminde yazar (CSV için). */
function fmtInstant(d: Date | null | undefined, tz: string): string {
  if (!d) return '';
  return new Intl.DateTimeFormat('tr-TR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);
}

function slug(text: string): string {
  const map: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
  return (
    text
      .toLocaleLowerCase('tr')
      .replace(/[çğıöşü]/g, (c) => map[c])
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'belge'
  );
}

/**
 * Belge ve sözleşme onayı (45. aşama).
 *
 * Yönetici (DOC_ACK_MANAGE) belgeyi hazırlar, hedef kitlesini seçer,
 * yayınlar; içerik değişince yeni sürüm yayınlar. Personel kendi belgelerini
 * görür, okur ve parolasını yeniden girerek okundu onayı verir. Onay
 * kayıtlarını DOC_ACK_VIEW izni olan, kişiyi kapsayan yönetici görür.
 *
 * "Bekleyen belge" bir satır olarak saklanmaz; her okumada hedef kitleden ve
 * onay kayıtlarından hesaplanır. Böylece yeni katılan ya da rolü, şubesi
 * değişen kişi kendiliğinden doğru belgeleri görür.
 */
@Injectable()
export class AckDocumentsService {
  private readonly logger = new Logger('AckDocuments');
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: AckFileStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // Ortak yükleme ve yetki
  // ---------------------------------------------------------------------------

  private async context(tx: Tx): Promise<Ctx> {
    const branches = await activeBranches(tx);
    // Kasa personeli belgeyi açıp onaylayamaz: onay beklenen kişiler arasında yer almaz.
    const rows = await tx.membership.findMany({
      where: { status: 'ACTIVE', ...PANEL_USERS },
      include: {
        user: { select: { fullName: true } },
        role: { select: { name: true, isOwner: true } },
        units: { select: { businessId: true, branchId: true } },
      },
      orderBy: { createdAt: 'asc' },
    });
    const people: PersonRow[] = rows.map((m) => {
      const wp = expandUnits(m.units, branches);
      return {
        membershipId: m.id,
        userId: m.userId,
        name: m.user.fullName,
        roleId: m.roleId,
        roleName: m.role.name,
        isOwner: m.role.isOwner,
        joinedAt: m.createdAt,
        all: wp.all,
        branches: wp.branches,
      };
    });
    const first = await tx.business.findFirst({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' }, select: { timezone: true } });
    const tz = first?.timezone ?? DEFAULT_TZ;
    const now = this.now();
    return {
      people,
      personById: new Map(people.map((p) => [p.membershipId, p])),
      branches,
      branchById: new Map(branches.map((b) => [b.id, b])),
      tz,
      today: dayIn(now, tz),
      now,
    };
  }

  private covers(access: Access, permission: string, p: PersonRow): boolean {
    return access.has(permission) && coversPerson(access, permission, { all: p.all, branches: p.branches });
  }

  /** Kişi yöneticinin görebileceği biri mi (kayıtları görme ya da yönetme izniyle)? */
  private sees(access: Access, p: PersonRow): boolean {
    return this.covers(access, VIEW, p) || this.covers(access, MANAGE, p);
  }

  /**
   * Yönetici bu hedef kitlenin tamamını kapsıyor mu? Kapsamı aşan hedef
   * kitleye belge hazırlanamaz ve böyle bir belge düzenlenemez. Yalnızca rol
   * seçilen (her yerdeki o rol) ya da "herkes" denen belge hesabın tamamını
   * ilgilendirir: hesap kapsamı ister.
   */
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
      // Hesaptan ayrılmış kişi hedef kitlede etkisizdir.
      if (p && !this.covers(access, MANAGE, p)) return false;
    }
    return true;
  }

  private canManage(access: Access, doc: DocRow, ctx: Ctx): boolean {
    if (!access.has(MANAGE)) return false;
    if (access.scopeOf(MANAGE) === 'ACCOUNT') return true;
    const a = audienceOf(doc);
    // Hedef kitlesi henüz seçilmemiş taslağı yalnızca hazırlayan kişi görür.
    if (audienceIsEmpty(a)) return doc.createdById === access.userId;
    return this.audienceWithinScope(access, a, ctx);
  }

  private audiencePeople(doc: DocRow, ctx: Ctx): PersonRow[] {
    const a = audienceOf(doc);
    return ctx.people.filter((p) => matchesAudience(a, p));
  }

  private statuses(doc: DocRow, ctx: Ctx, confs: ConfRef[], resps: RespRef[], people = this.audiencePeople(doc, ctx)): PersonStatus[] {
    const base = baselineVersion(publishedOf(doc));
    if (!base) return [];
    const baselineDay = dayIn(base.publishedAt, ctx.tz);
    const numbers = new Map<string, number[]>();
    for (const c of confs) numbers.set(c.membershipId, [...(numbers.get(c.membershipId) ?? []), c.versionNumber]);
    // Yanıtlar eskiden yeniye sıralı gelir: son yazılan kalır.
    const last = new Map<string, RespRef>();
    for (const r of resps) last.set(r.membershipId, r);
    return people.map((person) => {
      const dueDay = effectiveDueDay({
        dueDay: dayStr(doc.dueDate),
        lateJoinerDays: doc.lateJoinerDays,
        baselineDay,
        joinedDay: dayIn(person.joinedAt, ctx.tz),
      });
      const state = personState({
        requiresConfirmation: doc.requiresConfirmation,
        baselineNumber: base.number,
        confirmedNumbers: numbers.get(person.membershipId) ?? [],
        lastResponse: last.get(person.membershipId) ?? null,
        dueDay,
        today: ctx.today,
      });
      return { person, state, dueDay };
    });
  }

  private async loadDoc(tx: Tx, id: string): Promise<DocRow> {
    const doc = await tx.ackDocument.findUnique({ where: { id }, include: DOC_INCLUDE });
    if (!doc) throw new NotFoundException('Belge bulunamadı.');
    return doc;
  }

  /** Yöneticinin göreceği belge: yönetebildiği ya da hedef kitlesinden en az bir kişiyi kapsadığı belge. */
  private canSee(access: Access, doc: DocRow, ctx: Ctx): boolean {
    if (this.canManage(access, doc, ctx)) return true;
    if (doc.status === 'DRAFT') return false;
    if (!access.has(VIEW) && !access.has(MANAGE)) return false;
    return this.audiencePeople(doc, ctx).some((p) => this.sees(access, p));
  }

  private async managed(tx: Tx, access: Access, id: string): Promise<{ doc: DocRow; ctx: Ctx }> {
    const ctx = await this.context(tx);
    const doc = await this.loadDoc(tx, id);
    if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
    if (!this.canManage(access, doc, ctx)) throw new ForbiddenException('Bu belgenin hedef kitlesi yetki kapsamınızı aşıyor; belgeyi değiştiremezsiniz.');
    return { doc, ctx };
  }

  private typeView(doc: Pick<DocRow, 'typeCode' | 'typeId' | 'type'>) {
    if (doc.typeCode) return { id: doc.typeCode, name: builtInTypeName(doc.typeCode) ?? doc.typeCode };
    if (doc.typeId && doc.type) return { id: doc.type.id, name: doc.type.name };
    return null;
  }

  private audienceSummary(a: Audience, names: { business: Map<string, string>; branch: Map<string, string>; role: Map<string, string> }, ctx: Ctx): string {
    if (a.all) return a.membershipIds.length ? `Herkes ve ${a.membershipIds.length} kişi` : 'Herkes';
    const parts: string[] = [];
    const units = [...a.businessIds.map((id) => names.business.get(id)), ...a.branchIds.map((id) => names.branch.get(id))].filter((n): n is string => !!n);
    const roles = a.roleIds.map((id) => names.role.get(id)).filter((n): n is string => !!n);
    const short = (list: string[]) => (list.length > 3 ? `${list.slice(0, 3).join(', ')} +${list.length - 3}` : list.join(', '));
    if (units.length) parts.push(short(units));
    if (roles.length) parts.push(short(roles));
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
    return {
      business: new Map(businesses.map((b) => [b.id, b.name])),
      branch: new Map(branches.map((b) => [b.id, b.name])),
      role: new Map(roles.map((r) => [r.id, r.name])),
    };
  }

  private listView(
    access: Access,
    doc: DocRow,
    ctx: Ctx,
    names: Awaited<ReturnType<AckDocumentsService['nameMaps']>>,
    confs: ConfRef[],
    resps: RespRef[],
    openResponses: number,
  ) {
    const published = publishedOf(doc);
    const current = currentVersion(published);
    const base = baselineVersion(published);
    const audience = audienceOf(doc);
    const canManage = this.canManage(access, doc, ctx);
    const visible = this.audiencePeople(doc, ctx).filter((p) => this.sees(access, p));
    const statuses = this.statuses(doc, ctx, confs, resps, visible);
    const progress: Progress | null = current && doc.requiresConfirmation ? summarize(statuses.map((s) => s.state)) : null;
    const remindable = statuses.filter((s) => (s.state === 'PENDING' || s.state === 'OVERDUE') && this.covers(access, MANAGE, s.person)).length;
    return {
      id: doc.id,
      title: doc.title,
      type: this.typeView(doc),
      status: doc.status,
      requiresConfirmation: doc.requiresConfirmation,
      dueDate: dayStr(doc.dueDate),
      lateJoinerDays: doc.lateJoinerDays,
      reconfirmOnNewVersion: doc.reconfirmOnNewVersion,
      audience,
      audienceSummary: this.audienceSummary(audience, names, ctx),
      /** Yöneticinin kapsadığı hedef kitle sayısı. */
      audienceCount: visible.length,
      currentVersion: current
        ? { id: current.id, number: current.number, publishedAt: current.publishedAt, publishedByName: current.publishedByName, hasFile: !!current.fileKey }
        : null,
      baselineVersionNumber: base?.number ?? null,
      /** Yayındaki belgede hazırlanan, henüz yayınlanmamış değişiklik var. */
      hasDraft: doc.status !== 'DRAFT' && !!draftOf(doc),
      progress,
      openResponses,
      createdByName: doc.createdByName,
      createdAt: doc.createdAt,
      publishedAt: doc.publishedAt,
      archivedAt: doc.archivedAt,
      lastReminderAt: doc.lastReminderAt,
      reminderCount: doc.reminderCount,
      reminderWaitMinutes: reminderWait(doc.lastReminderAt, ctx.now),
      remindable,
      canManage,
      canRemind: access.has(MANAGE) && doc.status === 'PUBLISHED' && doc.requiresConfirmation && remindable > 0,
      canViewRecords: access.has(VIEW),
    };
  }

  // ---------------------------------------------------------------------------
  // Yönetici: seçenekler ve türler
  // ---------------------------------------------------------------------------

  private assertManagerial(access: Access) {
    if (!access.has(MANAGE) && !access.has(VIEW)) throw new ForbiddenException('Bu işlem için yetkiniz yok.');
  }

  private async typeList(tx: Tx) {
    const custom = await tx.ackDocumentType.findMany({ where: { archivedAt: null }, orderBy: { createdAt: 'asc' } });
    return [
      ...BUILT_IN_TYPES.map((t) => ({ id: t.code as string, name: t.name as string, builtIn: true })),
      ...custom.map((t) => ({ id: t.id, name: t.name, builtIn: false })),
    ];
  }

  /** Belge hazırlarken seçilebilecek türler ve yöneticinin kapsadığı hedef kitle seçenekleri. */
  async options(access: Access) {
    this.assertManagerial(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const scope = access.scopeOf(MANAGE);
      const account = scope === 'ACCOUNT';
      const branches = ctx.branches.filter((b) => access.coversBranch(MANAGE, b));
      const businessNames = new Map(ctx.branches.map((b) => [b.businessId, b.businessName]));
      const allBusinesses = await tx.business.findMany({ where: { archivedAt: null }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
      const businesses = allBusinesses.filter((b) => access.coversBusiness(MANAGE, b.id));
      const roles = await tx.role.findMany({ where: { isOwner: false }, select: { id: true, name: true }, orderBy: { createdAt: 'asc' } });
      const members = ctx.people
        .filter((p) => this.covers(access, MANAGE, p))
        .map((p) => ({ id: p.membershipId, name: p.name, roleId: p.roleId, roleName: p.roleName, isOwner: p.isOwner, branchIds: p.all ? [] : p.branches.map((b) => b.id) }));
      return {
        types: await this.typeList(tx),
        canTargetAll: account,
        /** Yalnızca rol seçmek (her yerdeki o rol) hesap kapsamı ister. */
        canTargetRolesAlone: account,
        canManageTypes: account,
        businesses,
        branches: branches.map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: businessNames.get(b.businessId) ?? '' })),
        roles: access.has(MANAGE) ? roles : [],
        members,
        statement: ACK_STATEMENT,
        legalNote: ACK_LEGAL_NOTE,
        maxFileMb: Math.round(maxDocumentFileBytes() / 1024 / 1024),
      };
    });
  }

  async createType(access: Access, dto: CreateAckTypeDto) {
    return this.db.run(access, async (tx) => {
      const name = normalizeTitle(dto.name);
      if (name.length < 2) throw new BadRequestException('Tür adı en az 2 karakter olmalı.');
      const existing = await this.typeList(tx);
      if (existing.some((t) => t.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
        throw new ConflictException('Bu adla bir belge türü zaten var.');
      }
      if (existing.filter((t) => !t.builtIn).length >= MAX_TYPES) throw new BadRequestException(tmsg('En fazla {sayi} belge türü eklenebilir.', { sayi: MAX_TYPES }));
      const row = await tx.ackDocumentType.create({ data: { accountId: access.accountId, name } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document_type.created', entityType: 'ACK_DOCUMENT_TYPE', entityId: row.id, meta: { name } });
      return { id: row.id, name: row.name, builtIn: false };
    });
  }

  /** Türü listeden kaldırır; bu türdeki belgeler türünü korur. Türler hesabın tamamına aittir. */
  async archiveType(access: Access, id: string) {
    if (access.scopeOf(MANAGE) !== 'ACCOUNT') throw new ForbiddenException('Belge türlerini yalnızca hesabın tamamında yetkili kişi kaldırabilir.');
    await this.db.run(access, async (tx) => {
      const row = await tx.ackDocumentType.findUnique({ where: { id } });
      if (!row || row.archivedAt) throw new NotFoundException('Belge türü bulunamadı.');
      await tx.ackDocumentType.update({ where: { id }, data: { archivedAt: this.now() } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document_type.archived', entityType: 'ACK_DOCUMENT_TYPE', entityId: id, meta: { name: row.name } });
    });
  }

  private async resolveType(tx: Tx, type: string | null | undefined): Promise<{ typeCode: string | null; typeId: string | null } | undefined> {
    if (type === undefined) return undefined;
    if (type === null) return { typeCode: null, typeId: null };
    if (!UUID_RE.test(type)) return { typeCode: type.toUpperCase(), typeId: null };
    const row = await tx.ackDocumentType.findUnique({ where: { id: type } });
    if (!row || row.archivedAt) throw new BadRequestException('Belge türü bulunamadı.');
    return { typeCode: null, typeId: row.id };
  }

  // ---------------------------------------------------------------------------
  // Yönetici: liste ve ayrıntı
  // ---------------------------------------------------------------------------

  private async refs(tx: Tx, documentIds: string[]) {
    if (documentIds.length === 0) return { confs: new Map<string, ConfRef[]>(), resps: new Map<string, RespRef[]>(), open: new Map<string, string[]>() };
    const [confRows, respRows] = await Promise.all([
      tx.ackDocumentConfirmation.findMany({ where: { documentId: { in: documentIds } }, select: { documentId: true, membershipId: true, versionNumber: true } }),
      tx.ackDocumentResponse.findMany({
        where: { documentId: { in: documentIds } },
        select: { documentId: true, membershipId: true, kind: true, versionNumber: true, answeredAt: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const confs = new Map<string, ConfRef[]>();
    for (const c of confRows) confs.set(c.documentId, [...(confs.get(c.documentId) ?? []), c]);
    const resps = new Map<string, RespRef[]>();
    const open = new Map<string, string[]>();
    for (const r of respRows) {
      resps.set(r.documentId, [...(resps.get(r.documentId) ?? []), r]);
      if (!r.answeredAt) open.set(r.documentId, [...(open.get(r.documentId) ?? []), r.membershipId]);
    }
    return { confs, resps, open };
  }

  async list(access: Access, q: AckDocumentListQueryDto) {
    this.assertManagerial(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const where: Prisma.AckDocumentWhereInput = {};
      if (q.status) where.status = q.status;
      if (q.type) Object.assign(where, UUID_RE.test(q.type) ? { typeId: q.type } : { typeCode: q.type.toUpperCase() });
      if (q.q?.trim()) Object.assign(where, trContains('title', q.q));
      const rows = await tx.ackDocument.findMany({ where, include: DOC_INCLUDE, orderBy: [{ createdAt: 'desc' }], take: MAX_DOCUMENTS });
      const docs = rows.filter((d) => this.canSee(access, d, ctx));
      const names = await this.nameMaps(tx);
      const { confs, resps, open } = await this.refs(tx, docs.map((d) => d.id));
      const items = docs.map((d) => {
        const openCount = (open.get(d.id) ?? []).filter((mid) => {
          const p = ctx.personById.get(mid);
          return !!p && this.sees(access, p);
        }).length;
        return this.listView(access, d, ctx, names, confs.get(d.id) ?? [], resps.get(d.id) ?? [], openCount);
      });
      const live = items.filter((i) => i.status === 'PUBLISHED' && i.progress);
      return {
        documents: items,
        totals: {
          published: items.filter((i) => i.status === 'PUBLISHED').length,
          draft: items.filter((i) => i.status === 'DRAFT').length,
          archived: items.filter((i) => i.status === 'ARCHIVED').length,
          /** Yayındaki belgelerde bekleyen onay (kişi x belge). */
          pending: live.reduce((n, i) => n + i.progress!.pending + i.progress!.overdue + i.progress!.rejected, 0),
          overdue: live.reduce((n, i) => n + i.progress!.overdue, 0),
          openResponses: items.reduce((n, i) => n + i.openResponses, 0),
        },
        canCreate: access.has(MANAGE),
        canViewRecords: access.has(VIEW),
      };
    });
  }

  private versionContent(v: Prisma.AckDocumentVersionGetPayload<object>) {
    return {
      id: v.id,
      number: v.number,
      title: v.title,
      body: v.body,
      changeNote: v.changeNote,
      file: fileView(v),
      contentHash: v.contentHash,
      requiresReconfirm: v.requiresReconfirm,
      publishedAt: v.publishedAt,
      publishedByName: v.publishedByName,
      updatedAt: v.updatedAt,
    };
  }

  private async detailView(tx: Tx, access: Access, doc: DocRow, ctx: Ctx) {
    const names = await this.nameMaps(tx);
    const { confs, resps } = await this.refs(tx, [doc.id]);
    const docConfs = confs.get(doc.id) ?? [];
    const responses = await tx.ackDocumentResponse.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: 'desc' }, take: 500 });
    const visibleResponses = responses.filter((r) => {
      const p = ctx.personById.get(r.membershipId);
      return p ? this.sees(access, p) : access.scopeOf(VIEW) === 'ACCOUNT' || access.scopeOf(MANAGE) === 'ACCOUNT';
    });
    const base = this.listView(access, doc, ctx, names, docConfs, resps.get(doc.id) ?? [], visibleResponses.filter((r) => !r.answeredAt).length);
    const current = currentVersion(publishedOf(doc));
    const draft = draftOf(doc);
    const [currentFull, draftFull] = await Promise.all([
      current ? tx.ackDocumentVersion.findUnique({ where: { id: current.id } }) : null,
      draft && base.canManage ? tx.ackDocumentVersion.findUnique({ where: { id: draft.id } }) : null,
    ]);
    const perVersion = new Map<number, number>();
    for (const c of docConfs) perVersion.set(c.versionNumber, (perVersion.get(c.versionNumber) ?? 0) + 1);
    return {
      ...base,
      current: currentFull ? this.versionContent(currentFull) : null,
      draft: draftFull ? this.versionContent(draftFull) : null,
      versions: publishedOf(doc)
        .sort((a, b) => b.number - a.number)
        .map((v) => ({
          id: v.id,
          number: v.number,
          title: v.title,
          changeNote: v.changeNote,
          requiresReconfirm: v.requiresReconfirm,
          publishedAt: v.publishedAt,
          publishedByName: v.publishedByName,
          contentHash: v.contentHash,
          hasFile: !!v.fileKey,
          /** Bu sürüme verilen onay sayısı (hesabın tamamı). */
          confirmations: perVersion.get(v.number) ?? 0,
        })),
      responses: visibleResponses.map((r) => {
        const p = ctx.personById.get(r.membershipId);
        return {
          id: r.id,
          membershipId: r.membershipId,
          personName: p?.name ?? r.personName,
          kind: r.kind,
          note: r.note,
          versionNumber: r.versionNumber,
          createdAt: r.createdAt,
          answer: r.answer,
          answeredAt: r.answeredAt,
          answeredByName: r.answeredByName,
          canAnswer: !r.answeredAt && !!p && this.covers(access, MANAGE, p),
        };
      }),
      statement: ACK_STATEMENT,
      legalNote: ACK_LEGAL_NOTE,
    };
  }

  async detail(access: Access, id: string) {
    this.assertManagerial(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const doc = await this.loadDoc(tx, id);
      if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
      return this.detailView(tx, access, doc, ctx);
    });
  }

  /** Eski bir sürümün içeriği (yönetici). */
  async version(access: Access, id: string, versionId: string) {
    this.assertManagerial(access);
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const doc = await this.loadDoc(tx, id);
      if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
      const v = await tx.ackDocumentVersion.findFirst({ where: { id: versionId, documentId: id, publishedAt: { not: null } } });
      if (!v) throw new NotFoundException('Sürüm bulunamadı.');
      return this.versionContent(v);
    });
  }

  // ---------------------------------------------------------------------------
  // Yönetici: hazırlama, yayınlama, arşiv
  // ---------------------------------------------------------------------------

  private async assertAudience(tx: Tx, access: Access, a: Audience, ctx: Ctx) {
    if (!this.audienceWithinScope(access, a, ctx)) {
      throw new ForbiddenException('Seçtiğiniz hedef kitle yetki kapsamınızı aşıyor. Yalnızca bağlı olduğunuz işletme, şube ve kişileri seçebilirsiniz.');
    }
    const [businesses, branches, roles] = await Promise.all([
      a.businessIds.length ? tx.business.count({ where: { id: { in: a.businessIds }, archivedAt: null } }) : 0,
      a.branchIds.length ? tx.branch.count({ where: { id: { in: a.branchIds }, archivedAt: null } }) : 0,
      a.roleIds.length ? tx.role.count({ where: { id: { in: a.roleIds } } }) : 0,
    ]);
    const people = a.membershipIds.filter((id) => ctx.personById.has(id)).length;
    if (businesses !== a.businessIds.length || branches !== a.branchIds.length || roles !== a.roleIds.length || people !== a.membershipIds.length) {
      throw new BadRequestException('Hedef kitlede bulunamayan ya da arşivlenmiş bir işletme, şube, rol ya da kişi var.');
    }
  }

  private async writeAudience(tx: Tx, accountId: string, documentId: string, a: Audience) {
    await tx.ackDocumentAudience.deleteMany({ where: { documentId } });
    const rows = [
      ...a.businessIds.map((businessId) => ({ businessId })),
      ...a.branchIds.map((branchId) => ({ branchId })),
      ...a.roleIds.map((roleId) => ({ roleId })),
      ...a.membershipIds.map((membershipId) => ({ membershipId })),
    ];
    if (rows.length) await tx.ackDocumentAudience.createMany({ data: rows.map((r) => ({ accountId, documentId, ...r })) });
  }

  private parseDue(value: string | null | undefined, ctx: Ctx): Date | null | undefined {
    if (value === undefined) return undefined;
    if (value === null) return null;
    const d = parseDay(value);
    if (!d) throw new BadRequestException('Son onay günü geçersiz.');
    if (value < ctx.today) throw new BadRequestException('Son onay günü geçmişte olamaz.');
    return d;
  }

  private async actorName(tx: Tx, access: Access): Promise<string> {
    const m = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
    return m?.user.fullName ?? 'Bilinmiyor';
  }

  async create(access: Access, dto: CreateAckDocumentDto) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const title = normalizeTitle(dto.title);
      if (title.length < 3) throw new BadRequestException('Başlık en az 3 karakter olmalı.');
      const audience = dto.audience ? audienceFromDto(dto.audience) : emptyAudience();
      if (!audienceIsEmpty(audience)) await this.assertAudience(tx, access, audience, ctx);
      if ((await tx.ackDocument.count()) >= MAX_DOCUMENTS) throw new BadRequestException(tmsg('En fazla {sayi} belge tutulabilir. Kullanılmayan taslakları silin.', { sayi: MAX_DOCUMENTS }));
      const type = (await this.resolveType(tx, dto.type)) ?? { typeCode: null, typeId: null };
      const doc = await tx.ackDocument.create({
        data: {
          accountId: access.accountId,
          title,
          ...type,
          requiresConfirmation: dto.requiresConfirmation ?? true,
          dueDate: this.parseDue(dto.dueDate, ctx) ?? null,
          lateJoinerDays: dto.lateJoinerDays ?? 7,
          reconfirmOnNewVersion: dto.reconfirmOnNewVersion ?? true,
          audienceAll: audience.all,
          createdById: access.userId,
          createdByName: await this.actorName(tx, access),
        },
      });
      await tx.ackDocumentVersion.create({
        data: { accountId: access.accountId, documentId: doc.id, number: 1, title, body: normalizeBody(dto.body ?? '') },
      });
      await this.writeAudience(tx, access.accountId, doc.id, audience);
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.created', entityType: 'ACK_DOCUMENT', entityId: doc.id, meta: { title } });
      return this.detailView(tx, access, await this.loadDoc(tx, doc.id), ctx);
    });
  }

  /**
   * Yayındaki belgede içerik değişikliği için hazırlanan sürümü getirir;
   * yoksa yayındaki sürümün kopyasıyla açar (dosyası da aynı dosyayı gösterir).
   */
  private async ensureDraft(tx: Tx, accountId: string, doc: DocRow) {
    const draft = draftOf(doc);
    if (draft) return tx.ackDocumentVersion.findUniqueOrThrow({ where: { id: draft.id } });
    const current = currentVersion(publishedOf(doc));
    if (!current) throw new ConflictException('Belgenin sürümü bulunamadı.');
    const full = await tx.ackDocumentVersion.findUniqueOrThrow({ where: { id: current.id } });
    return tx.ackDocumentVersion.create({
      data: {
        accountId,
        documentId: doc.id,
        number: current.number + 1,
        title: full.title,
        body: full.body,
        fileKey: full.fileKey,
        fileName: full.fileName,
        fileMime: full.fileMime,
        fileSize: full.fileSize,
        fileSha256: full.fileSha256,
      },
    });
  }

  async update(access: Access, id: string, dto: UpdateAckDocumentDto) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      if (doc.status === 'ARCHIVED') throw new ConflictException('Arşivdeki belge değiştirilemez. Önce arşivden çıkarın.');
      const changed: string[] = [];
      const data: Prisma.AckDocumentUncheckedUpdateInput = {};

      const type = await this.resolveType(tx, dto.type);
      if (type && (type.typeCode !== doc.typeCode || type.typeId !== doc.typeId)) {
        Object.assign(data, type);
        changed.push('type');
      }
      if (dto.requiresConfirmation !== undefined && dto.requiresConfirmation !== doc.requiresConfirmation) {
        data.requiresConfirmation = dto.requiresConfirmation;
        changed.push('requiresConfirmation');
      }
      if (dto.dueDate !== undefined && dto.dueDate !== dayStr(doc.dueDate)) {
        data.dueDate = this.parseDue(dto.dueDate, ctx);
        changed.push('dueDate');
      }
      if (dto.lateJoinerDays !== undefined && dto.lateJoinerDays !== doc.lateJoinerDays) {
        data.lateJoinerDays = dto.lateJoinerDays;
        changed.push('lateJoinerDays');
      }
      if (dto.reconfirmOnNewVersion !== undefined && dto.reconfirmOnNewVersion !== doc.reconfirmOnNewVersion) {
        data.reconfirmOnNewVersion = dto.reconfirmOnNewVersion;
        changed.push('reconfirmOnNewVersion');
      }
      if (dto.audience) {
        const audience = audienceFromDto(dto.audience);
        if (!audienceIsEmpty(audience)) await this.assertAudience(tx, access, audience, ctx);
        else if (doc.status === 'PUBLISHED') throw new BadRequestException('Yayındaki belgenin hedef kitlesi boş bırakılamaz.');
        if (JSON.stringify(sortAudience(audience)) !== JSON.stringify(sortAudience(audienceOf(doc)))) {
          data.audienceAll = audience.all;
          await this.writeAudience(tx, access.accountId, id, audience);
          changed.push('audience');
        }
      }

      // İçerik: taslakta doğrudan ilk sürüme, yayındaki belgede hazırlanan yeni sürüme yazılır.
      const title = dto.title === undefined ? undefined : normalizeTitle(dto.title);
      if (title !== undefined && title.length < 3) throw new BadRequestException('Başlık en az 3 karakter olmalı.');
      const body = dto.body === undefined ? undefined : normalizeBody(dto.body);
      if (title !== undefined || body !== undefined || dto.changeNote !== undefined) {
        const existingDraft = draftOf(doc);
        const current = currentVersion(publishedOf(doc));
        const base = existingDraft ?? current!;
        const baseFull = await tx.ackDocumentVersion.findUniqueOrThrow({ where: { id: base.id } });
        const next = {
          title: title ?? baseFull.title,
          body: body ?? baseFull.body,
          // Yeni açılan taslak önceki sürümün değişiklik notunu devralmaz.
          changeNote: dto.changeNote === undefined ? (existingDraft ? baseFull.changeNote : null) : dto.changeNote?.trim() || null,
        };
        const differs = next.title !== baseFull.title || next.body !== baseFull.body || (existingDraft ? next.changeNote !== baseFull.changeNote : !!next.changeNote);
        if (differs) {
          const draft = await this.ensureDraft(tx, access.accountId, doc);
          await tx.ackDocumentVersion.update({ where: { id: draft.id }, data: next });
          if (doc.status === 'DRAFT') data.title = next.title;
          changed.push('content');
        }
      }

      if (Object.keys(data).length) await tx.ackDocument.update({ where: { id }, data });
      if (changed.length) {
        await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.updated', entityType: 'ACK_DOCUMENT', entityId: id, meta: { changed } });
      }
      const fresh = await this.loadDoc(tx, id);
      // Hedef kitle genişlediyse yeni girenlere hemen haber verilir.
      if (changed.includes('audience') || changed.includes('requiresConfirmation')) await this.assign(tx, access.accountId, fresh, ctx);
      return this.detailView(tx, access, fresh, ctx);
    });
  }

  /** Hazırlanan sürüme dosya ekler (PDF ya da resim). Önceki ek değişir. */
  async attachFile(access: Access, id: string, file: UploadedDocumentFile | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Dosya seçin.');
    const maxMb = Math.round(maxDocumentFileBytes() / 1024 / 1024);
    if (file.size > maxDocumentFileBytes()) throw new BadRequestException(tmsg('Dosya en fazla {mb} MB olabilir.', { mb: maxMb }));
    const kind = detectDocumentFile(file.buffer);
    if (!kind) throw new BadRequestException({ statusCode: 400, code: 'FILE_TYPE', message: 'Yalnızca PDF, JPEG, PNG ya da WebP dosyası yüklenebilir.' });
    const key = AckFileStorage.keyFor(access.accountId, id, randomUUID(), kind.ext);
    // Tarayıcı dosya adını latin1 olarak iletir; Türkçe harfler için UTF-8'e çevrilir.
    const original = file.originalname ? Buffer.from(file.originalname, 'latin1').toString('utf8') : undefined;
    let written = false;
    let orphan: string | null = null;
    try {
      const result = await this.db.run(access, async (tx) => {
        const { doc, ctx } = await this.managed(tx, access, id);
        if (doc.status === 'ARCHIVED') throw new ConflictException('Arşivdeki belge değiştirilemez. Önce arşivden çıkarın.');
        const draft = await this.ensureDraft(tx, access.accountId, doc);
        const previous = draft.fileKey;
        await tx.ackDocumentVersion.update({
          where: { id: draft.id },
          data: { fileKey: key, fileName: safeFileName(original, kind.ext), fileMime: kind.mime, fileSize: file.size, fileSha256: sha256Hex(file.buffer) },
        });
        // Dosya işlem içinde yazılır: yazılamazsa kayıt da geri alınır.
        await this.storage.save(key, file.buffer);
        written = true;
        if (previous && (await tx.ackDocumentVersion.count({ where: { fileKey: previous } })) === 0) orphan = previous;
        await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.updated', entityType: 'ACK_DOCUMENT', entityId: id, meta: { changed: ['file'] } });
        return this.detailView(tx, access, await this.loadDoc(tx, id), ctx);
      });
      if (orphan) await this.storage.remove([orphan]);
      return result;
    } catch (e) {
      // İşlem kaydedilemediyse yazılan dosya artık sahipsiz: sil.
      if (written) await this.storage.remove([key]);
      throw e;
    }
  }

  async removeFile(access: Access, id: string) {
    let orphan: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      if (doc.status === 'ARCHIVED') throw new ConflictException('Arşivdeki belge değiştirilemez. Önce arşivden çıkarın.');
      const draft = await this.ensureDraft(tx, access.accountId, doc);
      if (!draft.fileKey) throw new NotFoundException('Belgenin ek dosyası yok.');
      await tx.ackDocumentVersion.update({ where: { id: draft.id }, data: { fileKey: null, fileName: null, fileMime: null, fileSize: null, fileSha256: null } });
      if ((await tx.ackDocumentVersion.count({ where: { fileKey: draft.fileKey } })) === 0) orphan = draft.fileKey;
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.updated', entityType: 'ACK_DOCUMENT', entityId: id, meta: { changed: ['file'] } });
      return this.detailView(tx, access, await this.loadDoc(tx, id), ctx);
    });
    if (orphan) await this.storage.remove([orphan]);
    return result;
  }

  /** Taslağı ya da hazırlanan yeni sürümü yayınlar. */
  async publish(access: Access, id: string, dto: PublishAckDocumentDto) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      if (doc.status === 'ARCHIVED') throw new ConflictException('Arşivdeki belge yayınlanamaz. Önce arşivden çıkarın.');
      const draftMeta = draftOf(doc);
      if (!draftMeta) throw new ConflictException('Yayınlanacak bir değişiklik yok.');
      const draft = await tx.ackDocumentVersion.findUniqueOrThrow({ where: { id: draftMeta.id } });
      if (!draft.body.trim() && !draft.fileKey) throw new BadRequestException('Belgenin metni ya da ek dosyası olmalı.');
      if (audienceIsEmpty(audienceOf(doc))) throw new BadRequestException('Önce hedef kitleyi seçin.');
      const due = dayStr(doc.dueDate);
      if (due && due < ctx.today) throw new BadRequestException('Son onay günü geçmişte kaldı. Günü ileri alın ya da kaldırın.');
      const hash = contentHash({ title: draft.title, body: draft.body, fileSha256: draft.fileSha256 });
      const current = currentVersion(publishedOf(doc));
      if (current && current.contentHash === hash) throw new ConflictException('Bu sürümün içeriği yayındaki sürümle aynı. Değişiklik yapın ya da taslağı silin.');
      const first = !current;
      const requiresReconfirm = first ? true : (dto.requireReconfirm ?? doc.reconfirmOnNewVersion);
      const name = await this.actorName(tx, access);
      await tx.ackDocumentVersion.update({
        where: { id: draft.id },
        data: { contentHash: hash, requiresReconfirm, publishedAt: ctx.now, publishedById: access.userId, publishedByName: name },
      });
      await tx.ackDocument.update({ where: { id }, data: { status: 'PUBLISHED', title: draft.title, publishedAt: doc.publishedAt ?? ctx.now } });
      await audit(
        tx,
        { accountId: access.accountId, userId: access.userId },
        {
          action: first ? 'ack_document.published' : 'ack_document.version_published',
          entityType: 'ACK_DOCUMENT',
          entityId: id,
          meta: { title: draft.title, version: draft.number, contentHash: hash, requiresReconfirm },
        },
      );
      const fresh = await this.loadDoc(tx, id);
      await this.assign(tx, access.accountId, fresh, ctx);
      return this.detailView(tx, access, fresh, ctx);
    });
  }

  /** Yayındaki belgede hazırlanan (yayınlanmamış) değişikliği siler. */
  async discardDraft(access: Access, id: string) {
    let orphan: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      const draft = draftOf(doc);
      if (!draft || doc.status === 'DRAFT') throw new ConflictException('Silinecek bir değişiklik taslağı yok.');
      await tx.ackDocumentVersion.delete({ where: { id: draft.id } });
      if (draft.fileKey && (await tx.ackDocumentVersion.count({ where: { fileKey: draft.fileKey } })) === 0) orphan = draft.fileKey;
      return this.detailView(tx, access, await this.loadDoc(tx, id), ctx);
    });
    if (orphan) await this.storage.remove([orphan]);
    return result;
  }

  async archive(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      if (doc.status !== 'PUBLISHED') throw new ConflictException(doc.status === 'DRAFT' ? 'Yayınlanmamış taslak arşivlenmez; silebilirsiniz.' : 'Belge zaten arşivde.');
      await tx.ackDocument.update({ where: { id }, data: { status: 'ARCHIVED', archivedAt: ctx.now, archivedByName: await this.actorName(tx, access) } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.archived', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title } });
      return this.detailView(tx, access, await this.loadDoc(tx, id), ctx);
    });
  }

  async restore(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.managed(tx, access, id);
      if (doc.status !== 'ARCHIVED') throw new ConflictException('Belge arşivde değil.');
      await tx.ackDocument.update({ where: { id }, data: { status: 'PUBLISHED', archivedAt: null, archivedByName: null } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.restored', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title } });
      return this.detailView(tx, access, await this.loadDoc(tx, id), ctx);
    });
  }

  /** Hiç yayınlanmamış taslağı siler. Yayınlanmış belge silinmez, arşivlenir (onay kayıtları durur). */
  async remove(access: Access, id: string) {
    const keys: string[] = [];
    await this.db.run(access, async (tx) => {
      const { doc } = await this.managed(tx, access, id);
      if (doc.status !== 'DRAFT' || publishedOf(doc).length > 0) throw new ConflictException('Yayınlanmış belge silinemez; onay kayıtları korunur. Arşivleyebilirsiniz.');
      for (const v of doc.versions) if (v.fileKey) keys.push(v.fileKey);
      await tx.ackDocument.delete({ where: { id } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.deleted', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title } });
    });
    await this.storage.remove(keys);
  }

  // ---------------------------------------------------------------------------
  // Bildirimler: yeni belge, hatırlatma, süre aşımı
  // ---------------------------------------------------------------------------

  /**
   * Hedef kitlede olup bu belge (geçerli sürüm) için henüz haber verilmemiş
   * kişilere bildirim yollar. Yayında, hedef kitle değişince ve zamanlanmış
   * işte çağrılır; yeni katılan kişi de böyle haberdar olur. Aynı kişiye iki
   * kez gitmesini işaret tablosunun tekil anahtarı engeller.
   */
  private async assign(tx: Tx, accountId: string, doc: DocRow, ctx: Ctx): Promise<number> {
    if (doc.status !== 'PUBLISHED') return 0;
    const base = baselineVersion(publishedOf(doc));
    if (!base) return 0;
    const people = this.audiencePeople(doc, ctx);
    if (people.length === 0) return 0;
    const [confs, marks] = await Promise.all([
      tx.ackDocumentConfirmation.findMany({ where: { documentId: doc.id, versionNumber: { gte: base.number } }, select: { membershipId: true } }),
      tx.ackDocumentMark.findMany({ where: { versionId: base.id, kind: 'ASSIGNED' }, select: { membershipId: true } }),
    ]);
    const done = new Set([...confs.map((c) => c.membershipId), ...marks.map((m) => m.membershipId)]);
    const targets = people.filter((p) => !done.has(p.membershipId));
    if (targets.length === 0) return 0;
    await tx.ackDocumentMark.createMany({
      data: targets.map((p) => ({ accountId, documentId: doc.id, versionId: base.id, membershipId: p.membershipId, kind: 'ASSIGNED' as const })),
      skipDuplicates: true,
    });
    const due = dayStr(doc.dueDate);
    const title = (l: Lang) =>
      !doc.requiresConfirmation
        ? t(l, 'Yeni belge: {belge}', { belge: doc.title })
        : base.number > 1
          ? t(l, 'Belge güncellendi, yeniden onayınız bekleniyor: {belge}', { belge: doc.title })
          : t(l, 'Onayınızı bekleyen yeni belge: {belge}', { belge: doc.title });
    await notifyLocalized(this.notifications, tx, accountId, {
      kind: doc.requiresConfirmation ? 'DOCACK_NEW' : 'DOCACK_INFO',
      title,
      body: (l) =>
        !doc.requiresConfirmation
          ? t(l, 'Belgelerim ekranından okuyabilirsiniz.')
          : due
            ? t(l, 'Belgeyi okuyup onaylayın. Son gün: {tarih}.', { tarih: fmtDayTr(due, l) })
            : t(l, 'Belgelerim ekranından okuyup onaylayabilirsiniz.'),
      entityType: 'ACK_DOCUMENT',
      entityId: doc.id,
      recipients: targets.map((p) => p.membershipId),
    });
    return targets.length;
  }

  /** Onay bekleyenlere elle hatırlatma. Aynı belge için 6 saatte bir gönderilebilir. */
  async remind(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const doc = await this.loadDoc(tx, id);
      if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
      if (doc.status !== 'PUBLISHED' || !doc.requiresConfirmation) throw new ConflictException('Hatırlatma yalnızca yayındaki, onay istenen belgeler için gönderilir.');
      const wait = reminderWait(doc.lastReminderAt, ctx.now);
      if (wait > 0) {
        throw new HttpException(
          { statusCode: 429, code: 'REMINDER_TOO_SOON', message: tmsg('Bu belge için kısa süre önce hatırlatma gönderildi. {dakika} dakika sonra yeniden gönderebilirsiniz.', { dakika: wait }), retryAfterMinutes: wait },
          429,
        );
      }
      const { confs, resps } = await this.refs(tx, [id]);
      const targets = this.statuses(doc, ctx, confs.get(id) ?? [], resps.get(id) ?? []).filter(
        (s) => (s.state === 'PENDING' || s.state === 'OVERDUE') && this.covers(access, MANAGE, s.person),
      );
      if (targets.length === 0) throw new BadRequestException('Hatırlatılacak kimse yok: kapsamınızdaki herkes onaylamış ya da itiraz etmiş.');
      const overdue = targets.filter((t) => t.state === 'OVERDUE').length;
      const due = dayStr(doc.dueDate);
      await notifyLocalized(this.notifications, tx, access.accountId, {
        kind: 'DOCACK_REMINDER',
        title: (l) => t(l, 'Hatırlatma: {belge} belgesini onaylamanız bekleniyor', { belge: doc.title }),
        body: (l) => (due ? t(l, 'Son gün: {tarih}. Belgelerim ekranından okuyup onaylayabilirsiniz.', { tarih: fmtDayTr(due, l) }) : t(l, 'Belgelerim ekranından okuyup onaylayabilirsiniz.')),
        entityType: 'ACK_DOCUMENT',
        entityId: id,
        recipients: targets.map((t) => t.person.membershipId),
        exclude: access.membershipId,
      });
      await tx.ackDocument.update({ where: { id }, data: { lastReminderAt: ctx.now, reminderCount: { increment: 1 } } });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.reminded', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title, people: targets.length, overdue } });
      return { reminded: targets.length, overdue, nextReminderAt: new Date(ctx.now.getTime() + reminderWait(ctx.now, ctx.now) * 60_000) };
    });
  }

  /**
   * Bir hesabın yayındaki belgeleri: yeni katılanlara haber, süresi geçenlere
   * ve yöneticilerine uyarı. Zamanlayıcı çağırır.
   */
  async sweepAccount(accountId: string): Promise<{ assigned: number; overdue: number }> {
    return this.db.run({ accountId }, async (tx) => {
      const docs = await tx.ackDocument.findMany({ where: { status: 'PUBLISHED' }, include: DOC_INCLUDE, take: MAX_DOCUMENTS });
      if (docs.length === 0) return { assigned: 0, overdue: 0 };
      const ctx = await this.context(tx);
      const { confs, resps } = await this.refs(tx, docs.map((d) => d.id));
      let managers: Access[] | null = null;
      let assigned = 0;
      let overdue = 0;
      for (const doc of docs) {
        assigned += await this.assign(tx, accountId, doc, ctx);
        if (!doc.requiresConfirmation) continue;
        const base = baselineVersion(publishedOf(doc));
        if (!base) continue;
        const late = this.statuses(doc, ctx, confs.get(doc.id) ?? [], resps.get(doc.id) ?? []).filter((s) => s.state === 'OVERDUE');
        if (late.length === 0) continue;
        const marks = await tx.ackDocumentMark.findMany({ where: { versionId: base.id, kind: { in: ['OVERDUE', 'OVERDUE_SUMMARY'] } }, select: { membershipId: true, kind: true } });
        const told = new Set(marks.filter((m) => m.kind === 'OVERDUE').map((m) => m.membershipId));
        const fresh = late.filter((s) => !told.has(s.person.membershipId));
        if (fresh.length === 0) continue;
        overdue += fresh.length;
        await tx.ackDocumentMark.createMany({
          data: fresh.map((s) => ({ accountId, documentId: doc.id, versionId: base.id, membershipId: s.person.membershipId, kind: 'OVERDUE' as const })),
          skipDuplicates: true,
        });
        await notifyLocalized(this.notifications, tx, accountId, {
          kind: 'DOCACK_OVERDUE',
          title: (l) => t(l, 'Onay süresi geçti: {belge}', { belge: doc.title }),
          body: (l) => t(l, 'Belgeyi Belgelerim ekranından okuyup onaylamanız bekleniyor.'),
          entityType: 'ACK_DOCUMENT',
          entityId: doc.id,
          recipients: fresh.map((s) => s.person.membershipId),
        });
        // Yöneticiye belge başına bir kez: kapsadığı kişilerden süresi geçen var.
        managers ??= (await memberAccesses(tx, accountId)).filter((a) => a.has(MANAGE));
        const summarized = new Set(marks.filter((m) => m.kind === 'OVERDUE_SUMMARY').map((m) => m.membershipId));
        for (const m of managers) {
          if (summarized.has(m.membershipId)) continue;
          const mine = late.filter((s) => s.person.membershipId !== m.membershipId && this.covers(m, MANAGE, s.person));
          if (mine.length === 0) continue;
          await tx.ackDocumentMark.createMany({
            data: [{ accountId, documentId: doc.id, versionId: base.id, membershipId: m.membershipId, kind: 'OVERDUE_SUMMARY' as const }],
            skipDuplicates: true,
          });
          const names = mine
            .slice(0, 3)
            .map((s) => s.person.name)
            .join(', ');
          await notifyLocalized(this.notifications, tx, accountId, {
            kind: 'DOCACK_OVERDUE_SUMMARY',
            title: (l) => t(l, '{belge}: {sayi} kişi süresinde onaylamadı', { belge: doc.title, sayi: mine.length }),
            body: (l) =>
              mine.length > 3
                ? t(l, '{kisiler} ve {sayi} kişi daha. Belge onayları sayfasından hatırlatma gönderebilirsiniz.', { kisiler: names, sayi: mine.length - 3 })
                : t(l, '{kisiler}. Belge onayları sayfasından hatırlatma gönderebilirsiniz.', { kisiler: names }),
            entityType: 'ACK_DOCUMENT',
            entityId: doc.id,
            recipients: [m.membershipId],
          });
        }
      }
      return { assigned, overdue };
    }, { timeoutMs: 30_000 });
  }

  /** Zamanlayıcı: bütün hesaplar. Bir hesaptaki hata diğerlerini durdurmaz. */
  async sweepDue(): Promise<{ assigned: number; overdue: number }> {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT ack_document_account_ids AS id FROM ack_document_account_ids()`),
    );
    const total = { assigned: 0, overdue: 0 };
    for (const { id } of rows) {
      try {
        const r = await this.sweepAccount(id);
        total.assigned += r.assigned;
        total.overdue += r.overdue;
      } catch (e) {
        this.logger.error(`Belge onayı bildirimleri gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  // ---------------------------------------------------------------------------
  // Yönetici: onay kayıtları
  // ---------------------------------------------------------------------------

  private async recordRows(tx: Tx, access: Access, doc: DocRow, ctx: Ctx, q: AckRecordsQueryDto) {
    const published = publishedOf(doc);
    const current = currentVersion(published);
    const [confRows, respRows, openMarks] = await Promise.all([
      tx.ackDocumentConfirmation.findMany({ where: { documentId: doc.id }, orderBy: { confirmedAt: 'asc' } }),
      tx.ackDocumentResponse.findMany({ where: { documentId: doc.id }, orderBy: { createdAt: 'asc' } }),
      current ? tx.ackDocumentMark.findMany({ where: { versionId: current.id, kind: 'OPENED' }, select: { membershipId: true, createdAt: true } }) : [],
    ]);
    const audience = this.audiencePeople(doc, ctx).filter((p) => this.sees(access, p));
    const inAudience = new Set(audience.map((p) => p.membershipId));
    const statuses = this.statuses(doc, ctx, confRows, respRows, audience);
    const lastConf = new Map(confRows.map((c) => [c.membershipId, c]));
    const lastResp = new Map(respRows.map((r) => [r.membershipId, r]));
    const opened = new Map(openMarks.map((m) => [m.membershipId, m.createdAt]));
    const row = (p: { membershipId: string; name: string; roleId: string | null; roleName: string; branches: WorkBranch[]; all: boolean; joinedAt: Date | null }, state: PersonState | 'FORMER', dueDay: string | null) => {
      const c = lastConf.get(p.membershipId);
      const r = lastResp.get(p.membershipId);
      return {
        membershipId: p.membershipId,
        name: p.name,
        roleId: p.roleId,
        roleName: p.roleName,
        branchIds: p.all ? [] : p.branches.map((b) => b.id),
        businessIds: p.all ? [] : [...new Set(p.branches.map((b) => b.businessId))],
        branchNames: p.all ? ['Bütün şubeler'] : p.branches.map((b) => b.name),
        joinedAt: p.joinedAt,
        /** Kişi artık hedef kitlede değil (ayrıldı, rolü ya da şubesi değişti); kaydı durur. */
        inAudience: state !== 'FORMER',
        state: state === 'FORMER' ? ('CONFIRMED' as PersonState) : state,
        stateLabel: state === 'FORMER' ? 'Onayladı (artık hedef kitlede değil)' : STATE_LABEL[state],
        dueDate: dueDay,
        openedAt: c?.openedAt ?? opened.get(p.membershipId) ?? null,
        confirmation: c
          ? {
              id: c.id,
              recordNo: recordNo(c.id),
              versionNumber: c.versionNumber,
              /** Onay geçerli sürümden eski bir sürüme verilmiş. */
              outdated: !!current && c.versionNumber < current.number,
              confirmedAt: c.confirmedAt,
              ip: c.ip,
              userAgent: c.userAgent,
              contentHash: c.contentHash,
              method: c.method,
            }
          : null,
        lastResponse: r ? { id: r.id, kind: r.kind, note: r.note, createdAt: r.createdAt, versionNumber: r.versionNumber, answered: !!r.answeredAt } : null,
      };
    };
    const rows = statuses.map((s) => row(s.person, s.state, s.dueDay));
    // Hedef kitleden çıkmış ama onay kaydı olan kişiler: kayıt kaybolmaz.
    for (const c of lastConf.values()) {
      if (inAudience.has(c.membershipId)) continue;
      const p = ctx.personById.get(c.membershipId);
      if (p ? !this.sees(access, p) : access.scopeOf(VIEW) !== 'ACCOUNT') continue;
      rows.push(
        row(
          p ?? { membershipId: c.membershipId, name: c.personName, roleId: null, roleName: 'Hesaptan ayrıldı', branches: [], all: false, joinedAt: null },
          'FORMER',
          null,
        ),
      );
    }
    const needle = foldTr(q.q ?? '');
    const filtered = rows.filter(
      (r) =>
        (!q.status || (r.inAudience && r.state === q.status)) &&
        (!q.roleId || r.roleId === q.roleId) &&
        (!q.branchId || r.branchIds.includes(q.branchId)) &&
        (!q.businessId || r.businessIds.includes(q.businessId)) &&
        (!needle || foldTr(r.name).includes(needle)),
    );
    const order: Record<string, number> = { OVERDUE: 0, REJECTED: 1, PENDING: 2, CONFIRMED: 3, INFO: 4 };
    filtered.sort((a, b) => Number(b.inAudience) - Number(a.inAudience) || order[a.state] - order[b.state] || a.name.localeCompare(b.name, 'tr'));
    return { rows: filtered, progress: summarize(statuses.map((s) => s.state)), current };
  }

  private async recordsContext(tx: Tx, access: Access, id: string) {
    const ctx = await this.context(tx);
    const doc = await this.loadDoc(tx, id);
    if (!this.canSee(access, doc, ctx) || doc.status === 'DRAFT') throw new NotFoundException('Belge bulunamadı.');
    return { doc, ctx };
  }

  /** Kişi kişi durum tablosu (DOC_ACK_VIEW). */
  async records(access: Access, id: string, q: AckRecordsQueryDto) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.recordsContext(tx, access, id);
      const { rows, progress, current } = await this.recordRows(tx, access, doc, ctx, q);
      const roles = new Map<string, string>();
      const branches = new Map<string, string>();
      for (const p of this.audiencePeople(doc, ctx).filter((x) => this.sees(access, x))) {
        roles.set(p.roleId, p.roleName);
        if (!p.all) for (const b of p.branches) branches.set(b.id, b.name);
      }
      return {
        document: { id: doc.id, title: doc.title, status: doc.status, requiresConfirmation: doc.requiresConfirmation, currentVersionNumber: current?.number ?? null, dueDate: dayStr(doc.dueDate) },
        progress,
        rows,
        filters: {
          roles: [...roles].map(([rid, name]) => ({ id: rid, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
          branches: [...branches].map(([bid, name]) => ({ id: bid, name })).sort((a, b) => a.name.localeCompare(b.name, 'tr')),
        },
        legalNote: ACK_LEGAL_NOTE,
      };
    });
  }

  /** Onay kayıtları CSV olarak. İndirme işlem kaydına yazılır. */
  async recordsCsv(access: Access, id: string, q: AckRecordsQueryDto, lang: Lang = 'tr'): Promise<{ csv: string; filename: string }> {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.recordsContext(tx, access, id);
      const { rows } = await this.recordRows(tx, access, doc, ctx, q);
      type Row = (typeof rows)[number];
      const csv = toCsv<Row>(
        [
          { header: t(lang, 'Belge'), value: () => doc.title },
          { header: t(lang, 'Ad soyad'), value: (r) => r.name },
          { header: t(lang, 'Rol'), value: (r) => r.roleName },
          { header: t(lang, 'Şube'), value: (r) => r.branchNames.map((n) => (n === 'Bütün şubeler' ? t(lang, 'Bütün şubeler') : n)).join(', ') },
          { header: t(lang, 'Durum'), value: (r) => (lang === 'tr' ? r.stateLabel : ackStateText(lang, r.inAudience ? r.state : 'FORMER')) },
          { header: t(lang, 'Son onay günü'), value: (r) => r.dueDate ?? '' },
          { header: t(lang, 'İlk açılış'), value: (r) => fmtInstant(r.openedAt, ctx.tz) },
          { header: t(lang, 'Onay zamanı'), value: (r) => fmtInstant(r.confirmation?.confirmedAt, ctx.tz) },
          { header: t(lang, 'Onaylanan sürüm'), value: (r) => r.confirmation?.versionNumber ?? '' },
          { header: t(lang, 'Kayıt no'), value: (r) => r.confirmation?.recordNo ?? '' },
          { header: t(lang, 'IP adresi'), value: (r) => r.confirmation?.ip ?? '' },
          { header: t(lang, 'Tarayıcı'), value: (r) => r.confirmation?.userAgent ?? '' },
          { header: t(lang, 'İçerik özeti (SHA-256)'), value: (r) => r.confirmation?.contentHash ?? '' },
          { header: t(lang, 'Kimlik doğrulama'), value: (r) => (r.confirmation ? t(lang, 'Parola yeniden girildi') : '') },
          {
            header: t(lang, 'Son soru ya da itiraz'),
            value: (r) =>
              r.lastResponse
                ? r.lastResponse.kind === 'REJECTION'
                  ? t(lang, 'İtiraz: {not}', { not: r.lastResponse.note })
                  : t(lang, 'Soru: {not}', { not: r.lastResponse.note })
                : '',
          },
        ],
        rows,
      );
      await audit(
        tx,
        { accountId: access.accountId, userId: access.userId },
        { action: 'ack_document.records_exported', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title, rows: rows.length, filters: { ...q } } },
      );
      return { csv, filename: `belge-onaylari-${slug(doc.title)}-${ctx.today}.csv` };
    });
  }

  /** Bir kişinin bu belgedeki onay kaydı: yazdırılabilir döküm (bütün sürümler, içerik özetleriyle). */
  async personRecord(access: Access, id: string, membershipId: string) {
    return this.db.run(access, async (tx) => {
      const { doc, ctx } = await this.recordsContext(tx, access, id);
      const p = ctx.personById.get(membershipId);
      if (p ? !this.sees(access, p) : access.scopeOf(VIEW) !== 'ACCOUNT') throw new NotFoundException('Kişi bulunamadı.');
      const [confs, resps, account] = await Promise.all([
        tx.ackDocumentConfirmation.findMany({ where: { documentId: id, membershipId }, include: { version: true }, orderBy: { confirmedAt: 'asc' } }),
        tx.ackDocumentResponse.findMany({ where: { documentId: id, membershipId }, orderBy: { createdAt: 'asc' } }),
        tx.account.findUniqueOrThrow({ where: { id: access.accountId }, select: { name: true } }),
      ]);
      if (!p && confs.length === 0) throw new NotFoundException('Kişi bulunamadı.');
      return {
        account: { name: account.name },
        document: { id: doc.id, title: doc.title, type: this.typeView(doc), status: doc.status },
        person: {
          membershipId,
          name: p?.name ?? confs[0].personName,
          roleName: p?.roleName ?? 'Hesaptan ayrıldı',
          branchNames: p ? (p.all ? ['Bütün şubeler'] : p.branches.map((b) => b.name)) : [],
        },
        confirmations: confs.map((c) => ({
          id: c.id,
          recordNo: recordNo(c.id),
          versionNumber: c.versionNumber,
          versionTitle: c.version.title,
          versionBody: c.version.body,
          versionFile: c.version.fileKey ? { name: c.version.fileName!, sha256: c.version.fileSha256! } : null,
          versionPublishedAt: c.version.publishedAt,
          personName: c.personName,
          statement: c.statement,
          method: c.method,
          openedAt: c.openedAt,
          confirmedAt: c.confirmedAt,
          ip: c.ip,
          userAgent: c.userAgent,
          contentHash: c.contentHash,
          /** Saklanan sürümün özeti onay anındaki özetle aynı mı (sürüm sonradan değişmemiş mi)? */
          hashMatches: contentHash({ title: c.version.title, body: c.version.body, fileSha256: c.version.fileSha256 }) === c.contentHash,
        })),
        responses: resps.map((r) => ({
          id: r.id,
          kind: r.kind,
          note: r.note,
          versionNumber: r.versionNumber,
          createdAt: r.createdAt,
          answer: r.answer,
          answeredAt: r.answeredAt,
          answeredByName: r.answeredByName,
        })),
        timeZone: ctx.tz,
        generatedAt: ctx.now,
        legalNote: ACK_LEGAL_NOTE,
      };
    });
  }

  async answer(access: Access, id: string, responseId: string, dto: AnswerAckResponseDto) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const doc = await this.loadDoc(tx, id);
      if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
      const r = await tx.ackDocumentResponse.findFirst({ where: { id: responseId, documentId: id } });
      if (!r) throw new NotFoundException('Soru ya da itiraz bulunamadı.');
      const p = ctx.personById.get(r.membershipId);
      if (!p || !this.covers(access, MANAGE, p)) throw new ForbiddenException('Bu kişinin sorusunu yanıtlama yetkiniz yok.');
      if (r.answeredAt) throw new ConflictException('Bu soru zaten yanıtlandı.');
      const answer = normalizeBody(dto.answer);
      if (answer.length < 2) throw new BadRequestException('Yanıt en az 2 karakter olmalı.');
      await tx.ackDocumentResponse.update({
        where: { id: r.id },
        data: { answer, answeredAt: ctx.now, answeredById: access.userId, answeredByName: await this.actorName(tx, access) },
      });
      await notifyLocalized(this.notifications, tx, access.accountId, {
        kind: 'DOCACK_ANSWERED',
        title: (l) => (r.kind === 'REJECTION' ? t(l, 'İtirazınız yanıtlandı: {belge}', { belge: doc.title }) : t(l, 'Sorunuz yanıtlandı: {belge}', { belge: doc.title })),
        body: answer,
        entityType: 'ACK_DOCUMENT',
        entityId: id,
        recipients: [r.membershipId],
        exclude: access.membershipId,
      });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.answered', entityType: 'ACK_DOCUMENT', entityId: id, meta: { responseId: r.id, kind: r.kind, person: p.name } });
      return this.detailView(tx, access, doc, ctx);
    });
  }

  /** Bir sürümün ek dosyası (yönetici). */
  async versionFile(access: Access, id: string, versionId: string) {
    this.assertManagerial(access);
    const v = await this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const doc = await this.loadDoc(tx, id);
      if (!this.canSee(access, doc, ctx)) throw new NotFoundException('Belge bulunamadı.');
      const meta = doc.versions.find((x) => x.id === versionId);
      // Yayınlanmamış sürümün dosyasını yalnızca belgeyi yönetebilen görür.
      if (!meta || !meta.fileKey || (!meta.publishedAt && !this.canManage(access, doc, ctx))) throw new NotFoundException('Dosya bulunamadı.');
      return meta;
    });
    return this.readFile(v);
  }

  private async readFile(v: Pick<VersionMeta, 'fileKey' | 'fileName' | 'fileMime'>) {
    try {
      return { data: await this.storage.read(v.fileKey!), mime: v.fileMime!, name: v.fileName! };
    } catch {
      throw new NotFoundException('Dosya bulunamadı.');
    }
  }

  // ---------------------------------------------------------------------------
  // Personel: belgelerim
  // ---------------------------------------------------------------------------

  /** Kişinin göreceği belgeler: hedef kitlesinde olduğu yayındaki belgeler ve geçmişte onayladıkları. */
  private async myDocs(tx: Tx, access: Access, ctx: Ctx) {
    const me = ctx.personById.get(access.membershipId);
    if (!me) return { me: null, docs: [] as DocRow[], confs: [] as Prisma.AckDocumentConfirmationGetPayload<object>[] };
    const confs = await tx.ackDocumentConfirmation.findMany({ where: { membershipId: me.membershipId }, orderBy: { confirmedAt: 'asc' } });
    const confirmedIds = [...new Set(confs.map((c) => c.documentId))];
    const rows = await tx.ackDocument.findMany({
      where: { OR: [{ status: 'PUBLISHED' }, { id: { in: confirmedIds }, status: 'ARCHIVED' }] },
      include: DOC_INCLUDE,
      orderBy: { publishedAt: 'desc' },
      take: MAX_DOCUMENTS,
    });
    const docs = rows.filter((d) => confirmedIds.includes(d.id) || (d.status === 'PUBLISHED' && matchesAudience(audienceOf(d), me)));
    return { me, docs, confs };
  }

  private myItem(doc: DocRow, me: PersonRow, ctx: Ctx, confs: { documentId: string; id: string; versionNumber: number; confirmedAt: Date; contentHash: string }[], resps: RespRef[]) {
    const published = publishedOf(doc);
    const current = currentVersion(published)!;
    const base = baselineVersion(published)!;
    const mine = confs.filter((c) => c.documentId === doc.id);
    const inAudience = doc.status === 'PUBLISHED' && matchesAudience(audienceOf(doc), me);
    const [status] = this.statuses(doc, ctx, mine.map((c) => ({ membershipId: me.membershipId, versionNumber: c.versionNumber })), resps.filter((r) => r.membershipId === me.membershipId), [me]);
    const valid = [...mine].reverse().find((c) => c.versionNumber >= base.number) ?? null;
    const latest = mine.length ? mine[mine.length - 1] : null;
    // Hedef kitle dışında kalan ya da arşivlenen belge yalnızca geçmiş kayıt olarak görünür.
    const state: PersonState = !inAudience ? (latest ? 'CONFIRMED' : 'INFO') : status.state;
    return {
      id: doc.id,
      title: doc.title,
      type: this.typeView(doc),
      archived: doc.status === 'ARCHIVED',
      inAudience,
      requiresConfirmation: doc.requiresConfirmation,
      state,
      stateLabel: labelText(STATE_LABEL[state]),
      dueDate: inAudience && state !== 'CONFIRMED' && state !== 'INFO' ? status.dueDay : null,
      versionId: current.id,
      versionNumber: current.number,
      publishedAt: current.publishedAt,
      hasFile: !!current.fileKey,
      /** Kişi daha önce onaylamış, belge güncellenince yeniden onayı istenmiş. */
      updatedSinceConfirm: state !== 'CONFIRMED' && !!latest,
      confirmation: (valid ?? (!inAudience ? latest : null))
        ? (() => {
            const c = (valid ?? latest)!;
            return { recordNo: recordNo(c.id), versionNumber: c.versionNumber, confirmedAt: c.confirmedAt, contentHash: c.contentHash };
          })()
        : null,
      canConfirm: inAudience && doc.requiresConfirmation && state !== 'CONFIRMED',
    };
  }

  async my(access: Access) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.context(tx);
      const { me, docs, confs } = await this.myDocs(tx, access, ctx);
      if (!me) return { documents: [], pendingCount: 0, overdueCount: 0 };
      const respRows = docs.length
        ? await tx.ackDocumentResponse.findMany({
            where: { membershipId: me.membershipId, documentId: { in: docs.map((d) => d.id) } },
            select: { documentId: true, membershipId: true, kind: true, versionNumber: true },
            orderBy: { createdAt: 'asc' },
          })
        : [];
      const items = docs.map((d) => this.myItem(d, me, ctx, confs, respRows.filter((r) => r.documentId === d.id)));
      const order: Record<PersonState, number> = { OVERDUE: 0, PENDING: 1, REJECTED: 2, INFO: 3, CONFIRMED: 4 };
      items.sort((a, b) => order[a.state] - order[b.state] || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || b.publishedAt.getTime() - a.publishedAt.getTime());
      return {
        documents: items,
        pendingCount: items.filter((i) => i.canConfirm).length,
        overdueCount: items.filter((i) => i.state === 'OVERDUE').length,
      };
    });
  }

  private async myOne(tx: Tx, access: Access, id: string) {
    const ctx = await this.context(tx);
    const { me, docs, confs } = await this.myDocs(tx, access, ctx);
    const doc = docs.find((d) => d.id === id);
    if (!me || !doc) throw new NotFoundException('Belge bulunamadı.');
    return { ctx, me, doc, confs: confs.filter((c) => c.documentId === id) };
  }

  async myDetail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const { ctx, me, doc, confs } = await this.myOne(tx, access, id);
      const responses = await tx.ackDocumentResponse.findMany({ where: { documentId: id, membershipId: me.membershipId }, orderBy: { createdAt: 'asc' } });
      const item = this.myItem(doc, me, ctx, confs, responses.map((r) => ({ membershipId: r.membershipId, kind: r.kind, versionNumber: r.versionNumber })));
      const version = await tx.ackDocumentVersion.findUniqueOrThrow({ where: { id: item.versionId } });
      const opened = await tx.ackDocumentMark.findFirst({ where: { versionId: version.id, membershipId: me.membershipId, kind: 'OPENED' }, select: { createdAt: true } });
      return {
        ...item,
        version: {
          id: version.id,
          number: version.number,
          title: version.title,
          body: version.body,
          changeNote: version.changeNote,
          publishedAt: version.publishedAt,
          file: fileView(version),
        },
        openedAt: opened?.createdAt ?? null,
        history: confs.map((c) => ({ recordNo: recordNo(c.id), versionNumber: c.versionNumber, confirmedAt: c.confirmedAt, contentHash: c.contentHash })),
        responses: responses.map((r) => ({
          id: r.id,
          kind: r.kind,
          note: r.note,
          versionNumber: r.versionNumber,
          createdAt: r.createdAt,
          answer: r.answer,
          answeredAt: r.answeredAt,
          answeredByName: r.answeredByName,
        })),
        canRespond: item.inAudience && !responses.some((r) => !r.answeredAt),
        canReject: item.canConfirm,
        statement: ACK_STATEMENT,
        legalNote: ACK_LEGAL_NOTE,
      };
    });
  }

  /** Kişi belgenin geçerli sürümünü açtı: ilk açılış anı saklanır (onayın ön koşulu). */
  async myOpen(access: Access, id: string, dto: OpenAckDocumentDto) {
    return this.db.run(access, async (tx) => {
      const { me, doc } = await this.myOne(tx, access, id);
      const current = currentVersion(publishedOf(doc))!;
      if (dto.versionId !== current.id) throw new ConflictException({ statusCode: 409, code: 'VERSION_CHANGED', message: 'Belge güncellendi. Sayfayı yenileyip yeni sürümü okuyun.' });
      await tx.ackDocumentMark.createMany({
        data: [{ accountId: access.accountId, documentId: id, versionId: current.id, membershipId: me.membershipId, kind: 'OPENED' }],
        skipDuplicates: true,
      });
      const mark = await tx.ackDocumentMark.findFirstOrThrow({ where: { versionId: current.id, membershipId: me.membershipId, kind: 'OPENED' }, select: { createdAt: true } });
      return { openedAt: mark.createdAt };
    });
  }

  async myFile(access: Access, id: string) {
    const v = await this.db.run(access, async (tx) => {
      const { doc } = await this.myOne(tx, access, id);
      const current = currentVersion(publishedOf(doc))!;
      if (!current.fileKey) throw new NotFoundException('Belgenin ek dosyası yok.');
      return current;
    });
    return this.readFile(v);
  }

  /**
   * Okundu onayı. Kişi parolasını yeniden girer; kayıt sürümün içerik
   * özetiyle, zamanla, IP adresi ve tarayıcı bilgisiyle yazılır.
   */
  async myConfirm(access: Access, id: string, dto: ConfirmAckDocumentDto) {
    const user = await this.db.run({ userId: access.userId }, (tx) => tx.user.findUnique({ where: { id: access.userId }, select: { passwordHash: true } }));
    if (!user || !(await verifyPassword(dto.password, user.passwordHash))) {
      throw new BadRequestException({ statusCode: 400, code: 'WRONG_PASSWORD', message: 'Parola yanlış. Onay kaydedilmedi.' });
    }
    return this.db.run(access, async (tx) => {
      const { ctx, me, doc, confs } = await this.myOne(tx, access, id);
      if (doc.status !== 'PUBLISHED' || !matchesAudience(audienceOf(doc), me)) throw new ConflictException('Bu belge artık onaya açık değil.');
      if (!doc.requiresConfirmation) throw new ConflictException('Bu belge için onay istenmiyor.');
      const current = currentVersion(publishedOf(doc))!;
      if (dto.versionId !== current.id) throw new ConflictException({ statusCode: 409, code: 'VERSION_CHANGED', message: 'Belge güncellendi. Sayfayı yenileyip yeni sürümü okuyun.' });
      if (confs.some((c) => c.versionId === current.id)) throw new ConflictException('Bu sürümü zaten onayladınız.');
      const opened = await tx.ackDocumentMark.findFirst({ where: { versionId: current.id, membershipId: me.membershipId, kind: 'OPENED' }, select: { createdAt: true } });
      if (!opened) throw new ConflictException({ statusCode: 409, code: 'NOT_OPENED', message: 'Onaydan önce belgeyi açıp okuyun.' });
      const req = currentRequestMeta();
      const row = await tx.ackDocumentConfirmation.create({
        data: {
          accountId: access.accountId,
          documentId: id,
          versionId: current.id,
          versionNumber: current.number,
          membershipId: me.membershipId,
          userId: access.userId,
          personName: me.name,
          statement: ACK_STATEMENT,
          contentHash: current.contentHash!,
          method: 'PASSWORD',
          openedAt: opened.createdAt,
          confirmedAt: ctx.now,
          ip: req.ip ?? null,
          userAgent: req.userAgent ? req.userAgent.slice(0, 300) : null,
        },
      });
      await audit(
        tx,
        { accountId: access.accountId, userId: access.userId },
        { action: 'ack_document.confirmed', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title, version: current.number, recordNo: recordNo(row.id), contentHash: row.contentHash } },
      );
      return { recordNo: recordNo(row.id), versionNumber: row.versionNumber, confirmedAt: row.confirmedAt, contentHash: row.contentHash };
    });
  }

  /** Soru ya da itiraz: belgeyi yöneten ve kişiyi kapsayan yöneticilere gider. */
  async myRespond(access: Access, id: string, dto: RespondAckDocumentDto) {
    return this.db.run(access, async (tx) => {
      const { ctx, me, doc, confs } = await this.myOne(tx, access, id);
      if (doc.status !== 'PUBLISHED' || !matchesAudience(audienceOf(doc), me)) throw new ConflictException('Bu belge artık yanıta açık değil.');
      const published = publishedOf(doc);
      const current = currentVersion(published)!;
      const base = baselineVersion(published)!;
      if (dto.versionId !== current.id) throw new ConflictException({ statusCode: 409, code: 'VERSION_CHANGED', message: 'Belge güncellendi. Sayfayı yenileyip yeni sürümü okuyun.' });
      if (dto.kind === 'REJECTION') {
        if (!doc.requiresConfirmation) throw new ConflictException('Bu belge için onay istenmiyor; soru yazabilirsiniz.');
        if (confs.some((c) => c.versionNumber >= base.number)) throw new ConflictException('Bu belgeyi onayladınız; itiraz yerine soru yazabilirsiniz.');
      }
      const note = normalizeBody(dto.note);
      if (note.length < 3) throw new BadRequestException('Notunuz en az 3 karakter olmalı.');
      if (await tx.ackDocumentResponse.count({ where: { documentId: id, membershipId: me.membershipId, answeredAt: null } })) {
        throw new ConflictException('Yanıt bekleyen bir sorunuz ya da itirazınız var. Yanıtlanınca yenisini yazabilirsiniz.');
      }
      const row = await tx.ackDocumentResponse.create({
        data: { accountId: access.accountId, documentId: id, versionId: current.id, versionNumber: current.number, membershipId: me.membershipId, personName: me.name, kind: dto.kind, note },
      });
      const managers = (await memberAccesses(tx, access.accountId)).filter((a) => this.covers(a, MANAGE, me)).map((a) => a.membershipId);
      await notifyLocalized(this.notifications, tx, access.accountId, {
        kind: dto.kind === 'REJECTION' ? 'DOCACK_REJECTED' : 'DOCACK_QUESTION',
        title: (l) =>
          dto.kind === 'REJECTION'
            ? t(l, '{kisi} belgeye itiraz etti: {belge}', { kisi: me.name, belge: doc.title })
            : t(l, '{kisi} belge hakkında soru sordu: {belge}', { kisi: me.name, belge: doc.title }),
        body: note,
        entityType: 'ACK_DOCUMENT',
        entityId: id,
        recipients: managers,
        exclude: access.membershipId,
      });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'ack_document.responded', entityType: 'ACK_DOCUMENT', entityId: id, meta: { title: doc.title, kind: dto.kind, version: current.number } });
      void ctx;
      return { id: row.id, kind: row.kind, createdAt: row.createdAt };
    });
  }
}

function sortAudience(a: Audience): Audience {
  return {
    all: a.all,
    businessIds: [...a.businessIds].sort(),
    branchIds: [...a.branchIds].sort(),
    roleIds: [...a.roleIds].sort(),
    membershipIds: [...a.membershipIds].sort(),
  };
}
