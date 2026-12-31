import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, type NotificationPreference } from '@prisma/client';
import { AccessService } from '../access/access.service';
import { BRIEF_KIND, briefBranches, briefUpdate, briefView, type BriefInput } from './assistant-brief';
import { monthlyUpdate, monthlyView, type MonthlyInput } from './assistant-monthly';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { closedWindow, formatHm, OpenHours, parseHm } from '../common/clock';
import { PrismaService, Tx } from '../db/prisma.service';
import { onCommit } from '../db/request-context';
import { personKey, PosEventsService } from '../pos/events.service';
import { holdMembers } from '../members/hold-members';
import { isValidTimeZone } from '../reports/period';
import { DigestItem, NOTIFICATION_CHANNELS, NotificationChannel, OutgoingNotification, PushChannel } from './channels';
import {
  CATEGORIES,
  CategoryChoice,
  emailOn,
  inAppOn,
  pushOn,
  categoryOf,
  KIND_PATTERN,
  kindMuted,
  mutedKindMap,
  type NotificationCategory,
  StoredPreference,
  toStored,
  withKindMute,
  wantsEmail,
  wantsInApp,
  wantsPush,
} from './preferences';
import { isExpoPushToken } from './push';
import {
  ACCESS_REQUEST_KIND,
  AccessNeed,
  auditRequest,
  explainAccess,
  ownerMemberships,
  recentRequest,
  roleNameOf,
} from './access-request';
import { branchWindow, OUTBOX_MAX_AGE_MS, personalWindow, QUIET_MODES, QuietModeCode, quietDecision, QuietWindow } from './quiet';
import { tmsg } from '../i18n/msg';
import { recipientLanguage } from '../i18n/language';
import { effectiveLanguage } from '../accounts/languages';
import { t, type Lang } from '../i18n/dictionary';
import { shorten } from '../common/shorten';

/** Bildirimin neyle ilgili olduğu; arayüz buna göre ilgili ekrana gider. */
export type NotificationEntity = 'POS_APPROVAL' | 'POS_TICKET' | 'LEAVE' | 'TASK' | 'SHIFT' | 'SHIFT_REQUEST' | 'SHIFT_HANDOVER' | 'OPEN_SHIFT' | 'MEMBER' | 'ACCOUNT' | 'BRANCH' | 'COUNT_SESSION' | 'SALES_SOURCE' | 'CASH_CLOSING' | 'STOCK_PRODUCT' | 'ACK_DOCUMENT' | 'SALE' | 'INVOICE' | 'ATTENDANCE_BREAK' | 'OVERTIME' | 'ATTENDANCE_CORRECTION' | 'OPERATIONAL_REQUEST' | 'INSPECTION' | 'ANNOUNCEMENT' | 'ATTENDANCE' | 'RELEASE_NOTE' | 'SUPPORT_TICKET' | 'REPORT_FILE' | 'AI_CONVERSATION';

export interface NewNotification {
  /** Kendi sürücüsü olan akışlar yalnız panel kaydı açar. */
  inAppOnly?: boolean;
  kind: string;
  title: string;
  body?: string | null;
  entityType?: NotificationEntity;
  entityId?: string | null;
  /** Metinde birden çok şubenin cirosu varsa hepsi: biri görülemez olunca metin gizlenir, bekleyen gönderim durur. */
  scopeBranchIds?: string[];
  link?: string | null;
  /** Alıcı üyelikler. Tekrarlar ve `exclude` ayıklanır. */
  recipients: (string | null | undefined)[];
  /** Genelde işlemi yapan kişi: kendi yaptığı şey için bildirim almaz. */
  exclude?: string | null;
  /** Bildirim bir şubeyle ilgiliyse: şubenin sessiz saatleri de uygulanır. */
  branchId?: string | null;
  /**
   * Zamana bağlı hatırlatmalar (42. aşama): sessiz saat bu andan sonra
   * bitiyorsa telefona ve e-postaya bekletilip sonra gönderilmez, çünkü o
   * zaman artık anlamsızdır (ör. vardiya başladıktan sonra "vardiyanız
   * yaklaşıyor"). Uygulama içi bildirim yine oluşur.
   */
  staleAt?: Date | null;
}

/** Alıcının dilinde kurulan bildirim: başlık ve gövde dile göre üretilir. */
export type LocalizedNotification = Omit<NewNotification, 'title' | 'body'> & {
  title: (lang: Lang) => string;
  body?: ((lang: Lang) => string | null) | string | null;
};

/** Kişinin sessiz saatleri (API biçimi: saatler "22:00"). */
export interface QuietHoursInput {
  enabled: boolean;
  start: string;
  end: string;
  timeZone: string;
  mode: QuietModeCode;
}

export interface PreferencesInput {
  assistantBrief?: BriefInput;
  assistantMonthly?: MonthlyInput;
  categories?: CategoryChoice[];
  quietHours?: QuietHoursInput;
}

interface Payload {
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  branchId: string | null;
  entityType: string | null;
  entityId: string | null;
  scopeBranchIds?: string[];
  staleAt?: Date | null;
}

interface OutboxRow {
  id: string;
  membershipId: string;
  branchId: string | null;
  scopeBranchIds: string[];
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: Date;
}

const DEFAULT_TZ = 'Europe/Istanbul';

/** Sessizdeki bir bildirim türü (ayarlar penceresinde listelenir). */
export interface MutedKindView {
  kind: string;
  /** Sessizliğin bittiği an; null: süresiz. */
  until: string | null;
  /** Bu türden son gelen bildirimin başlığı (tanımak için). */
  sample: string | null;
}

