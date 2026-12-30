import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, ReleaseNote } from '@prisma/client';

import { Access } from '../access/access';
import { memberAccesses } from '../notifications/recipients';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { loadModuleState } from '../modules/module-state';
import { getModule, isModuleKey } from '../modules/modules';
import { PlatformActor } from '../platform/decorators';
import { platformAudit } from '../platform/platform-audit';
import { isRelevant, KIND_LABEL, noteState, notifyAudience, RELATED_PATH_RE, ReleaseKind, ReleaseScope, SCOPE_LABEL, slugify, SLUG_RE } from './release-notes';
import { t, type Lang } from '../i18n/dictionary';
import { notifyLocalized } from '../notices/localized-notify';
import { trContains } from '../db/tr-search';
import { encodeMobileImage } from '../mobile-app/mobile-files';
import { labelText } from '../i18n/label-text';

export interface ReleaseNoteListQuery {
  q?: string;
  kind?: ReleaseKind;
  scope?: ReleaseScope;
  module?: string;
  unread?: boolean;
}

export interface ReleaseNoteInput {
  title: string;
  summary: string;
  body: string;
  kind: ReleaseKind;
  scope?: ReleaseScope;
  slug?: string;
  relatedPath?: string | null;
  moduleKey?: string | null;
  permission?: string | null;
  breaking?: boolean;
  effectiveAt?: string | null;
  notify?: boolean;
  banner?: string | null;
  bannerUntil?: string | null;
  homeUntil?: string | null;
}

const LIST_LIMIT = 200;
/** Panelin üstünde aynı anda en çok bu kadar duyuru bandı durur. */
const BANNER_LIMIT = 3;
/** Ana sayfada aynı anda en çok bu kadar duyuru. */
const HOME_LIMIT = 20;

function mapDbError(e: unknown): never {
  const msg = String((e as { message?: string })?.message ?? '');
  if (msg.includes('row-level security') || msg.includes('platform_admin_required')) throw new ForbiddenException('Bu alan yalnızca platform yöneticileri içindir.');
  throw e;
}

/**
 * Yenilikler (sürüm notları). Hesap tarafı yalnızca yayımlanmış notları
 * okur (satır düzeyi güvenlik de aynısını uygular); okundu işareti kişi ve
 * hesap başınadır. Platform tarafı içerik girer, yayımlar ve arşivler; her
 * işlem platform kaydına geçer.
 */
/** Kapağın herkese açık adresi; her yüklemede değişir. */
const coverUrl = (n: Pick<ReleaseNote, 'coverId'>) => (n.coverId ? `/api/release-notes/covers/${n.coverId}.webp` : null);

