/**
 * Yönetici duyuruları (42. aşama).
 *
 * Yönetici (ANNOUNCEMENT_MANAGE) bir başlık, metin ve isteğe bağlı görselle
 * duyuru hazırlar; hedef kitle üç türdür:
 *  - Herkes: seçilen şubelerde çalışan herkes (hesap sahipleri hariç),
 *  - Seçili kişiler: adıyla seçilenler,
 *  - O gün vardiyası olanlar: gönderildiği gün (şubenin saatine göre)
 *    seçilen şubelerde vardiyası olanlar.
 * Duyuru hemen ya da ileri bir zamanda gönderilir; gönderilince alıcılar
 * sabitlenir, her alıcı için okundu bilgisi tutulur. Telefona ve web'e
 * bildirim gider; personel duyuruyu `/m/duyurular` ve telefon uygulamasında
 * görür. Hesap kapsamında olmayan yönetici yalnızca kapsadığı şubelere ve
 * kişilere gönderebilir, yalnızca o şubelere giden duyuruları görür.
 */
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Announcement, AnnouncementAudience, Prisma } from '@prisma/client';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { localClock } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { activeBranches, coversPerson, expandUnits, WorkBranch } from '../workforce/workplace';
import { parseDay } from '../workforce/dates';
import { AnnouncementImageStorage, detectImage, MAX_ANNOUNCEMENT_IMAGE_BYTES } from './announcement-image-storage';
import {
  AnnouncementListQueryDto,
  AnnouncementTemplateDto,
  CreateAnnouncementDto,
  MAX_ANNOUNCEMENT_MEMBERS,
  UpdateAnnouncementDto,
} from './notices.dto';
import { t, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { notifyLocalized } from './localized-notify';
import { PANEL_USERS } from '../members/login-type';
import { trContains } from '../db/tr-search';
import { labelText } from '../i18n/label-text';

const DAY = 86_400_000;
const DEFAULT_TZ = 'Europe/Istanbul';
/** Okumayanlara iki elle hatırlatma arasındaki en kısa süre. */
export const ANNOUNCEMENT_REMIND_COOLDOWN_MS = 6 * 3_600_000;
/** İleri tarihli gönderim en çok bu kadar ileri olabilir. */
export const MAX_SCHEDULE_DAYS = 60;

export const AUDIENCE_LABEL: Record<AnnouncementAudience, string> = {
  ALL: 'Herkes',
  MEMBERS: 'Seçili kişiler',
  ON_SHIFT: 'O gün vardiyası olanlar',
  CLOCKED_IN: 'Şu an mesaide olanlar',
};
/** Açık giriş kaydı bundan eskiyse unutulmuş sayılır, "mesaide" listesine girmez. */
const OPEN_CLOCK_MAX_MS = 16 * 3_600_000;

export interface UploadedImage {
  buffer: Buffer;
  size: number;
}

interface Person {
  id: string;
  userId: string;
  name: string;
  roleName: string;
  isOwner: boolean;
  all: boolean;
  branches: WorkBranch[];
}

const clean = (raw: string) =>
  raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
const cleanLine = (raw: string) =>
  // eslint-disable-next-line no-control-regex
  raw.replace(/[\u0000-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, ' ').replace(/\s+/g, ' ').trim();
const uniq = (ids: string[] | undefined) => [...new Set(ids ?? [])];

function csvCell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[";\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Zildeki bildirimde duyuru metninin başı görünür. */
const bellText = (body: string) => (body.length > 200 ? `${body.slice(0, 197)}...` : body);

type NoticePermission = 'ANNOUNCEMENT_MANAGE' | 'ANNOUNCEMENT_SEND' | 'ANNOUNCEMENT_EDIT' | 'ANNOUNCEMENT_DELETE';

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger('Announcements');
  /** Saat (testlerde değiştirilir). */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly storage: AnnouncementImageStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // Ortak
  // ---------------------------------------------------------------------------

  /** Kasa personeli duyuruyu açamaz: alıcı ve okunma oranı dışında kalır. */
  private async people(tx: Tx, branches: WorkBranch[]): Promise<Person[]> {
    const rows = await tx.membership.findMany({
      where: { status: 'ACTIVE', ...PANEL_USERS },
      include: { user: { select: { fullName: true } }, role: { select: { name: true, isOwner: true } }, units: { select: { businessId: true, branchId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((m) => {
      const wp = expandUnits(m.units, branches);
      return { id: m.id, userId: m.userId, name: m.user.fullName, roleName: m.role.name, isOwner: m.role.isOwner, all: wp.all, branches: wp.branches };
    });
  }

  private isAccountScope(access: Access, permission: NoticePermission = 'ANNOUNCEMENT_MANAGE') {
    return access.scopeOf(permission) === 'ACCOUNT';
  }

  /** Yöneticinin duyuru gönderebileceği şubeler. */
  private coveredBranches(access: Access, branches: WorkBranch[], permission: NoticePermission = 'ANNOUNCEMENT_MANAGE') {
    return branches.filter((b) => access.coversBranch(permission, b));
  }

  /** Yönetici bu duyuruyu görebilir mi? Hesap kapsamı her şeyi; diğerleri bütün şubeleri kapsadıkları ya da kendi yazdıklarını. */
  private canSee(access: Access, a: Pick<Announcement, 'branchIds' | 'createdByMembershipId'>, branches: WorkBranch[]) {
    return a.createdByMembershipId === access.membershipId || this.covers(access, 'ANNOUNCEMENT_MANAGE', a, branches);
  }

  /** İznin kapsamı duyurunun bütün şubelerini içeriyor mu? Şubesi seçilmemiş duyuru hesap kapsamı ister. */
  private covers(access: Access, permission: NoticePermission, a: Pick<Announcement, 'branchIds'>, branches: WorkBranch[]) {
    if (this.isAccountScope(access, permission)) return true;
    if (!access.has(permission) || !a.branchIds.length) return false;
    const byId = new Map(branches.map((b) => [b.id, b]));
    return a.branchIds.every((id) => {
      const b = byId.get(id);
      return !b || access.coversBranch(permission, b);
    });
  }

  /** Kişinin bu duyuruda yapabilecekleri. Kendi taslağını değiştirmek ve silmek ayrı izin istemez. */
  private rights(access: Access, a: Announcement, branches: WorkBranch[]) {
    const own = a.createdByMembershipId === access.membershipId;
    const ownDraft = own && a.status === 'DRAFT';
    // Kendi duyurusunda izni olması yeter: sonradan şube değiştiren kişi yazdığını yine düzeltir ve siler.
    const may = (p: NoticePermission) => (own && access.has(p)) || this.covers(access, p, a, branches);
    const send = this.covers(access, 'ANNOUNCEMENT_SEND', a, branches);
    return {
      send,
      // Zamanlanmış duyuru kendiliğinden gider: değiştirmek göndermek demektir.
      edit: ownDraft || (may('ANNOUNCEMENT_EDIT') && (a.status !== 'SCHEDULED' || send)),
      remove: ownDraft || may('ANNOUNCEMENT_DELETE'),
    };
  }

  private require(allowed: boolean, message: string) {
    if (!allowed) throw new ForbiddenException(message);
  }

  private async load(tx: Tx, access: Access, id: string, branches: WorkBranch[]) {
    const a = await tx.announcement.findUnique({ where: { id } });
    if (!a || !this.canSee(access, a, branches)) throw new NotFoundException('Duyuru bulunamadı.');
    return a;
  }

  /**
   * Hedef şubeleri ve kişileri doğrular. Hesap kapsamında olmayan yönetici
   * şube seçmezse kapsadığı bütün şubeler hedef olur.
   */
  private async validateAudience(
    tx: Tx,
    access: Access,
    input: { audience: AnnouncementAudience; branchIds?: string[]; memberIds?: string[] },
    branches: WorkBranch[],
    people: Person[],
    permission: NoticePermission = 'ANNOUNCEMENT_MANAGE',
  ) {
    const covered = this.coveredBranches(access, branches, permission);
    let branchIds = uniq(input.branchIds);
    for (const id of branchIds) {
      if (!branches.some((b) => b.id === id)) throw new BadRequestException('Seçilen şubelerden biri bulunamadı.');
      if (!covered.some((b) => b.id === id)) throw new ForbiddenException('Seçilen şubelerden birine duyuru gönderme yetkiniz yok.');
    }
    if (!branchIds.length && !this.isAccountScope(access, permission)) {
      if (!covered.length) throw new ForbiddenException('Duyuru gönderebileceğiniz bir şube yok.');
      branchIds = covered.map((b) => b.id);
    }
    let memberIds: string[] = [];
    if (input.audience === 'MEMBERS') {
      memberIds = uniq(input.memberIds);
      if (!memberIds.length) throw new BadRequestException('En az bir kişi seçin.');
      if (memberIds.length > MAX_ANNOUNCEMENT_MEMBERS) throw new BadRequestException(tmsg('En çok {sayi} kişi seçilebilir.', { sayi: MAX_ANNOUNCEMENT_MEMBERS }));
      for (const id of memberIds) {
        const p = people.find((x) => x.id === id);
        if (!p) throw new BadRequestException('Seçilen kişilerden biri hesapta etkin değil.');
        if (!coversPerson(access, permission, p)) throw new ForbiddenException(tmsg('{ad} kişisine duyuru gönderme yetkiniz yok.', { ad: p.name }));
      }
    }
    void tx;
    return { branchIds, memberIds };
  }

  /** Gönderim anında hedef kitle (kişi listesi). Gönderen kendisi alıcı olmaz. */
  private async resolveAudience(
    tx: Tx,
    a: { audience: AnnouncementAudience; branchIds: string[]; memberIds: string[]; createdByMembershipId: string | null },
    branches: WorkBranch[],
    people: Person[],
    now: Date,
  ): Promise<Person[]> {
    const inScope = (p: Person) => !a.branchIds.length || p.branches.some((b) => a.branchIds.includes(b.id));
    let list: Person[];
    if (a.audience === 'MEMBERS') {
      list = people.filter((p) => a.memberIds.includes(p.id));
    } else if (a.audience === 'ALL') {
      list = people.filter((p) => !p.isOwner && inScope(p));
    } else if (a.audience === 'CLOCKED_IN') {
      // Gönderim anında girişi açık olanlar: seçilen şubelerde, çıkışı yapılmamış ve unutulmuş sayılmayan kayıt.
      const ids = (a.branchIds.length ? branches.filter((b) => a.branchIds.includes(b.id)) : branches).map((b) => b.id);
      const open = ids.length
        ? await tx.attendanceRecord.findMany({
            where: { branchId: { in: ids }, clockOutAt: null, clockOutMissing: false, clockInAt: { lte: now, gt: new Date(now.getTime() - OPEN_CLOCK_MAX_MS) } },
            select: { membershipId: true },
          })
        : [];
      const on = new Set(open.map((r) => r.membershipId));
      list = people.filter((p) => on.has(p.id));
    } else {
      const target = a.branchIds.length ? branches.filter((b) => a.branchIds.includes(b.id)) : branches;
      const ids = target.map((b) => b.id);
      const shifts = ids.length
        ? await tx.shift.findMany({
            where: { branchId: { in: ids }, startsAt: { gte: new Date(now.getTime() - 2 * DAY), lt: new Date(now.getTime() + 2 * DAY) } },
            select: { membershipId: true, branchId: true, startsAt: true },
          })
        : [];
      const tzOf = new Map(target.map((b) => [b.id, b.timezone]));
      const on = new Set(
        shifts.filter((s) => localClock(s.startsAt, tzOf.get(s.branchId)!).day === localClock(now, tzOf.get(s.branchId)!).day).map((s) => s.membershipId),
      );
      list = people.filter((p) => on.has(p.id));
    }
    return list.filter((p) => p.id !== a.createdByMembershipId);
  }

  private stats(recipients: { readAt: Date | null }[], total: number) {
    const read = recipients.filter((r) => r.readAt).length;
    return { recipientCount: total, readCount: read, unreadCount: Math.max(0, total - read), readPercent: total ? Math.floor((read * 100) / total) : 0 };
  }

  private listView(a: Announcement, read: number, branches: WorkBranch[]) {
    const byId = new Map(branches.map((b) => [b.id, b.name]));
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      audience: a.audience,
      audienceLabel: labelText(AUDIENCE_LABEL[a.audience]),
      branchIds: a.branchIds,
      branchNames: a.branchIds.map((id) => byId.get(id) ?? 'Kaldırılmış şube'),
      memberCount: a.memberIds.length,
      status: a.status,
      archived: a.archivedAt !== null,
      sendAt: a.sendAt,
      sentAt: a.sentAt,
      hasImage: !!a.imageKey,
      createdByName: a.createdByName,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
      lastReminderAt: a.lastReminderAt,
      recipientCount: a.recipientCount,
      readCount: read,
      unreadCount: Math.max(0, a.recipientCount - read),
      readPercent: a.recipientCount ? Math.floor((read * 100) / a.recipientCount) : 0,
    };
  }

  // ---------------------------------------------------------------------------
  // Seçenekler ve önizleme
  // ---------------------------------------------------------------------------

  async options(access: Access, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const people = await this.people(tx, branches);
      const covered = this.coveredBranches(access, branches);
      const tz = covered[0]?.timezone ?? DEFAULT_TZ;
      const templates = await tx.announcementTemplate.count({ where: { archivedAt: null } });
      return {
        accountScope: this.isAccountScope(access),
        canSend: access.has('ANNOUNCEMENT_SEND'),
        branches: covered.map((b) => ({ id: b.id, name: b.name, businessName: b.businessName, timeZone: b.timezone })),
        people: people
          .filter((p) => p.id !== access.membershipId && coversPerson(access, 'ANNOUNCEMENT_MANAGE', p))
          .map((p) => ({ id: p.id, name: p.name, roleName: p.roleName, isOwner: p.isOwner, branchIds: p.all ? [] : p.branches.map((b) => b.id), allBranches: p.all })),
        templates,
        today: localClock(now, tz).day,
        limits: { title: 120, body: 2000, imageBytes: MAX_ANNOUNCEMENT_IMAGE_BYTES, members: MAX_ANNOUNCEMENT_MEMBERS, scheduleDays: MAX_SCHEDULE_DAYS },
      };
    });
  }

  /** Seçilen hedef kitle şu an kaç kişiye denk geliyor (ilk birkaç adla). */
  async preview(access: Access, dto: { audience: AnnouncementAudience; branchIds?: string[]; memberIds?: string[] }, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const people = await this.people(tx, branches);
      const v = await this.validateAudience(tx, access, dto, branches, people);
      const list = await this.resolveAudience(tx, { audience: dto.audience, ...v, createdByMembershipId: access.membershipId }, branches, people, now);
      return { count: list.length, names: list.slice(0, 8).map((p) => p.name) };
    });
  }

  // ---------------------------------------------------------------------------
  // Liste, ayrıntı, oluşturma, düzenleme
  // ---------------------------------------------------------------------------

  async list(access: Access, q: AnnouncementListQueryDto) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const from = q.from ? parseDay(q.from) : null;
      const to = q.to ? parseDay(q.to) : null;
      const rows = await tx.announcement.findMany({
        where: {
          AND: [
            q.q ? { OR: [trContains('title', q.q), trContains('body', q.q)] } : {},
            q.branchId ? { branchIds: { has: q.branchId } } : {},
            from ? { createdAt: { gte: new Date(from.getTime() - DAY) } } : {},
            to ? { createdAt: { lt: new Date(to.getTime() + 2 * DAY) } } : {},
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 1000,
      });
      const visible = rows.filter((a) => this.canSee(access, a, branches));
      const reads = visible.length
        ? await tx.announcementRecipient.groupBy({ by: ['announcementId'], where: { announcementId: { in: visible.map((a) => a.id) }, readAt: { not: null } }, _count: { _all: true } })
        : [];
      const readOf = new Map(reads.map((r) => [r.announcementId, r._count._all]));
      const bucket = (a: Announcement) => (a.archivedAt ? 'ARCHIVED' : a.status);
      const status = q.status ?? 'SENT';
      const items = visible
        .filter((a) => bucket(a) === status)
        .sort((x, y) => {
          const t = (a: Announcement) => (a.status === 'SENT' ? a.sentAt : a.status === 'SCHEDULED' ? a.sendAt : a.updatedAt) ?? a.createdAt;
          return status === 'SCHEDULED' ? t(x).getTime() - t(y).getTime() : t(y).getTime() - t(x).getTime();
        })
        .map((a) => this.listView(a, readOf.get(a.id) ?? 0, branches));
      const sent = visible.filter((a) => bucket(a) === 'SENT');
      const totalRecipients = sent.reduce((s, a) => s + a.recipientCount, 0);
      const totalRead = sent.reduce((s, a) => s + (readOf.get(a.id) ?? 0), 0);
      return {
        counts: {
          SENT: sent.length,
          SCHEDULED: visible.filter((a) => bucket(a) === 'SCHEDULED').length,
          DRAFT: visible.filter((a) => bucket(a) === 'DRAFT').length,
          ARCHIVED: visible.filter((a) => bucket(a) === 'ARCHIVED').length,
        },
        summary: {
          sent: sent.length,
          sentLast30: sent.filter((a) => a.sentAt && a.sentAt.getTime() >= this.now().getTime() - 30 * DAY).length,
          recipients: totalRecipients,
          readPercent: totalRecipients ? Math.floor((totalRead * 100) / totalRecipients) : 0,
          unread: Math.max(0, totalRecipients - totalRead),
        },
        items,
      };
    });
  }

  async detail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      return this.detailView(tx, access, a, branches);
    });
  }

  private async detailView(tx: Tx, access: Access, a: Announcement, branches: WorkBranch[]) {
    const recipients = await tx.announcementRecipient.findMany({ where: { announcementId: a.id }, orderBy: { name: 'asc' } });
    const people = await this.people(tx, branches);
    const personOf = new Map(people.map((p) => [p.id, p]));
    const selected = a.audience === 'MEMBERS' ? a.memberIds.map((id) => ({ id, name: personOf.get(id)?.name ?? 'Ayrılmış kişi' })) : [];
    const read = recipients.filter((r) => r.readAt).length;
    const template = a.templateId ? await tx.announcementTemplate.findUnique({ where: { id: a.templateId }, select: { id: true, name: true } }) : null;
    const wait = a.lastReminderAt ? Math.max(0, Math.ceil((a.lastReminderAt.getTime() + ANNOUNCEMENT_REMIND_COOLDOWN_MS - this.now().getTime()) / 60_000)) : 0;
    const can = this.rights(access, a, branches);
    return {
      ...this.listView(a, read, branches),
      memberIds: a.memberIds,
      members: selected,
      template,
      image: a.imageKey ? { mime: a.imageMime, size: a.imageSize } : null,
      remindWaitMinutes: a.status === 'SENT' ? wait : null,
      canEdit: can.edit && a.status !== 'SENT' && !a.archivedAt,
      /** Gönderilmiş duyuruda yalnız başlık ve metin değişir; kitle ve görsel değişmez. */
      canEditText: can.edit && !a.archivedAt,
      canDelete: can.remove && a.status !== 'SCHEDULED',
      canArchive: can.remove && a.status !== 'SCHEDULED',
      /** Gönderme, zamanlamayı kaldırma ve hatırlatma. */
      canSend: can.send,
      recipients: recipients.map((r) => {
        const p = personOf.get(r.membershipId);
        return {
          membershipId: r.membershipId,
          name: r.name,
          active: !!p,
          roleName: p?.roleName ?? null,
          branchNames: p ? (p.all ? ['Bütün şubeler'] : p.branches.map((b) => b.name)) : [],
          read: r.readAt !== null,
          readAt: r.readAt,
        };
      }),
      viewerIsSender: a.createdByMembershipId === access.membershipId,
    };
  }

  async create(access: Access, dto: CreateAnnouncementDto) {
    const title = cleanLine(dto.title);
    const body = clean(dto.body);
    if (!title || !body) throw new BadRequestException('Başlık ve metin boş olamaz.');
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const people = await this.people(tx, branches);
      const v = await this.validateAudience(tx, access, dto, branches, people);
      let imageKey: string | null = null;
      let imageMime: string | null = null;
      let imageSize: number | null = null;
      let templateId: string | null = null;
      if (dto.templateId) {
        const t = await tx.announcementTemplate.findUnique({ where: { id: dto.templateId } });
        if (!t || t.archivedAt) throw new BadRequestException('Şablon bulunamadı.');
        templateId = t.id;
        await tx.announcementTemplate.update({ where: { id: t.id }, data: { useCount: { increment: 1 }, lastUsedAt: new Date() } });
        if (t.imageKey && dto.templateImage !== false) {
          imageKey = await this.storage.copy(access.accountId, t.imageKey);
          imageMime = t.imageMime;
          imageSize = t.imageSize;
        }
      }
      const me = people.find((p) => p.id === access.membershipId);
      const a = await tx.announcement.create({
        data: {
          accountId: access.accountId,
          title,
          body,
          audience: dto.audience,
          branchIds: v.branchIds,
          memberIds: v.memberIds,
          templateId,
          imageKey,
          imageMime,
          imageSize,
          createdById: access.userId,
          createdByMembershipId: access.membershipId,
          createdByName: me?.name ?? 'Yönetici',
        },
      });
      await audit(tx, access, { action: 'announcement.created', entityType: 'ANNOUNCEMENT', entityId: a.id, meta: { title, audience: a.audience } });
      return this.detailView(tx, access, a, branches);
    });
  }

  async update(access: Access, id: string, dto: UpdateAnnouncementDto) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).edit, 'Bu duyuruyu düzenleme yetkiniz yok.');
      if (a.status === 'SENT') return this.updateSent(tx, access, a, dto, branches);
      const people = await this.people(tx, branches);
      const audience = dto.audience ?? a.audience;
      const v = await this.validateAudience(
        tx,
        access,
        { audience, branchIds: dto.branchIds ?? a.branchIds, memberIds: dto.memberIds ?? a.memberIds },
        branches,
        people,
      );
      const title = dto.title !== undefined ? cleanLine(dto.title) : a.title;
      const body = dto.body !== undefined ? clean(dto.body) : a.body;
      if (!title || !body) throw new BadRequestException('Başlık ve metin boş olamaz.');
      const next = await tx.announcement.update({ where: { id }, data: { title, body, audience, branchIds: v.branchIds, memberIds: v.memberIds } });
      await audit(tx, access, { action: 'announcement.updated', entityType: 'ANNOUNCEMENT', entityId: id, meta: { title } });
      return this.detailView(tx, access, next, branches);
    });
  }

  /** Gönderilmiş duyurunun yazısını düzeltir. Kimin okuduğu ve kime gittiği değişmez; eski yazı kayıtta kalır. */
  private async updateSent(tx: Tx, access: Access, a: Announcement, dto: UpdateAnnouncementDto, branches: WorkBranch[]) {
    if (dto.audience !== undefined || dto.branchIds !== undefined || dto.memberIds !== undefined) throw new ConflictException('Gönderilmiş duyurunun yalnız başlığı ve metni değiştirilebilir.');
    if (a.archivedAt) throw new ConflictException('Arşivdeki duyuru değiştirilemez. Önce arşivden geri alın.');
    const title = dto.title !== undefined ? cleanLine(dto.title) : a.title;
    const body = dto.body !== undefined ? clean(dto.body) : a.body;
    if (!title || !body) throw new BadRequestException('Başlık ve metin boş olamaz.');
    if (title === a.title && body === a.body) return this.detailView(tx, access, a, branches);
    const next = await tx.announcement.update({ where: { id: a.id }, data: { title, body } });
    const bell = { entityType: 'ANNOUNCEMENT', entityId: a.id };
    await tx.notification.updateMany({ where: { ...bell, kind: 'ANNOUNCEMENT' }, data: { title, body: bellText(body) } });
    // Hatırlatmanın başlığı alıcının dilinde yazılmıştır; içindeki duyuru adı değişir.
    if (title !== a.title) await tx.$executeRaw`UPDATE notifications SET title = replace(title, ${a.title}, ${title}) WHERE kind = 'ANNOUNCEMENT_REMINDER' AND entity_type = 'ANNOUNCEMENT' AND entity_id = ${a.id}::uuid`;
    await audit(tx, access, { action: 'announcement.updated', entityType: 'ANNOUNCEMENT', entityId: a.id, meta: { title, sent: true, before: { title: a.title, body: a.body } } });
    return this.detailView(tx, access, next, branches);
  }

  /** Taslağı ya da gönderilmiş duyuruyu siler. Gönderilmişin metni ve sayıları denetim kaydında kalır. */
  async remove(access: Access, id: string) {
    const key = await this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).remove, 'Bu duyuruyu silme yetkiniz yok.');
      if (a.status === 'SCHEDULED') throw new ConflictException('Zamanlanmış duyuruyu silmeden önce zamanlamasını kaldırın.');
      const sent = a.status === 'SENT';
      const read = sent ? await tx.announcementRecipient.count({ where: { announcementId: id, readAt: { not: null } } }) : 0;
      // Silinen satır sayılır: aynı anda zamanlanan ya da gönderilen taslak silinmez.
      const gone = await tx.announcement.deleteMany({ where: { id, status: a.status } });
      if (!gone.count) throw new ConflictException('Duyuru bu sırada değişti. Sayfayı yenileyip yeniden deneyin.');
      await tx.notification.deleteMany({ where: { entityType: 'ANNOUNCEMENT', entityId: id } });
      await audit(tx, access, { action: 'announcement.deleted', entityType: 'ANNOUNCEMENT', entityId: id, meta: { title: a.title, ...(sent ? { sent, body: a.body, recipients: a.recipientCount, read } : {}) } });
      return a.imageKey;
    });
    await this.storage.remove([key]);
    return { deleted: true };
  }

  // ---------------------------------------------------------------------------
  // Görsel
  // ---------------------------------------------------------------------------

  private checkImage(file: UploadedImage | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Görsel seçin.');
    if (file.size > MAX_ANNOUNCEMENT_IMAGE_BYTES) throw new HttpException({ statusCode: 413, code: 'FILE_TOO_LARGE', message: 'Görsel en fazla 5 MB olabilir.' }, 413);
    const kind = detectImage(file.buffer);
    if (!kind) throw new BadRequestException('Görsel JPG, PNG ya da WebP olmalı.');
    return kind;
  }

  async setImage(access: Access, id: string, file: UploadedImage | undefined) {
    const kind = this.checkImage(file);
    const key = AnnouncementImageStorage.newKey(access.accountId, kind.ext);
    await this.storage.save(key, file!.buffer);
    let old: string | null = null;
    try {
      const out = await this.db.run(access, async (tx) => {
        const branches = await activeBranches(tx);
        const a = await this.load(tx, access, id, branches);
        this.require(this.rights(access, a, branches).edit, 'Bu duyuruyu düzenleme yetkiniz yok.');
        if (a.status === 'SENT') throw new ConflictException('Gönderilmiş duyurunun görseli değiştirilemez.');
        old = a.imageKey;
        const next = await tx.announcement.update({ where: { id }, data: { imageKey: key, imageMime: kind.mime, imageSize: file!.size } });
        return this.detailView(tx, access, next, branches);
      });
      await this.storage.remove([old]);
      return out;
    } catch (e) {
      await this.storage.remove([key]);
      throw e;
    }
  }

  async removeImage(access: Access, id: string) {
    let old: string | null = null;
    const out = await this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).edit, 'Bu duyuruyu düzenleme yetkiniz yok.');
      if (a.status === 'SENT') throw new ConflictException('Gönderilmiş duyurunun görseli değiştirilemez.');
      old = a.imageKey;
      const next = await tx.announcement.update({ where: { id }, data: { imageKey: null, imageMime: null, imageSize: null } });
      return this.detailView(tx, access, next, branches);
    });
    await this.storage.remove([old]);
    return out;
  }

  async image(access: Access, id: string) {
    const a = await this.db.run(access, async (tx) => this.load(tx, access, id, await activeBranches(tx)));
    if (!a.imageKey) throw new NotFoundException('Bu duyuruda görsel yok.');
    return { data: await this.storage.read(a.imageKey), mime: a.imageMime!, name: `duyuru.${a.imageKey.slice(a.imageKey.lastIndexOf('.') + 1)}` };
  }

  // ---------------------------------------------------------------------------
  // Gönderim
  // ---------------------------------------------------------------------------

  async send(access: Access, id: string, sendAt: string | undefined, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).send, 'Bu duyuruyu gönderme yetkiniz yok.');
      if (a.archivedAt) throw new ConflictException('Arşivdeki duyuru gönderilemez.');
      if (a.status === 'SENT') throw new ConflictException('Bu duyuru zaten gönderildi.');
      const people = await this.people(tx, branches);
      // Gönderen yetkisini kaybetmiş olabilir: hedefi yeniden doğrula.
      const v = await this.validateAudience(tx, access, a, branches, people, 'ANNOUNCEMENT_SEND');
      const at = sendAt ? new Date(sendAt) : null;
      if (at && at.getTime() > now.getTime() + 60_000) {
        if (at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * DAY) throw new BadRequestException(tmsg('Duyuru en çok {gun} gün ileriye zamanlanabilir.', { gun: MAX_SCHEDULE_DAYS }));
        const next = await tx.announcement.update({ where: { id }, data: { status: 'SCHEDULED', sendAt: at, ...v } });
        await audit(tx, access, { action: 'announcement.scheduled', entityType: 'ANNOUNCEMENT', entityId: id, meta: { sendAt: at.toISOString() } });
        return this.detailView(tx, access, next, branches);
      }
      const list = await this.resolveAudience(tx, { ...a, ...v }, branches, people, now);
      if (!list.length) throw new BadRequestException('Bu hedef kitlede şu an kimse yok. Hedefi değiştirin ya da ileri bir zamana zamanlayın.');
      const next = await this.deliver(tx, access.accountId, { ...a, ...v }, list, branches, now);
      await audit(tx, access, { action: 'announcement.sent', entityType: 'ANNOUNCEMENT', entityId: id, meta: { recipients: list.length, audience: a.audience } });
      return this.detailView(tx, access, next, branches);
    });
  }

  /** Alıcıları yazar, duyuruyu gönderildi yapar ve bildirimi gönderir. */
  private async deliver(tx: Tx, accountId: string, a: Announcement, list: Person[], branches: WorkBranch[], now: Date) {
    if (list.length) {
      await tx.announcementRecipient.createMany({
        data: list.map((p) => ({ accountId, announcementId: a.id, membershipId: p.id, name: p.name, createdAt: now })),
        skipDuplicates: true,
      });
    }
    const next = await tx.announcement.update({ where: { id: a.id }, data: { status: 'SENT', sentAt: now, recipientCount: list.length, branchIds: a.branchIds, memberIds: a.memberIds } });
    if (list.length) {
      const single = a.branchIds.length === 1 && branches.some((b) => b.id === a.branchIds[0]) ? a.branchIds[0] : null;
      await this.notifications.notify(tx, accountId, {
        kind: 'ANNOUNCEMENT',
        title: a.title,
        body: bellText(a.body),
        link: `/m/duyurular/${a.id}`,
        entityType: 'ANNOUNCEMENT',
        entityId: a.id,
        branchId: single,
        recipients: list.map((p) => p.id),
        exclude: a.createdByMembershipId,
      });
    }
    return next;
  }

  async cancelSchedule(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).send, 'Bu duyuruyu gönderme yetkiniz yok.');
      if (a.status !== 'SCHEDULED') throw new ConflictException('Yalnızca zamanlanmış duyurunun zamanlaması kaldırılabilir.');
      const next = await tx.announcement.update({ where: { id }, data: { status: 'DRAFT', sendAt: null } });
      await audit(tx, access, { action: 'announcement.cancelled', entityType: 'ANNOUNCEMENT', entityId: id, meta: { sendAt: a.sendAt?.toISOString() ?? null } });
      return this.detailView(tx, access, next, branches);
    });
  }

  /** Bütün hesaplarda zamanı gelen duyuruları gönderir. */
  async sendDue(now = this.now()): Promise<number> {
    const accounts = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT scheduled_notice_account_ids AS id FROM scheduled_notice_account_ids(${now.toISOString()}::timestamp)`),
    );
    let sent = 0;
    for (const { id } of accounts) {
      try {
        sent += await this.sendDueForAccount(id, now);
      } catch (e) {
        this.logger.error(`Zamanlanmış duyurular gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return sent;
  }

  /** Zamanı gelen duyuruları gönderir (zamanlayıcı). İki sunucu aynı anda çalışsa da her duyuru bir kez gider. */
  async sendDueForAccount(accountId: string, now = this.now()): Promise<number> {
    return this.db.run({ accountId }, async (tx) => {
      const due = await tx.announcement.findMany({ where: { status: 'SCHEDULED', sendAt: { lte: now }, archivedAt: null }, orderBy: { sendAt: 'asc' }, take: 50 });
      if (!due.length) return 0;
      const branches = await activeBranches(tx);
      const people = await this.people(tx, branches);
      let sent = 0;
      for (const a of due) {
        // Önce sahiplen: başka bir çalıştırma aldıysa atla.
        const claimed = await tx.announcement.updateMany({ where: { id: a.id, status: 'SCHEDULED' }, data: { status: 'SENT', sentAt: now } });
        if (claimed.count === 0) continue;
        const branchIds = a.branchIds.filter((id) => branches.some((b) => b.id === id));
        const list = await this.resolveAudience(tx, { ...a, branchIds: a.branchIds.length && !branchIds.length ? ['00000000-0000-0000-0000-000000000000'] : branchIds }, branches, people, now);
        await this.deliver(tx, accountId, a, list, branches, now);
        await audit(tx, { accountId, userId: null }, { action: 'announcement.sent', entityType: 'ANNOUNCEMENT', entityId: a.id, meta: { recipients: list.length, scheduled: true } });
        sent += 1;
      }
      return sent;
    });
  }

  async remind(access: Access, id: string, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).send, 'Bu duyuruyu gönderme yetkiniz yok.');
      if (a.status !== 'SENT' || a.archivedAt) throw new ConflictException('Yalnızca gönderilmiş duyuru için hatırlatma gönderilir.');
      if (a.lastReminderAt && now.getTime() - a.lastReminderAt.getTime() < ANNOUNCEMENT_REMIND_COOLDOWN_MS) {
        const wait = Math.ceil((a.lastReminderAt.getTime() + ANNOUNCEMENT_REMIND_COOLDOWN_MS - now.getTime()) / 60_000);
        throw new HttpException({ statusCode: 429, code: 'REMINDER_TOO_SOON', message: tmsg('Bu duyuru için az önce hatırlatma gönderildi. {dakika} dakika sonra yeniden gönderebilirsiniz.', { dakika: wait }) }, HttpStatus.TOO_MANY_REQUESTS);
      }
      const unread = await tx.announcementRecipient.findMany({ where: { announcementId: id, readAt: null }, select: { membershipId: true } });
      const active = new Set((await tx.membership.findMany({ where: { id: { in: unread.map((r) => r.membershipId) }, status: 'ACTIVE' }, select: { id: true } })).map((m) => m.id));
      const ids = unread.map((r) => r.membershipId).filter((m) => active.has(m));
      if (!ids.length) throw new BadRequestException('Duyuruyu okumayan kimse kalmadı.');
      const sent = await notifyLocalized(this.notifications, tx, access.accountId, {
        kind: 'ANNOUNCEMENT_REMINDER',
        title: (l) => t(l, 'Okunmamış duyuru: {baslik}', { baslik: a.title }),
        body: (l) => t(l, 'Yöneticiniz bu duyuruyu okumanızı istiyor.'),
        link: `/m/duyurular/${a.id}`,
        entityType: 'ANNOUNCEMENT',
        entityId: a.id,
        recipients: ids,
        exclude: access.membershipId,
      });
      await tx.announcement.update({ where: { id }, data: { lastReminderAt: now } });
      await audit(tx, access, { action: 'announcement.reminded', entityType: 'ANNOUNCEMENT', entityId: id, meta: { recipients: ids.length } });
      return { reminded: ids.length, notified: sent, lastReminderAt: now };
    });
  }

  async archive(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      this.require(this.rights(access, a, branches).remove, 'Bu duyuruyu silme yetkiniz yok.');
      if (archived && a.status === 'SCHEDULED') throw new ConflictException('Zamanlanmış duyuruyu arşivlemeden önce zamanlamasını kaldırın.');
      const next = await tx.announcement.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: archived ? 'announcement.archived' : 'announcement.restored', entityType: 'ANNOUNCEMENT', entityId: id, meta: { title: a.title } });
      return this.detailView(tx, access, next, branches);
    });
  }

  /** Duyurunun kopyası (yeni taslak). Görsel de kopyalanır. */
  async duplicate(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      const people = await this.people(tx, branches);
      const covered = new Set(this.coveredBranches(access, branches).map((b) => b.id));
      const branchIds = a.branchIds.filter((x) => covered.has(x));
      const memberIds = a.memberIds.filter((m) => {
        const p = people.find((x) => x.id === m);
        return p && coversPerson(access, 'ANNOUNCEMENT_MANAGE', p);
      });
      const v = await this.validateAudience(tx, access, { audience: a.audience === 'MEMBERS' && !memberIds.length ? 'ALL' : a.audience, branchIds, memberIds }, branches, people);
      const imageKey = a.imageKey ? await this.storage.copy(access.accountId, a.imageKey) : null;
      const me = people.find((p) => p.id === access.membershipId);
      const copy = await tx.announcement.create({
        data: {
          accountId: access.accountId,
          title: a.title,
          body: a.body,
          audience: a.audience === 'MEMBERS' && !memberIds.length ? 'ALL' : a.audience,
          branchIds: v.branchIds,
          memberIds: v.memberIds,
          imageKey,
          imageMime: imageKey ? a.imageMime : null,
          imageSize: imageKey ? a.imageSize : null,
          createdById: access.userId,
          createdByMembershipId: access.membershipId,
          createdByName: me?.name ?? 'Yönetici',
        },
      });
      await audit(tx, access, { action: 'announcement.created', entityType: 'ANNOUNCEMENT', entityId: copy.id, meta: { title: copy.title, copiedFrom: a.id } });
      return this.detailView(tx, access, copy, branches);
    });
  }

  /** Okundu bilgisi CSV'si; başlıklar ve sabit değerler istek dilinde (`lang`). */
  async receiptsCsv(access: Access, id: string, lang: Lang = 'tr') {
    return this.db.run(access, async (tx) => {
      const branches = await activeBranches(tx);
      const a = await this.load(tx, access, id, branches);
      const view = await this.detailView(tx, access, a, branches);
      const tz = branches[0]?.timezone ?? DEFAULT_TZ;
      const fmt = (d: Date | null) =>
        d ? new Intl.DateTimeFormat('tr-TR', { timeZone: tz, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d) : '';
      const lines = [
        [t(lang, 'Ad soyad'), t(lang, 'Rol'), t(lang, 'Şube'), t(lang, 'Durum'), t(lang, 'Okunma zamanı')].join(';'),
        ...view.recipients.map((r) => [r.name, r.roleName ?? '', r.branchNames.join(', '), r.read ? t(lang, 'Okudu') : t(lang, 'Okumadı'), fmt(r.readAt)].map(csvCell).join(';')),
      ];
      await audit(tx, access, { action: 'announcement.receipts_exported', entityType: 'ANNOUNCEMENT', entityId: id, meta: { rows: view.recipients.length } });
      return { filename: `duyuru-okundu-${(a.sentAt ?? a.createdAt).toISOString().slice(0, 10)}.csv`, content: `﻿${lines.join('\r\n')}\r\n` };
    });
  }

  // ---------------------------------------------------------------------------
  // Şablonlar
  // ---------------------------------------------------------------------------

  private templateView(t: { id: string; name: string; title: string; body: string; audience: AnnouncementAudience; imageKey: string | null; useCount: number; lastUsedAt: Date | null; archivedAt: Date | null; createdAt: Date; updatedAt: Date }) {
    return {
      id: t.id,
      name: t.name,
      title: t.title,
      body: t.body,
      audience: t.audience,
      audienceLabel: labelText(AUDIENCE_LABEL[t.audience]),
      hasImage: !!t.imageKey,
      useCount: t.useCount,
      lastUsedAt: t.lastUsedAt,
      archived: t.archivedAt !== null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    };
  }

  async templates(access: Access, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const rows = await tx.announcementTemplate.findMany({ where: { archivedAt: archived ? { not: null } : null }, orderBy: [{ useCount: 'desc' }, { name: 'asc' }] });
      return rows.map((t) => this.templateView(t));
    });
  }

  async createTemplate(access: Access, dto: AnnouncementTemplateDto) {
    return this.db.run(access, async (tx) => {
      const name = cleanLine(dto.name);
      const t = await tx.announcementTemplate.create({
        data: { accountId: access.accountId, name, title: cleanLine(dto.title), body: clean(dto.body), audience: dto.audience ?? 'ALL', createdById: access.userId },
      });
      await audit(tx, access, { action: 'announcement_template.created', entityType: 'ANNOUNCEMENT_TEMPLATE', entityId: t.id, meta: { name } });
      return this.templateView(t);
    });
  }

  async saveAsTemplate(access: Access, id: string, name: string) {
    return this.db.run(access, async (tx) => {
      const a = await this.load(tx, access, id, await activeBranches(tx));
      const imageKey = a.imageKey ? await this.storage.copy(access.accountId, a.imageKey) : null;
      const t = await tx.announcementTemplate.create({
        data: {
          accountId: access.accountId,
          name: cleanLine(name),
          title: a.title,
          body: a.body,
          audience: a.audience,
          imageKey,
          imageMime: imageKey ? a.imageMime : null,
          imageSize: imageKey ? a.imageSize : null,
          createdById: access.userId,
        },
      });
      await audit(tx, access, { action: 'announcement_template.created', entityType: 'ANNOUNCEMENT_TEMPLATE', entityId: t.id, meta: { name: t.name, fromAnnouncement: a.id } });
      return this.templateView(t);
    });
  }

  async updateTemplate(access: Access, id: string, dto: AnnouncementTemplateDto) {
    return this.db.run(access, async (tx) => {
      const t = await tx.announcementTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Şablon bulunamadı.');
      const next = await tx.announcementTemplate.update({
        where: { id },
        data: { name: cleanLine(dto.name), title: cleanLine(dto.title), body: clean(dto.body), audience: dto.audience ?? t.audience },
      });
      await audit(tx, access, { action: 'announcement_template.updated', entityType: 'ANNOUNCEMENT_TEMPLATE', entityId: id, meta: { name: next.name } });
      return this.templateView(next);
    });
  }

  async archiveTemplate(access: Access, id: string, archived: boolean) {
    return this.db.run(access, async (tx) => {
      const t = await tx.announcementTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Şablon bulunamadı.');
      const next = await tx.announcementTemplate.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
      await audit(tx, access, { action: archived ? 'announcement_template.archived' : 'announcement_template.restored', entityType: 'ANNOUNCEMENT_TEMPLATE', entityId: id, meta: { name: t.name } });
      return this.templateView(next);
    });
  }

  async setTemplateImage(access: Access, id: string, file: UploadedImage | undefined) {
    const kind = this.checkImage(file);
    const key = AnnouncementImageStorage.newKey(access.accountId, kind.ext);
    await this.storage.save(key, file!.buffer);
    let old: string | null = null;
    try {
      const out = await this.db.run(access, async (tx) => {
        const t = await tx.announcementTemplate.findUnique({ where: { id } });
        if (!t) throw new NotFoundException('Şablon bulunamadı.');
        old = t.imageKey;
        return this.templateView(await tx.announcementTemplate.update({ where: { id }, data: { imageKey: key, imageMime: kind.mime, imageSize: file!.size } }));
      });
      await this.storage.remove([old]);
      return out;
    } catch (e) {
      await this.storage.remove([key]);
      throw e;
    }
  }

  async removeTemplateImage(access: Access, id: string) {
    let old: string | null = null;
    const out = await this.db.run(access, async (tx) => {
      const t = await tx.announcementTemplate.findUnique({ where: { id } });
      if (!t) throw new NotFoundException('Şablon bulunamadı.');
      old = t.imageKey;
      return this.templateView(await tx.announcementTemplate.update({ where: { id }, data: { imageKey: null, imageMime: null, imageSize: null } }));
    });
    await this.storage.remove([old]);
    return out;
  }

  async templateImage(access: Access, id: string) {
    const t = await this.db.run(access, (tx) => tx.announcementTemplate.findUnique({ where: { id } }));
    if (!t || !t.imageKey) throw new NotFoundException('Şablonda görsel yok.');
    return { data: await this.storage.read(t.imageKey), mime: t.imageMime!, name: `sablon.${t.imageKey.slice(t.imageKey.lastIndexOf('.') + 1)}` };
  }

  // ---------------------------------------------------------------------------
  // Personel: kendi duyuruları
  // ---------------------------------------------------------------------------

  private async mine(tx: Tx, access: Access, id?: string) {
    const rows = await tx.announcementRecipient.findMany({
      where: { membershipId: access.membershipId, ...(id ? { announcementId: id } : {}), announcement: { status: 'SENT', archivedAt: null } },
      include: { announcement: true },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => ({
      id: r.announcementId,
      title: r.announcement.title,
      body: r.announcement.body,
      hasImage: !!r.announcement.imageKey,
      sentAt: r.announcement.sentAt,
      createdByName: r.announcement.createdByName,
      read: r.readAt !== null,
      readAt: r.readAt,
    }));
  }

  async my(access: Access) {
    return this.db.run(access, async (tx) => {
      const items = await this.mine(tx, access);
      return { unread: items.filter((i) => !i.read).length, items };
    });
  }

  async myDetail(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const [item] = await this.mine(tx, access, id);
      if (!item) throw new NotFoundException('Duyuru bulunamadı.');
      return item;
    });
  }

  async myRead(access: Access, id: string, now = this.now()) {
    return this.db.run(access, async (tx) => {
      const [item] = await this.mine(tx, access, id);
      if (!item) throw new NotFoundException('Duyuru bulunamadı.');
      if (!item.read) {
        await tx.announcementRecipient.updateMany({ where: { announcementId: id, membershipId: access.membershipId, readAt: null }, data: { readAt: now } });
        // Aynı duyurunun zildeki bildirimi de okunmuş sayılır.
        await tx.notification.updateMany({ where: { membershipId: access.membershipId, entityType: 'ANNOUNCEMENT', entityId: id, readAt: null }, data: { readAt: now } });
      }
      return { id, read: true, readAt: item.readAt ?? now };
    });
  }

  async myImage(access: Access, id: string) {
    const key = await this.db.run(access, async (tx) => {
      const r = await tx.announcementRecipient.findFirst({
        where: { membershipId: access.membershipId, announcementId: id, announcement: { status: 'SENT', archivedAt: null } },
        include: { announcement: { select: { imageKey: true, imageMime: true } } },
      });
      return r?.announcement ?? null;
    });
    if (!key?.imageKey) throw new NotFoundException('Bu duyuruda görsel yok.');
    return { data: await this.storage.read(key.imageKey), mime: key.imageMime!, name: `duyuru.${key.imageKey.slice(key.imageKey.lastIndexOf('.') + 1)}` };
  }
}