export interface NotificationListQuery {
  state?: 'READ' | 'UNREAD';
  /** Kategori kodları; boşsa hepsi. */
  categories?: string[];
  limit?: number;
  before?: Date;
  /** `before` anındaki son satır: aynı anda gelenler sayfa sınırında kaçmaz. */
  beforeId?: string;
  /** Eskiden yeniye; imleç de ileri doğru gider. */
  oldestFirst?: boolean;
}

const MAX_TITLE = 200;
export const MAX_BODY = 500;

/**
 * Uygulama içi bildirimler. `notify` her zaman çağıranın veritabanı
 * işleminin içinde çalışır: işlem geri alınırsa bildirim de oluşmaz. Dış
 * kanallara (e-posta, push, SMS) gönderim işlem kaydedildikten sonra yapılır
 * ve hata verse bile asıl işlemi etkilemez.
 *
 * Sessiz saatler (kişinin ya da bildirimin ilgili olduğu şubenin) yalnızca
 * dış kanalları etkiler: o aralıkta gelen bildirim `notification_outbox`
 * tablosunda bekletilir ve aralık bitince `releaseDue` ile toplu gönderilir
 * (kip "atla" ise hiç gönderilmez).
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger('Notifications');
  /** Şimdiki an; testler sessiz saatleri denemek için değiştirir. */
  now: () => Date = () => new Date();

  constructor(
    private readonly db: PrismaService,
    @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[],
    private readonly accessService: AccessService,
    private readonly events: PosEventsService,
  ) {
    for (const ch of channels) {
      if (ch instanceof PushChannel) ch.onInvalidTokens = (accountId, tokens) => this.removeTokens(accountId, tokens);
    }
  }

  /**
   * Açık panellere "bu konuda bir şey değişti" işareti: işlem kaydolunca ve
   * yalnız verilen kişilere gider, içerik taşımaz. Bildirim açılan değişiklikte
   * `notify` kendisi gönderir; bu, bildirimi olmayan değişiklikler içindir.
   */
  signal(topic: NotificationCategory, membershipIds: (string | null | undefined)[], opts: { inbox?: boolean } = {}) {
    const keys = [...new Set(membershipIds.filter((id): id is string => !!id))].map(personKey);
    if (keys.length) onCommit(() => void this.events.publish(keys, { type: 'person', topic, ...(opts.inbox ? { inbox: true } : {}) }));
  }

  async notify(tx: Tx, accountId: string, n: NewNotification): Promise<number> {
    const candidates = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.exclude))];
    // İşlemi yapan kendi bildirimini almaz, ama kendisini ilgilendiren değişiklik öteki açık ekranını da tazeler.
    const topic = categoryOf(n.kind);
    if (n.recipients.includes(n.exclude)) this.signal(topic, [n.exclude]);
    if (candidates.length === 0) return 0;
    // Kişinin kapattığı kategoride bildirim hiç oluşturulmaz.
    const prefs = await tx.notificationPreference.findMany({ where: { membershipId: { in: candidates } } });
    const prefOf = new Map(prefs.map((p) => [p.membershipId, p]));
    const now = this.now();
    const wanted = candidates.filter((id) => wantsInApp(prefOf.get(id), n.kind, now));
    // Alıcı o anda hesaptan çıkarılıyorsa bildirimi atlanır; bildirimi doğuran işlem (ör. ödeme) durmaz.
    const live = await holdMembers(tx, wanted);
    const recipients = wanted.filter((id) => live.has(id));
    // Türü sessize alan kişide bildirim oluşmaz, açık ekranı yine tazelenir.
    this.signal(topic, candidates.filter((id) => !recipients.includes(id)));
    if (recipients.length === 0) return 0;
    const title = shorten(n.title, MAX_TITLE);
    const body = n.body ? shorten(n.body, MAX_BODY) : null;
    await tx.notification.createMany({
      data: recipients.map((membershipId) => ({
        accountId,
        membershipId,
        kind: n.kind,
        title,
        body,
        link: n.link ?? null,
        entityType: n.entityType ?? null,
        entityId: n.entityId ?? null,
        scopeBranchIds: n.scopeBranchIds ?? [],
      })),
    });
    this.signal(topic, recipients, { inbox: true });
    if (this.channels.length && !n.inAppOnly) {
      const payload: Payload = {
        kind: n.kind,
        title,
        body,
        link: n.link ?? null,
        branchId: n.branchId ?? null,
        entityType: n.entityType ?? null,
        entityId: n.entityId ?? null,
        scopeBranchIds: n.scopeBranchIds ?? [],
        staleAt: n.staleAt ?? null,
      };
      onCommit(() => this.deliver(accountId, recipients, payload));
    }
    return recipients.length;
  }

  /**
   * Alıcının dilinde bildirim: alıcılar dile göre (üyelikte seçtiği dil, yoksa
   * hesabın varsayılanı) gruplanır, her grup için `notify` bir kez çağrılır.
   * Türkçe hesapta tek grup oluşur ve çağrı eskisiyle aynıdır.
   */
  async notifyLocalized(tx: Tx, accountId: string, n: LocalizedNotification): Promise<number> {
    if (n.recipients.includes(n.exclude)) this.signal(categoryOf(n.kind), [n.exclude]);
    const ids = [...new Set(n.recipients.filter((r): r is string => !!r && r !== n.exclude))];
    if (ids.length === 0) return 0;
    const [rows, account] = await Promise.all([
      tx.membership.findMany({ where: { id: { in: ids } }, select: { id: true, language: true } }),
      tx.account.findUnique({ where: { id: accountId }, select: { defaultLanguage: true, languages: true } }),
    ]);
    const own = new Map(rows.map((r) => [r.id, r.language]));
    const groups = new Map<Lang, string[]>();
    for (const id of ids) {
      const lang = account ? effectiveLanguage(account, own.get(id)) : 'tr';
      groups.set(lang, [...(groups.get(lang) ?? []), id]);
    }
    let sent = 0;
    for (const [lang, recipients] of groups) {
      const { title, body, ...rest } = n;
      sent += await this.notify(tx, accountId, { ...rest, recipients, title: title(lang), body: typeof body === 'function' ? body(lang) : body });
    }
    return sent;
  }

  /** Kişiye bu bildirim için açık olan dış kanallar. */
  private channelsFor(pref: StoredPreference | null | undefined, kind: string, devices: number): NotificationChannel[] {
    return this.channels.filter((ch) => {
      if (ch.name === 'push') return devices > 0 && wantsPush(pref, kind);
      // Abonelik bildirimlerinin e-postasını BillingNoticeService ayrıca gönderir.
      if (ch.name === 'email') return !kind.startsWith('BILLING_') && wantsEmail(pref, kind);
      // Şube cirosunu günlük kaydına veya kullanıcı tarafından seçilmeyen diğer kanallara aktarma.
      return kind !== BRIEF_KIND;
    });
  }

  /** Alıcılar; `language`: kişinin dili (üyelikte seçtiği, yoksa hesabın varsayılanı). */
  private async people(tx: Tx, accountId: string, membershipIds: string[]) {
    const [rows, account] = await Promise.all([
      tx.membership.findMany({
        where: { id: { in: membershipIds }, status: 'ACTIVE' },
        select: {
          id: true, userId: true,
          language: true,
          user: { select: { fullName: true, email: true, phone: true, emailVerifiedAt: true } },
          pushDevices: { select: { token: true, platform: true } },
          notificationPref: true,
        },
      }),
      tx.account.findUnique({ where: { id: accountId }, select: { defaultLanguage: true, languages: true } }),
    ]);
    return rows.map(({ language, ...p }) => ({ ...p, language: account ? effectiveLanguage(account, language) : ('tr' as const) }));
  }

  /** Şubenin sessiz aralığı (şubenin saat diliminde). Ayar yoksa null. */
  private async branchQuietWindow(tx: Tx, branchId: string): Promise<QuietWindow | null> {
    const b = await tx.branch.findUnique({
      where: { id: branchId },
      select: {
        timezone: true,
        business: { select: { timezone: true } },
        quietHours: true,
        salesTarget: { select: { openHour: true, closeHour: true } },
      },
    });
    if (!b?.quietHours) return null;
    return branchWindow(b.quietHours, b.salesTarget ?? null, b.timezone ?? b.business.timezone);
  }

  /** Sessiz saat boyunca kullanıcı şube değiştirmiş veya rapor yetkisini kaybetmiş olabilir. */
  private async briefStillAllowed(
    accountId: string,
    person: { id: string; userId: string; notificationPref: NotificationPreference | null },
    branchId: string | null, scope: readonly string[], now: Date,
  ) {
    const pref = person.notificationPref;
    if (!branchId || pref?.assistantBriefBranchId !== branchId || !wantsInApp(pref, BRIEF_KIND, now)) return false;
    try {
      const loaded = await this.accessService.load(person.userId, accountId);
      if (!loaded.ok || !['ACTIVE', 'TRIAL'].includes(loaded.accountStatus) || loaded.access.membershipId !== person.id) return false;
      const branches = await this.db.run(loaded.access, tx => briefBranches(tx, loaded.access));
      return [branchId, ...scope].every(id => branches.some(b => b.id === id));
    } catch {
      // Kuyruktaki diğer bildirimlerin gönderilmesini engelleme.
      this.logger.error('Asistan özeti alıcı yetkisi doğrulanamadı.');
      return false;
    }
  }

  private async send(ch: NotificationChannel, n: OutgoingNotification) {
    try {
      await ch.deliver(n);
    } catch (e) {
      this.logger.error(`${ch.name} kanalına bildirim gönderilemedi: ${(e as Error).message}`);
    }
  }

  private async deliver(accountId: string, membershipIds: string[], n: Payload) {
    const now = this.now();
    const { people, branchQuiet } = await this.db.run({ accountId }, async (tx) => ({
      people: await this.people(tx, accountId, membershipIds),
      branchQuiet: n.branchId ? await this.branchQuietWindow(tx, n.branchId) : null,
    }));
    const held: Prisma.NotificationOutboxCreateManyInput[] = [];
    for (const p of people) {
      const channels = this.channelsFor(p.notificationPref, n.kind, p.pushDevices.length);
      if (!channels.length) continue;
      if (n.kind === BRIEF_KIND && !(await this.briefStillAllowed(accountId, p, n.branchId, n.scopeBranchIds ?? [], now))) continue;
      const decision = quietDecision(now, [personalWindow(p.notificationPref), branchQuiet]);
      if (decision.quiet) {
        if (decision.mode === 'DIGEST' && !(n.staleAt && decision.releaseAt > n.staleAt)) {
          held.push({ accountId, membershipId: p.id, branchId: n.branchId, scopeBranchIds: n.scopeBranchIds ?? [], kind: n.kind, title: n.title, body: n.body, link: n.link, releaseAt: decision.releaseAt, createdAt: now });
        }
        continue;
      }
      const { branchId: _b, staleAt: _s, ...content } = n;
      for (const ch of channels) {
        await this.send(ch, { accountId, membershipId: p.id, ...content, recipient: p.user, devices: p.pushDevices, language: p.language });
      }
    }
    if (held.length) await this.db.run({ accountId }, (tx) => tx.notificationOutbox.createMany({ data: held }));
  }

  /**
   * Sessiz saati biten bekleyen bildirimleri gönderir. Zamanlayıcı ve
   * testler çağırır. Kişi başına tek bildirim bekliyorsa olduğu gibi,
   * birden fazlaysa özet olarak gider. Hâlâ sessiz saatteyse (ayar
   * değişmişse) yeniden bekletilir; 48 saatten eskiler gönderilmez.
   */
  async releaseDue(now = this.now()) {
    const accounts = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT notification_outbox_due_account_ids AS id FROM notification_outbox_due_account_ids(${now.toISOString()}::timestamp)`,
      ),
    );
    const total = { accounts: accounts.length, people: 0, delivered: 0, held: 0, dropped: 0 };
    for (const { id } of accounts) {
      try {
        const r = await this.releaseAccount(id, now);
        total.people += r.people;
        total.delivered += r.delivered;
        total.held += r.held;
        total.dropped += r.dropped;
      } catch (e) {
        this.logger.error(`Bekleyen bildirimler gönderilemedi (${id}): ${(e as Error).message}`);
      }
    }
    return total;
  }

  private async releaseAccount(accountId: string, now: Date) {
    // Satırlar alınırken silinir: iki sunucu aynı anda çalışsa da bir kez gider.
    const { rows, people, branchWindows } = await this.db.run({ accountId }, async (tx) => {
      const rows = await tx.$queryRaw<OutboxRow[]>(Prisma.sql`
        DELETE FROM "notification_outbox" WHERE "release_at" <= ${now.toISOString()}::timestamp
        RETURNING "id", "membership_id" AS "membershipId", "branch_id" AS "branchId", "scope_branch_ids" AS "scopeBranchIds", "kind", "title", "body", "link", "created_at" AS "createdAt"`);
      const people = rows.length ? await this.people(tx, accountId, [...new Set(rows.map((r) => r.membershipId))]) : [];
      const branchWindows = new Map<string, QuietWindow | null>();
      for (const b of new Set(rows.map((r) => r.branchId).filter((x): x is string => !!x))) {
        branchWindows.set(b, await this.branchQuietWindow(tx, b));
      }
      return { rows, people, branchWindows };
    });
    const result = { people: 0, delivered: 0, held: 0, dropped: 0 };
    const again: Prisma.NotificationOutboxCreateManyInput[] = [];
    const tooOld = now.getTime() - OUTBOX_MAX_AGE_MS;
    for (const p of people) {
      const personal = personalWindow(p.notificationPref);
      const ready: DigestItem[] = [];
      for (const r of rows.filter((x) => x.membershipId === p.id).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
        if (r.createdAt.getTime() < tooOld || (r.kind === BRIEF_KIND && !(await this.briefStillAllowed(accountId, p, r.branchId, r.scopeBranchIds, now)))) {
          result.dropped++;
          continue;
        }
        const decision = quietDecision(now, [personal, r.branchId ? (branchWindows.get(r.branchId) ?? null) : null]);
        if (decision.quiet) {
          if (decision.mode === 'SKIP') result.dropped++;
          else {
            result.held++;
            again.push({ accountId, membershipId: p.id, branchId: r.branchId, scopeBranchIds: r.scopeBranchIds, kind: r.kind, title: r.title, body: r.body, link: r.link, releaseAt: decision.releaseAt, createdAt: r.createdAt });
          }
          continue;
        }
        ready.push({ kind: r.kind, title: r.title, body: r.body, link: r.link, createdAt: r.createdAt });
      }
      if (!ready.length) continue;
      result.people++;
      result.delivered += ready.length;
      const timeZone = p.notificationPref?.quietTimeZone ?? DEFAULT_TZ;
      for (const ch of this.channels) {
        const items = ready.filter((i) => this.channelsFor(p.notificationPref, i.kind, p.pushDevices.length).includes(ch));
        if (!items.length) continue;
        const base = { accountId, membershipId: p.id, recipient: p.user, devices: p.pushDevices, language: p.language };
        if (items.length > 1 && ch.deliverDigest) {
          try {
            await ch.deliverDigest({ ...base, items, timeZone });
          } catch (e) {
            this.logger.error(`${ch.name} kanalına bildirim özeti gönderilemedi: ${(e as Error).message}`);
          }
        } else {
          for (const i of items) await this.send(ch, { ...base, kind: i.kind, title: i.title, body: i.body, link: i.link });
        }
      }
    }
    // Kişi artık hesapta değilse bekleyenleri de gitmez.
    const known = new Set(people.map((p) => p.id));
    result.dropped += rows.filter((r) => !known.has(r.membershipId)).length;
    if (again.length) await this.db.run({ accountId }, (tx) => tx.notificationOutbox.createMany({ data: again }));
    return result;
  }

  async list(access: Access, q: NotificationListQuery) {
    const limit = Math.min(Math.max(q.limit ?? 30, 1), 100);
    const [dir, past] = q.oldestFirst ? (['asc', 'gt'] as const) : (['desc', 'lt'] as const);
    return this.db.run(access, async (tx) => {
      const mine = { membershipId: access.membershipId };
      const matching: Prisma.NotificationWhereInput = {
        ...mine,
        ...(q.state ? { readAt: q.state === 'READ' ? { not: null } : null } : {}),
        // Kategori kayıtta yazmaz; kural tek yerde (`categoryOf`) kalsın diye kişinin türlerinden süzülür.
        ...(q.categories?.length
          ? { kind: { in: (await tx.notification.groupBy({ by: ['kind'], where: mine })).map((g) => g.kind).filter((k) => q.categories!.includes(categoryOf(k))) } }
          : {}),
      };
      const found = await tx.notification.findMany({
        where: {
          ...matching,
          ...(q.before
            ? q.beforeId
              ? // Üst sınır ayrıca yazılır: dizin imleçten başlar, atlanan sayfalar yeniden okunmaz.
                { createdAt: { [`${past}e`]: q.before }, OR: [{ createdAt: { [past]: q.before } }, { id: { [past]: q.beforeId } }] }
              : { createdAt: { [past]: q.before } }
            : {}),
        },
        orderBy: [{ createdAt: dir }, { id: dir }],
        take: limit + 1,
      });
      const rows = found.slice(0, limit);
      const last = found.length > limit ? rows[rows.length - 1] : null;
      // Kullanıcının şube erişimi kalkınca eski özetlerdeki ciroyu da gizle.
      if (rows.some(row => row.kind === BRIEF_KIND)) {
        const allowed = new Set((await briefBranches(tx, access)).map(b => b.id));
        let hiddenTitle: string | undefined;
        for (const row of rows) {
          if (row.kind !== BRIEF_KIND || (row.entityId && [row.entityId, ...row.scopeBranchIds].every(id => allowed.has(id)))) continue;
          hiddenTitle ??= t(await recipientLanguage(tx, access), 'Asistan özeti');
          row.title = hiddenTitle;
          row.body = row.link = row.entityType = row.entityId = null;
        }
      }
      const unread = await tx.notification.count({ where: { membershipId: access.membershipId, readAt: null } });
      const total = await tx.notification.count({ where: mine });
      return {
        unread,
        total,
        /** Süzgece uyanların sayısı; `unread` ve `total` süzgeçten bağımsızdır. */
        matching: q.state || q.categories?.length ? await tx.notification.count({ where: matching }) : total,
        /** Sonraki sayfa; son sayfada null. */
        next: last && { before: last.createdAt, beforeId: last.id },
        items: rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          category: categoryOf(r.kind),
          title: r.title,
          body: r.body,
          link: r.link,
          entityType: r.entityType,
          entityId: r.entityId,
          read: r.readAt !== null,
          createdAt: r.createdAt,
          /** Bu tür sessize alınabilir mi (hesap bildirimleri alınamaz). */
          mutable: categoryOf(r.kind) !== 'ACCOUNT',
        })),
      };
    });
  }

  async unreadCount(access: Access) {
    return this.db.run(access, async (tx) => ({
      unread: await tx.notification.count({ where: { membershipId: access.membershipId, readAt: null } }),
    }));
  }

  async markRead(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const n = await tx.notification.findUnique({ where: { id } });
      if (!n || n.membershipId !== access.membershipId) throw new NotFoundException('Bildirim bulunamadı.');
      if (!n.readAt) await tx.notification.update({ where: { id }, data: { readAt: new Date() } });
      return { id, read: true };
    });
  }

  /** Okunmuş bildirimi okunmadıya çevirir. Başkasınınki "bulunamadı" sayılır. */
  async markUnread(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.updateMany({ where: { id, membershipId: access.membershipId }, data: { readAt: null } });
      if (r.count === 0) throw new NotFoundException('Bildirim bulunamadı.');
      return { id, read: false };
    });
  }

  /** Seçilen bildirimleri okunmadı yapar. Başkasının bildirimi sessizce atlanır. */
  async markManyUnread(access: Access, ids: string[]) {
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.updateMany({
        where: { id: { in: [...new Set(ids)] }, membershipId: access.membershipId, readAt: { not: null } },
        data: { readAt: null },
      });
      return { updated: r.count };
    });
  }

  async markAllRead(access: Access) {
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.updateMany({
        where: { membershipId: access.membershipId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: r.count };
    });
  }

  /** Seçilen bildirimleri okundu yapar. Başkasının bildirimi sessizce atlanır. */
  async markManyRead(access: Access, ids: string[]) {
    const unique = [...new Set(ids)];
    if (!unique.length) return { updated: 0 };
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.updateMany({
        where: { id: { in: unique }, membershipId: access.membershipId, readAt: null },
        data: { readAt: new Date() },
      });
      return { updated: r.count };
    });
  }

  /** Kişi yalnız kendi bildirimini siler; başkasınınki "bulunamadı" sayılır. */
  async remove(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.deleteMany({ where: { id, membershipId: access.membershipId } });
      if (r.count === 0) throw new NotFoundException('Bildirim bulunamadı.');
      return { deleted: 1 };
    });
  }

  /**
   * Toplu silme: seçilen bildirimler ya da okunmuşların tümü. İkisinden
   * yalnız biri verilir. Kişinin kendi bildirimleri dışında hiçbir şey silinmez.
   */
  async removeMany(access: Access, input: { ids?: string[]; scope?: 'READ' }) {
    const hasIds = !!input.ids?.length;
    if (hasIds === (input.scope === 'READ')) {
      throw new BadRequestException('Silinecek bildirimleri seçin ya da "okunmuşların tümü"nü seçin.');
    }
    return this.db.run(access, async (tx) => {
      const r = await tx.notification.deleteMany({
        where: {
          membershipId: access.membershipId,
          ...(hasIds ? { id: { in: [...new Set(input.ids)] } } : { readAt: { not: null } }),
        },
      });
      const unread = await tx.notification.count({ where: { membershipId: access.membershipId, readAt: null } });
      return { deleted: r.count, unread };
    });
  }

  /** Telefonu bildirim almak üzere kaydeder (giriş yapınca). Aynı cihaz başka kişideyse ona geçer. */
  async registerDevice(access: Access, token: string, platform: 'IOS' | 'ANDROID', sessionId: string | null = null) {
    if (!isExpoPushToken(token)) throw new BadRequestException('Bildirim adresi geçersiz.');
    return this.db.run(access, async (tx) => {
      const existing = await tx.pushDevice.findFirst({ where: { token } });
      if (existing) {
        await tx.pushDevice.update({ where: { id: existing.id }, data: { membershipId: access.membershipId, platform, sessionId } });
      } else {
        await tx.pushDevice.create({ data: { accountId: access.accountId, membershipId: access.membershipId, token, platform, sessionId } });
      }
      return { registered: true };
    });
  }

  /** Çıkış yapınca: bu cihaza artık bildirim gitmez. Yalnızca kendi cihazını silebilir. */
  async unregisterDevice(access: Access, token: string) {
    return this.db.run(access, async (tx) => {
      const r = await tx.pushDevice.deleteMany({ where: { token, membershipId: access.membershipId } });
      return { removed: r.count };
    });
  }

  /** "Bu sayfayı neden göremiyorum?": kişinin bu sayfa için eksiği. */
  async explainAccess(access: Access, need: AccessNeed) {
    return this.db.run(access, async (tx) => explainAccess(access, await roleNameOf(tx, access), need));
  }

  /**
   * Hesap sahibine erişim isteği. Kişinin gerçekten eksiği yoksa, hesap
   * sahibiyse ya da 24 saat içinde aynı sayfa için istediyse gönderilmez.
   */
  async requestAccess(access: Access, input: { path: string; label: string; note?: string | null } & AccessNeed) {
    return this.db.run(access, async (tx) => {
      const why = explainAccess(access, await roleNameOf(tx, access), input);
      if (!why.canRequest) {
        throw new BadRequestException(
          why.blockedBy === 'ALREADY_HAS'
            ? 'Bu sayfayı açmak için gerekenler sizde zaten var.'
            : why.blockedBy === 'IS_OWNER'
              ? 'Hesap sahibi erişim isteği göndermez.'
              : 'Bu sayfa yalnız hesap sahibine açıktır; erişim istenemez.',
        );
      }
      const now = this.now();
      if (await recentRequest(tx, access, input.path, now)) {
        return { sent: false, reason: 'RECENT' as const, explanation: why };
      }
      const me = await tx.membership.findUnique({ where: { id: access.membershipId }, select: { user: { select: { fullName: true } } } });
      const owners = await ownerMemberships(tx);
      const note = input.note?.trim();
      const roleName = await roleNameOf(tx, access);
      // Her hesap sahibine kendi dilinde (Türkçe hesapta eskisiyle aynı tek bildirim).
      await this.notifyLocalized(tx, access.accountId, {
        kind: ACCESS_REQUEST_KIND,
        title: (lang) => t(lang, '{ad} "{sayfa}" sayfası için erişim istiyor', { ad: me?.user.fullName ?? t(lang, 'Bir kişi'), sayfa: input.label }),
        body: (lang) => {
          const reasons = lang === 'tr' ? why.reasons : explainAccess(access, roleName, input, lang).reasons;
          return [reasons.map((r) => r.text).join(' '), note ? t(lang, 'Not: {not}', { not: note }) : ''].filter(Boolean).join(' ');
        },
        entityType: 'MEMBER',
        entityId: access.membershipId,
        link: `/panel/kisiler/${access.membershipId}`,
        recipients: owners,
        exclude: access.membershipId,
      });
      await auditRequest(tx, access, input.path, input, owners.length);
      return { sent: true, reason: null, explanation: why };
    });
  }

  /** Kişinin bildirim tercihleri. Satış kategorisi yalnızca satışları görebilene gösterilir. */
  async getPreferences(access: Access) {
    return this.db.run(access, async (tx) => {
      const [branches, pref, devices] = await Promise.all([
        briefBranches(tx, access),
        tx.notificationPreference.findUnique({ where: { accountId_membershipId: { accountId: access.accountId, membershipId: access.membershipId } } }),
        tx.pushDevice.count({ where: { membershipId: access.membershipId } }),
      ]);
      return { ...this.preferencesView(access, pref, devices, await this.mutedKindsView(tx, access, pref)), ...briefView(pref, branches), ...monthlyView(pref, branches, this.now()) };
    });
  }

  async setPreferences(access: Access, input: PreferencesInput) {
    const choices = input.categories ?? [];
    const known = new Set(CATEGORIES.map((c) => c.code as string));
    const unknown = choices.find((c) => !known.has(c.code));
    if (unknown) throw new BadRequestException(tmsg('Bilinmeyen bildirim kategorisi: {kod}', { kod: unknown.code }));
    const quiet = input.quietHours ? parseQuietHours(input.quietHours) : undefined;
    return this.db.run(access, async (tx) => {
      const key = { accountId_membershipId: { accountId: access.accountId, membershipId: access.membershipId } };
      const previous = await tx.notificationPreference.findUnique({ where: key });
      const branches = await briefBranches(tx, access);
      const brief = input.assistantBrief ? briefUpdate(input.assistantBrief, branches, previous, this.now()) : null;
      const stored = { ...toStored(choices, previous), ...(quiet ?? {}), ...brief, ...(input.assistantMonthly ? monthlyUpdate(input.assistantMonthly, branches, previous, this.now()) : {}) };
      const row = await tx.notificationPreference.upsert({
        where: key,
        create: { accountId: access.accountId, membershipId: access.membershipId, ...stored },
        update: stored,
      });
      const devices = await tx.pushDevice.count({ where: { membershipId: access.membershipId } });
      if ((brief && (brief.assistantBriefBranchId !== previous?.assistantBriefBranchId || [...brief.assistantBriefMoreBranchIds].sort().join() !== [...(previous?.assistantBriefMoreBranchIds ?? [])].sort().join() || brief.assistantBriefRisksOnly !== previous?.assistantBriefRisksOnly))
        || !inAppOn(row, BRIEF_KIND)) {
        await tx.notificationOutbox.deleteMany({ where: { membershipId: access.membershipId, kind: BRIEF_KIND } });
      }
      return { ...this.preferencesView(access, row, devices, await this.mutedKindsView(tx, access, row)), ...briefView(row, branches), ...monthlyView(row, branches, this.now()) };
    });
  }

  /**
   * Bir bildirim türünü sessize alır (`days` null: süresiz) ya da sessizi
   * kaldırır. Sessizdeki tür uygulama içinde oluşturulmaz, telefona ve
   * e-postaya da gitmez. Hesap bildirimleri (davet, abonelik, erişim isteği)
   * sessize alınamaz.
   */
  async setKindMute(access: Access, kind: string, choice: { days: number | null } | 'unmute') {
    if (!KIND_PATTERN.test(kind)) throw new BadRequestException('Geçersiz bildirim türü.');
    if (choice !== 'unmute' && categoryOf(kind) === 'ACCOUNT') {
      throw new BadRequestException('Hesapla ilgili bildirimler sessize alınamaz.');
    }
    return this.db.run(access, async (tx) => {
      const key = { accountId_membershipId: { accountId: access.accountId, membershipId: access.membershipId } };
      const previous = await tx.notificationPreference.findUnique({ where: key });
      const mutedKinds = withKindMute(previous, kind, choice, this.now());
      const row = await tx.notificationPreference.upsert({
        where: key,
        create: { accountId: access.accountId, membershipId: access.membershipId, ...toStored([], null), mutedKinds },
        update: { mutedKinds },
      });
      const devices = await tx.pushDevice.count({ where: { membershipId: access.membershipId } });
      const branches = await briefBranches(tx, access);
      if (kind === BRIEF_KIND && choice !== 'unmute') {
        await tx.notificationOutbox.deleteMany({ where: { membershipId: access.membershipId, kind: BRIEF_KIND } });
      }
      return { ...this.preferencesView(access, row, devices, await this.mutedKindsView(tx, access, row)), ...briefView(row, branches), ...monthlyView(row, branches, this.now()) };
    });
  }

  /** Şu an sessiz olan türler; her türün son bildirim başlığı örnek olarak gösterilir. */
  private async mutedKindsView(tx: Tx, access: Access, pref: StoredPreference | null): Promise<MutedKindView[]> {
    const now = this.now();
    const kinds = Object.entries(mutedKindMap(pref)).filter(([kind]) => kindMuted(pref, kind, now));
    if (!kinds.length) return [];
    const samples = await tx.notification.findMany({
      where: { membershipId: access.membershipId, kind: { in: kinds.map(([k]) => k) } },
      orderBy: { createdAt: 'desc' },
      distinct: ['kind'],
      select: { kind: true, title: true },
    });
    const sampleOf = new Map(samples.filter(s => s.kind !== BRIEF_KIND).map(s => [s.kind, s.title]));
    return kinds
      .map(([kind, until]) => ({ kind, until, sample: sampleOf.get(kind) ?? null }))
      .sort((a, b) => a.kind.localeCompare(b.kind));
  }

  private preferencesView(
    access: Access,
    pref: (StoredPreference & { quietEnabled: boolean; quietStart: number; quietEnd: number; quietTimeZone: string; quietMode: QuietModeCode }) | null,
    devices: number,
    mutedKinds: MutedKindView[] = [],
  ) {
    const pushChannel = this.channels.find((c) => c.name === 'push');
    return {
      categories: CATEGORIES.filter(c => (!c.permission || [c.permission].flat().some(p => access.has(p))) && (c.code !== BRIEF_KIND || access.has('SALES_VIEW'))).map((c) => ({
        code: c.code,
        label: c.label,
        description: c.description,
        locked: !!c.locked,
        inApp: inAppOn(pref, c.code),
        push: pushOn(pref, c.code),
        email: emailOn(pref, c.code),
      })),
      /** Bu kişinin bildirim alacak kayıtlı telefonu sayısı. */
      devices,
      /** Sunucuda telefon bildirimi kanalı açık mı (PUSH_DRIVER seçilmiş mi). */
      pushEnabled: !!pushChannel && pushChannel instanceof PushChannel && pushChannel.sender.driver !== 'none',
      /** Sunucuda e-posta bildirim kanalı açık mı. */
      emailEnabled: this.channels.some((c) => c.name === 'email'),
      quietHours: {
        enabled: pref?.quietEnabled ?? false,
        start: formatHm(pref?.quietStart ?? 1320),
        end: formatHm(pref?.quietEnd ?? 480),
        timeZone: pref?.quietTimeZone ?? DEFAULT_TZ,
        mode: pref?.quietMode ?? 'DIGEST',
      },
      mutedKinds,
    };
  }

  /** Şubenin sessiz saatleri ve (varsa) ciro hedefindeki çalışma saatleri. */
  async getBranchQuietHours(access: Access, branchId: string) {
    return this.db.run(access, async (tx) => {
      const b = await this.quietBranch(tx, access, branchId);
      return branchQuietView(b);
    });
  }

  async setBranchQuietHours(access: Access, branchId: string, input: BranchQuietHoursInput) {
    const start = parseHm(input.start);
    const end = parseHm(input.end);
    if (start === null || end === null) throw new BadRequestException('Saat SS:DD biçiminde olmalı (ör. 23:00).');
    if (!input.useOpenHours && start === end) throw new BadRequestException('Başlangıç ve bitiş saati aynı olamaz.');
    if (!QUIET_MODES.includes(input.mode)) throw new BadRequestException('Kip geçersiz.');
    return this.db.run(access, async (tx) => {
      await this.quietBranch(tx, access, branchId);
      const data = {
        enabled: input.enabled,
        useOpenHours: input.useOpenHours,
        // Çalışma saatleri seçiliyken aynı saat girilebilir; kayıt kuralı için ayrı tutulur.
        start,
        end: start === end ? (end + 60) % 1440 : end,
        mode: input.mode,
        updatedById: access.userId,
      };
      await tx.branchQuietHours.upsert({
        where: { accountId_branchId: { accountId: access.accountId, branchId } },
        create: { accountId: access.accountId, branchId, ...data },
        update: data,
      });
      await audit(tx, access, {
        action: 'branch.quiet_hours_set',
        entityType: 'BRANCH',
        entityId: branchId,
        meta: { enabled: data.enabled, useOpenHours: data.useOpenHours, start: input.start, end: input.end, mode: data.mode },
      });
      return branchQuietView(await this.quietBranch(tx, access, branchId));
    });
  }

  private async quietBranch(tx: Tx, access: Access, branchId: string) {
    const b = await tx.branch.findUnique({
      where: { id: branchId },
      include: {
        business: { select: { timezone: true } },
        quietHours: true,
        salesTarget: { select: { openHour: true, closeHour: true } },
      },
    });
    if (!b || b.archivedAt) throw new NotFoundException('Şube bulunamadı.');
    if (!access.coversBranch('BRANCH_UPDATE', { id: b.id, businessId: b.businessId })) {
      throw new ForbiddenException('Bu şubenin ayarlarını değiştiremezsiniz.');
    }
    return b;
  }

  private async removeTokens(accountId: string, tokens: string[]) {
    await this.db.run({ accountId }, (tx) => tx.pushDevice.deleteMany({ where: { token: { in: tokens } } }));
  }
}

export interface BranchQuietHoursInput {
  enabled: boolean;
  useOpenHours: boolean;
  start: string;
  end: string;
  mode: QuietModeCode;
}

function parseQuietHours(q: QuietHoursInput) {
  const start = parseHm(q.start);
  const end = parseHm(q.end);
  if (start === null || end === null) throw new BadRequestException('Saat SS:DD biçiminde olmalı (ör. 22:00).');
  if (start === end) throw new BadRequestException('Sessiz saatlerin başlangıcı ve bitişi aynı olamaz.');
  if (!isValidTimeZone(q.timeZone)) throw new BadRequestException('Saat dilimi geçersiz.');
  if (!QUIET_MODES.includes(q.mode)) throw new BadRequestException('Kip geçersiz.');
  return { quietEnabled: q.enabled, quietStart: start, quietEnd: end, quietTimeZone: q.timeZone, quietMode: q.mode };
}

function branchQuietView(b: {
  id: string;
  timezone: string | null;
  business: { timezone: string };
  quietHours: { enabled: boolean; useOpenHours: boolean; start: number; end: number; mode: QuietModeCode } | null;
  salesTarget: OpenHours | null;
}) {
  const q = b.quietHours;
  const hours = b.salesTarget;
  const closed = hours ? closedWindow(hours) : null;
  return {
    branchId: b.id,
    timeZone: b.timezone ?? b.business.timezone,
    enabled: q?.enabled ?? false,
    useOpenHours: q?.useOpenHours ?? false,
    start: formatHm(q?.start ?? 1380),
    end: formatHm(q?.end ?? 480),
    mode: q?.mode ?? 'DIGEST',
    /** Ciro hedefinde girilen çalışma saatleri (yoksa null). */
    openHours: hours ? { open: formatHm(hours.openHour * 60), close: formatHm(hours.closeHour * 60), crossesMidnight: hours.closeHour < hours.openHour } : null,
    /** "Çalışma saatleri dışı" seçilince geçerli olacak sessiz aralık. */
    closedWindow: closed ? { start: formatHm(closed.start), end: formatHm(closed.end) } : null,
  };
}