@Injectable()
export class ReleaseNotesService {
  private readonly logger = new Logger(ReleaseNotesService.name);
  /** Şimdiki an; testler değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // -------------------------------------------------------------------------
  // Hesap tarafı
  // -------------------------------------------------------------------------

  private view(access: Access, n: ReleaseNote, read: boolean) {
    const enabled = (k: string) => (isModuleKey(k) ? access.moduleEnabled(k) : true);
    return {
      id: n.id,
      slug: n.slug,
      title: n.title,
      summary: n.summary,
      kind: n.kind,
      kindLabel: labelText(KIND_LABEL[n.kind]),
      scope: n.scope,
      scopeLabel: labelText(SCOPE_LABEL[n.scope]),
      moduleKey: n.moduleKey,
      moduleLabel: n.moduleKey ? (getModule(n.moduleKey)?.label ?? n.moduleKey) : null,
      permission: n.permission,
      breaking: n.breaking,
      effectiveAt: n.effectiveAt?.toISOString().slice(0, 10) ?? null,
      publishedAt: n.publishedAt!.toISOString(),
      relevant: isRelevant(n.moduleKey, enabled),
      /** "Dene" bağlantısı: sayfa varsa ve izin yetiyorsa (sahip her şeyi görür). */
      tryPath: n.relatedPath && (!n.permission || access.isOwner || access.has(n.permission)) ? n.relatedPath : null,
      coverUrl: coverUrl(n),
      read,
    };
  }

  private publishedWhere(now: Date): Prisma.ReleaseNoteWhereInput {
    return { publishedAt: { not: null, lte: now }, archivedAt: null };
  }

  async list(access: Access, q: ReleaseNoteListQuery) {
    const now = this.now();
    const search = q.q?.trim();
    return this.db.run(access, async (tx) => {
      const where: Prisma.ReleaseNoteWhereInput = {
        ...this.publishedWhere(now),
        ...(q.kind ? { kind: q.kind } : {}),
        ...(q.scope ? { scope: q.scope } : {}),
        ...(q.module ? { moduleKey: q.module === 'GENEL' ? null : q.module } : {}),
        ...(search
          ? { OR: [trContains('title', search), trContains('summary', search), trContains('body', search)] }
          : {}),
      };
      const [rows, reads, all] = await Promise.all([
        tx.releaseNote.findMany({ where, orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }], take: LIST_LIMIT }),
        tx.releaseNoteRead.findMany({ where: { userId: access.userId }, select: { noteId: true } }),
        tx.releaseNote.findMany({ where: this.publishedWhere(now), select: { id: true, moduleKey: true, kind: true, scope: true } }),
      ]);
      const readIds = new Set(reads.map((r) => r.noteId));
      let items = rows.map((n) => this.view(access, n, readIds.has(n.id)));
      if (q.unread) items = items.filter((i) => !i.read);
      // Açık modüllere ait olanlar öne çıkar; kendi içinde yeniden eskiye.
      items.sort((a, b) => Number(b.relevant) - Number(a.relevant) || b.publishedAt.localeCompare(a.publishedAt));
      const modules = [...new Set(all.map((n) => n.moduleKey).filter((k): k is string => !!k))].map((k) => ({ key: k, label: getModule(k)?.label ?? k }));
      return {
        items,
        totals: {
          all: all.length,
          unread: all.filter((n) => !readIds.has(n.id)).length,
          api: all.filter((n) => n.scope === 'API').length,
        },
        modules,
      };
    });
  }

  /** Menü rozeti (okunmamış ve açık modüllerle ilgili okunmamış not sayısı) ve kapatılmamış duyuru bantları. */
  async unreadCount(access: Access) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const [notes, reads] = await Promise.all([
        tx.releaseNote.findMany({ where: this.publishedWhere(now), orderBy: { publishedAt: 'desc' }, select: { id: true, moduleKey: true, slug: true, title: true, summary: true, banner: true, bannerUntil: true } }),
        tx.releaseNoteRead.findMany({ where: { userId: access.userId }, select: { noteId: true } }),
      ]);
      const readIds = new Set(reads.map((r) => r.noteId));
      const unread = notes.filter((n) => !readIds.has(n.id));
      const enabled = (k: string) => (isModuleKey(k) ? access.moduleEnabled(k) : true);
      const relevant = unread.filter((n) => isRelevant(n.moduleKey, enabled));
      const banners = relevant
        .filter((n) => n.banner && n.bannerUntil && n.bannerUntil > now)
        .slice(0, BANNER_LIMIT)
        .map((n) => ({ id: n.id, slug: n.slug, title: n.title, summary: n.summary, tone: n.banner! }));
      return { unread: unread.length, unreadRelevant: relevant.length, banners };
    });
  }

  /**
   * Ana sayfadaki duyurular: bizim ekibin süresini seçtiği notlar, metniyle.
   * Okundu sayılınca kalkmaz, kişi kapatamaz; kapalı modülün notu gelmez.
   */
  async home(access: Access) {
    const now = this.now();
    const enabled = (k: string) => (isModuleKey(k) ? access.moduleEnabled(k) : true);
    const rows = await this.db.run(access, (tx) =>
      tx.releaseNote.findMany({ where: { ...this.publishedWhere(now), homeUntil: { gt: now } }, orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }] }),
    );
    return {
      items: rows
        .filter((n) => isRelevant(n.moduleKey, enabled))
        .slice(0, HOME_LIMIT)
        .map((n) => ({ ...this.view(access, n, false), body: n.body })),
    };
  }

  async detail(access: Access, slug: string) {
    const now = this.now();
    return this.db.run(access, async (tx) => {
      const n = await tx.releaseNote.findFirst({ where: { slug, ...this.publishedWhere(now) } });
      if (!n) throw new NotFoundException('Yenilik bulunamadı.');
      const read = await tx.releaseNoteRead.findFirst({ where: { userId: access.userId, noteId: n.id }, select: { id: true } });
      const [newer, older] = await Promise.all([
        tx.releaseNote.findFirst({ where: { ...this.publishedWhere(now), publishedAt: { gt: n.publishedAt!, lte: now } }, orderBy: { publishedAt: 'asc' }, select: { slug: true, title: true } }),
        tx.releaseNote.findFirst({ where: { ...this.publishedWhere(now), publishedAt: { lt: n.publishedAt! } }, orderBy: { publishedAt: 'desc' }, select: { slug: true, title: true } }),
      ]);
      return { ...this.view(access, n, !!read), body: n.body, newer, older };
    });
  }

  async markRead(access: Access, id: string) {
    const now = this.now();
    await this.db.run(access, async (tx) => {
      const n = await tx.releaseNote.findFirst({ where: { id, ...this.publishedWhere(now) }, select: { id: true } });
      if (!n) throw new NotFoundException('Yenilik bulunamadı.');
      await tx.releaseNoteRead.upsert({
        where: { accountId_userId_noteId: { accountId: access.accountId, userId: access.userId, noteId: id } },
        create: { accountId: access.accountId, userId: access.userId, noteId: id },
        update: {},
      });
    });
    return this.unreadCount(access);
  }

  async markAllRead(access: Access) {
    const now = this.now();
    await this.db.run(access, async (tx) => {
      const [notes, reads] = await Promise.all([
        tx.releaseNote.findMany({ where: this.publishedWhere(now), select: { id: true } }),
        tx.releaseNoteRead.findMany({ where: { userId: access.userId }, select: { noteId: true } }),
      ]);
      const readIds = new Set(reads.map((r) => r.noteId));
      const missing = notes.filter((n) => !readIds.has(n.id));
      if (missing.length) {
        await tx.releaseNoteRead.createMany({
          data: missing.map((n) => ({ accountId: access.accountId, userId: access.userId, noteId: n.id })),
          skipDuplicates: true,
        });
      }
    });
    return this.unreadCount(access);
  }

  // -------------------------------------------------------------------------
  // Platform tarafı
  // -------------------------------------------------------------------------

  private async admin<T>(actor: PlatformActor, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.run({ userId: actor.userId }, fn);
    } catch (e) {
      mapDbError(e);
    }
  }

  private platformView(n: ReleaseNote, now: Date) {
    return {
      ...n,
      coverUrl: coverUrl(n),
      effectiveAt: n.effectiveAt?.toISOString().slice(0, 10) ?? null,
      state: noteState(n, now),
      kindLabel: labelText(KIND_LABEL[n.kind]),
      scopeLabel: labelText(SCOPE_LABEL[n.scope]),
    };
  }

  private clean(dto: ReleaseNoteInput) {
    const title = dto.title.trim();
    const summary = dto.summary.trim();
    const body = dto.body.trim();
    if (!title || !summary || !body) throw new BadRequestException('Başlık, özet ve metin boş bırakılamaz.');
    const relatedPath = dto.relatedPath?.trim() || null;
    if (relatedPath && !RELATED_PATH_RE.test(relatedPath)) throw new BadRequestException('İlgili sayfa /panel ile başlayan bir yol olmalı.');
    const moduleKey = dto.moduleKey?.trim() || null;
    if (moduleKey && !getModule(moduleKey)) throw new BadRequestException('Modül bulunamadı.');
    const permission = dto.permission?.trim() || null;
    const scope = dto.scope ?? 'PANEL';
    const breaking = !!dto.breaking;
    const effectiveAt = dto.effectiveAt ? new Date(`${dto.effectiveAt}T00:00:00Z`) : null;
    if (breaking && !effectiveAt) throw new BadRequestException('Kırıcı değişiklikte yürürlük tarihi zorunlu: sahiplere önceden haber verilir.');
    const banner = dto.banner ?? null;
    if (banner && !dto.bannerUntil) throw new BadRequestException('Duyuru bandının ne zaman kalkacağını seçin.');
    const bannerUntil = banner ? new Date(dto.bannerUntil!) : null;
    const homeUntil = dto.homeUntil ? new Date(dto.homeUntil) : null;
    return { title, summary, body, kind: dto.kind, scope, relatedPath, moduleKey, permission, breaking, effectiveAt, notify: !!dto.notify, banner, bannerUntil, homeUntil };
  }

  listAdmin(actor: PlatformActor, q: { state?: string; q?: string }) {
    const now = this.now();
    return this.admin(actor, async (tx) => {
      const search = q.q?.trim();
      const rows = await tx.releaseNote.findMany({
        where: search ? { OR: [trContains('title', search), trContains('summary', search)] } : {},
        orderBy: [{ updatedAt: 'desc' }],
        take: 500,
      });
      const items = rows.map((r) => this.platformView(r, now)).filter((r) => !q.state || r.state === q.state);
      const count = (s: string) => rows.filter((r) => noteState(r, now) === s).length;
      return { items, totals: { DRAFT: count('DRAFT'), SCHEDULED: count('SCHEDULED'), PUBLISHED: count('PUBLISHED'), ARCHIVED: count('ARCHIVED') } };
    });
  }

  create(actor: PlatformActor, dto: ReleaseNoteInput) {
    const data = this.clean(dto);
    const now = this.now();
    return this.admin(actor, async (tx) => {
      const base = dto.slug?.trim() || slugify(data.title);
      if (!SLUG_RE.test(base)) throw new BadRequestException('Adres parçası yalnızca küçük harf, rakam ve tire içerebilir.');
      let slug = base;
      for (let i = 2; await tx.releaseNote.findUnique({ where: { slug }, select: { id: true } }); i++) {
        if (dto.slug) throw new ConflictException('Bu adres parçası başka bir yenilikte kullanılıyor.');
        slug = `${base}-${i}`;
      }
      const user = await tx.user.findUnique({ where: { id: actor.userId }, select: { fullName: true } });
      const n = await tx.releaseNote.create({ data: { ...data, slug, createdById: actor.userId, createdByName: user?.fullName ?? null } });
      await platformAudit(tx, actor.userId, { action: 'release_note.created', targetType: 'release_note', targetId: n.id, meta: { slug } });
      return this.platformView(n, now);
    });
  }

  update(actor: PlatformActor, id: string, dto: ReleaseNoteInput) {
    const data = this.clean(dto);
    const now = this.now();
    return this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      // Bildirimi gitmiş kırıcı değişikliğin tarihi geri çekilemez: sahipler o tarihe göre hazırlandı.
      if (prev.notifiedAt && prev.breaking && (!data.breaking || (data.effectiveAt && prev.effectiveAt && data.effectiveAt < prev.effectiveAt))) {
        throw new ConflictException('Bildirimi gönderilmiş kırıcı değişikliğin yürürlük tarihi öne alınamaz ve işareti kaldırılamaz.');
      }
      let slug = prev.slug;
      if (dto.slug && dto.slug !== prev.slug) {
        if (prev.publishedAt) throw new ConflictException('Yayımlanmış yeniliğin adresi değiştirilemez (paylaşılan bağlantılar bozulur).');
        if (!SLUG_RE.test(dto.slug)) throw new BadRequestException('Adres parçası yalnızca küçük harf, rakam ve tire içerebilir.');
        if (await tx.releaseNote.findUnique({ where: { slug: dto.slug }, select: { id: true } })) throw new ConflictException('Bu adres parçası başka bir yenilikte kullanılıyor.');
        slug = dto.slug;
      }
      const n = await tx.releaseNote.update({ where: { id }, data: { ...data, slug } });
      await platformAudit(tx, actor.userId, { action: 'release_note.updated', targetType: 'release_note', targetId: id, meta: { slug } });
      return this.platformView(n, now);
    });
  }

  /** Kapağı değiştirir; dosya gelmezse kaldırır. */
  async setCover(actor: PlatformActor, id: string, file: Buffer | undefined, remove = false) {
    const now = this.now();
    const image = remove ? null : (await encodeMobileImage(file)).data;
    return this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id }, select: { slug: true } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      await tx.releaseNoteCover.deleteMany({ where: { noteId: id } });
      const cover = image && (await tx.releaseNoteCover.create({ data: { noteId: id, data: new Uint8Array(image) }, select: { id: true } }));
      const n = await tx.releaseNote.update({ where: { id }, data: { coverId: cover?.id ?? null } });
      await platformAudit(tx, actor.userId, { action: 'release_note.updated', targetType: 'release_note', targetId: id, meta: { slug: prev.slug, cover: !!cover } });
      return this.platformView(n, now);
    });
  }

  /** Oturumsuz okunur; taslağın ve arşivdekinin kapağını veritabanı kuralı vermez. */
  async coverImage(name: string): Promise<Buffer> {
    const id = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.webp$/.exec(name)?.[1];
    const row = id ? await this.db.run({}, (tx) => tx.releaseNoteCover.findUnique({ where: { id }, select: { data: true } })) : null;
    if (!row) throw new NotFoundException('Görsel bulunamadı.');
    return Buffer.from(row.data);
  }

  /** Yayımlar (an verilmezse şimdi). Bildirim gerekiyorsa işlem kaydedildikten sonra hesaplara gider. */
  async publish(actor: PlatformActor, id: string, at?: string) {
    const now = this.now();
    const when = at ? new Date(at) : now;
    if (Number.isNaN(when.getTime())) throw new BadRequestException('Yayın anı geçersiz.');
    const note = await this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      if (prev.archivedAt) throw new ConflictException('Arşivdeki yenilik yayımlanamaz; önce arşivden çıkarın.');
      const n = await tx.releaseNote.update({ where: { id }, data: { publishedAt: when } });
      await platformAudit(tx, actor.userId, { action: 'release_note.published', targetType: 'release_note', targetId: id, meta: { slug: n.slug, publishedAt: when.toISOString() } });
      return n;
    });
    // Uyumsuz API değişikliği önceden duyurulur (yayın ileri tarihli olsa da hemen). Diğer
    // notların bildirimi, ileri tarihli yayında not görünür olmadan gitmesin diye gönderilmez;
    // menüdeki "yeni" rozeti yayın anında kendiliğinden çıkar.
    const sent = note.notifiedAt || (!note.breaking && when > now) ? 0 : await this.notifyAccounts(actor, note);
    return { ...this.platformView(note, now), notifiedAccounts: sent };
  }

  unpublish(actor: PlatformActor, id: string) {
    const now = this.now();
    return this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      if (prev.notifiedAt) throw new ConflictException('Bildirimi gönderilmiş yenilik taslağa alınamaz; arşivleyebilirsiniz.');
      const n = await tx.releaseNote.update({ where: { id }, data: { publishedAt: null } });
      await platformAudit(tx, actor.userId, { action: 'release_note.unpublished', targetType: 'release_note', targetId: id });
      return this.platformView(n, now);
    });
  }

  setArchived(actor: PlatformActor, id: string, archived: boolean) {
    const now = this.now();
    return this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id }, select: { id: true } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      const n = await tx.releaseNote.update({ where: { id }, data: { archivedAt: archived ? now : null } });
      await platformAudit(tx, actor.userId, { action: archived ? 'release_note.archived' : 'release_note.restored', targetType: 'release_note', targetId: id });
      return this.platformView(n, now);
    });
  }

  /** Yalnızca hiç yayımlanmamış taslak silinir; yayımlanmış not arşivlenir. */
  remove(actor: PlatformActor, id: string) {
    return this.admin(actor, async (tx) => {
      const prev = await tx.releaseNote.findUnique({ where: { id } });
      if (!prev) throw new NotFoundException('Yenilik bulunamadı.');
      if (prev.publishedAt) throw new ConflictException('Yayımlanmış yenilik silinemez; arşivleyin.');
      await tx.releaseNote.delete({ where: { id } });
      await platformAudit(tx, actor.userId, { action: 'release_note.deleted', targetType: 'release_note', targetId: id, meta: { slug: prev.slug } });
      return { deleted: true };
    });
  }

  /**
   * Hesaplara bildirim: kırıcı değişiklikte hesap sahiplerine (hesap
   * kategorisi, e-postası her zaman gider), "bildirim gönder" işaretli
   * notta ilgili izni olan kişilere. Not bir modüle bağlıysa modülü kapalı
   * hesaplar atlanır. Her hesap kendi işleminde yazılır; bir hesaptaki hata
   * diğerlerini durdurmaz. Bildirim bir kez gider (`notifiedAt`).
   */
  private async notifyAccounts(actor: PlatformActor, note: ReleaseNote): Promise<number> {
    const audience = notifyAudience(note);
    if (!audience) return 0;
    const ids = await this.admin(actor, (tx) => tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT release_note_account_ids AS id FROM release_note_account_ids()`));
    let sent = 0;
    const link = `/panel/yenilikler/${note.slug}`;
    // Notun başlığı ve özeti veridir (çevrilmez); yalnız çerçeve metni alıcının dilinde.
    const title = (l: Lang) => (note.breaking ? t(l, 'API değişikliği: {baslik}', { baslik: note.title }) : t(l, 'Yenilik: {baslik}', { baslik: note.title }));
    const body =
      note.breaking && note.effectiveAt
        ? (l: Lang) => t(l, '{tarih} tarihinde yürürlüğe giriyor. {ozet}', { tarih: note.effectiveAt!.toISOString().slice(0, 10), ozet: note.summary })
        : note.summary;
    for (const { id: accountId } of ids) {
      try {
        const n = await this.db.run({ accountId, userId: actor.userId }, async (tx) => {
          if (note.moduleKey && isModuleKey(note.moduleKey)) {
            const state = await loadModuleState(tx, accountId);
            if (!state.active.includes(note.moduleKey)) return 0;
          }
          // Uyumsuz API değişikliği yalnızca API'yi kullanan hesaplara gider: geçerli
          // (iptal edilmemiş, arşivde olmayan, süresi dolmamış) en az bir anahtarı olanlar.
          if (note.breaking && note.scope === 'API') {
            const keys = await tx.apiKey.count({ where: { revokedAt: null, archivedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: this.now() } }] } });
            if (keys === 0) return 0;
          }
          const members = await memberAccesses(tx, accountId);
          const recipients = members
            .filter((a) => (audience === 'OWNERS' ? a.isOwner : a.isOwner || (note.permission ? a.has(note.permission) : true)))
            .map((a) => a.membershipId);
          return notifyLocalized(this.notifications, tx, accountId, {
            kind: note.breaking ? 'ACCOUNT_API_CHANGE' : 'RELEASE_NOTE',
            title,
            body,
            entityType: 'RELEASE_NOTE',
            entityId: note.id,
            link,
            recipients,
          });
        });
        if (n > 0) sent += 1;
      } catch (e) {
        this.logger.error(`Yenilik bildirimi ${accountId} hesabına yazılamadı: ${(e as Error).message}`);
      }
    }
    await this.admin(actor, async (tx) => {
      await tx.releaseNote.update({ where: { id: note.id }, data: { notifiedAt: this.now() } });
      await platformAudit(tx, actor.userId, { action: 'release_note.notified', targetType: 'release_note', targetId: note.id, meta: { accounts: sent, audience } });
    });
    return sent;
  }
}
