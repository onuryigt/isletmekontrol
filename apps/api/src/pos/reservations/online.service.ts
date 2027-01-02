/**
 * Misafirin internetten rezervasyon istemesi (docs/sozlesme/rezervasyon.md bölüm 8).
 *
 * İstek `PENDING` açılır ve masa tutmaz; personel onaylayınca kesinleşir. Yanıtlarda masa adı, başka
 * misafir, müşteri kartı ve engel bilgisi yoktur: engelli misafir de aynı yanıtı alır.
 */
import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type PosReservation, type PosReservationPage } from '@prisma/client';
import type { Access } from '../../access/access';
import { audit } from '../../audit/audit';
import { effectiveAccountState } from '../../billing/account-state';
import { addDays, formatHm, localClock, recordedDayShift } from '../../common/clock';
import QRCode from 'qrcode';
import { PrismaService, type Tx } from '../../db/prisma.service';
import { t } from '../../i18n/dictionary';
import { currentLanguage } from '../../i18n/language';
import { tmsg } from '../../i18n/msg';
import { MAIL_SENDER, type MailSender } from '../../mail/mail';
import { branchModuleEnabled } from '../../modules/branch-policy';
import { loadModuleState } from '../../modules/module-state';
import { membersCoveringBranch } from '../../notifications/recipients';
import { NotificationsService } from '../../notifications/notifications.service';
import { loadHolidayCalendar } from '../../settings/holiday-calendar';
import { type HolidayCalendar, resolveDay } from '../../settings/holiday-hours';
import { defaultWeek } from '../../settings/working-hours';
import { PosEventsService } from '../events.service';
import { guestByPhone } from './guests';
import { holdsIn, suggestTables } from './holds';
import type { CartLineDto } from '../delivery/delivery.dto';
import { pageToken, pageUrl, queueUrl, readPage, readRequest, requestToken, requestUrl } from './online-links';
import { slotMinutes } from './online-slots';
import { canMail, reservationIcs, sealEmail, stateKey, type Visit } from './reservation-mail';
import type { ChangeRequestDto, OnlineRequestDto, OnlineSlotsDto, ReservationPageDto, ReviewDto, QueueRequestDto } from './reservations.dto';
import { type Desk, durationOf, ReservationsService, waited } from './reservations.service';
import { PreorderService, preorderItems } from './preorder';
import { canReview, reviewOf } from './review';
import { businessDayOf, dayRange, OCCUPIED_WARNING, plus, startOf } from './time';

type Rules = Pick<PosReservationPage, 'enabled' | 'stepMinutes' | 'noticeMinutes' | 'daysAhead' | 'maxParty' | 'durationMinutes' | 'lastMinutes' | 'phone' | 'note' | 'queue' | 'preorder' | 'version'>;
const DEFAULTS: Rules = { enabled: false, stepMinutes: 30, noticeMinutes: 60, daysAhead: 30, maxParty: 8, durationMinutes: 120, lastMinutes: 60, phone: null, note: null, queue: false, preorder: false, version: 0 };
/** Aynı telefonun onay bekleyen isteği ve şubenin bekleyen bütün internet istekleri: liste kötüye kullanımla dolmasın. */
const PER_PHONE = 3;
const PER_BRANCH = 100;
/** Masasız ya da az sonrasına onaylanan sıradaki misafir bu kadar dakika boyunca hâlâ kapıda sayılır. */
const AT_DOOR = 15;
/** Gün dönüşü seçilmemiş şubede gece yarısından önce sıraya giren bu kadar saat daha sırada kalır. */
const PAST_MIDNIGHT_HOURS = 6;
const GUEST = 'Misafir (internet)';

const queueClosed = () => new ForbiddenException({ statusCode: 403, code: 'RESERVATION_QUEUE_CLOSED', message: tmsg('Karekodla sıraya girme şu an kapalı. Lütfen görevliye söyleyin.') });
const conflict = (code: string, message: string) => new ConflictException({ statusCode: 409, code, message });
const closed = () => new ForbiddenException({ statusCode: 403, code: 'RESERVATION_PAGE_CLOSED', message: tmsg('İnternetten rezervasyon şu an kapalı. Lütfen işletmeyi arayın.') });
const rulesOf = ({ enabled, stepMinutes, noticeMinutes, daysAhead, maxParty, durationMinutes, lastMinutes, phone, note, queue, preorder, version }: Rules): Rules =>
  ({ enabled, stepMinutes, noticeMinutes, daysAhead, maxParty, durationMinutes, lastMinutes, phone, note, queue, preorder, version });

const placeOf = (x: Pick<Shop, 'businessName' | 'branchName'>) => (x.branchName !== x.businessName ? `${x.businessName} · ${x.branchName}` : x.businessName);

interface Shop {
  desk: Desk;
  rules: Rules;
  businessName: string;
  branchName: string;
  address: string | null;
}

@Injectable()
export class OnlineReservationsService {
  constructor(private readonly db: PrismaService, private readonly reservations: ReservationsService, private readonly notifications: NotificationsService, private readonly events: PosEventsService, @Inject(MAIL_SENDER) private readonly mail: MailSender, private readonly preorders: PreorderService) {}

  // --- panel ---
  private async view(tx: Tx, access: Access, s: Desk) {
    const row = await tx.posReservationPage.findUnique({ where: { branchId: s.branchId } });
    return {
      ...rulesOf(row ?? DEFAULTS), url: pageUrl(s.accountId, s.branchId), queueUrl: queueUrl(s.accountId, s.branchId), queueQr: await QRCode.toDataURL(queueUrl(s.accountId, s.branchId), { margin: 2, width: 640 }), updatedAt: row?.updatedAt ?? null, updatedByName: row?.updatedByName ?? null,
      /** Masa yoksa misafire saat önerilemez. */
      tables: await tx.posTable.count({ where: { branchId: s.branchId, archivedAt: null, area: { archivedAt: null } } }),
      /** Ön sipariş QR menüden seçilir: menü yayında değilse misafire sorulmaz. */
      preorderReady: await this.preorders.ready(tx, s),
      canEdit: access.coversBranch('POS_MANAGE', { id: s.branchId, businessId: s.businessId }),
    };
  }
  settings(access: Access, branchId: string) {
    return this.reservations.panel(access, branchId, (tx, s) => this.view(tx, access, s));
  }
  save(access: Access, branchId: string, dto: ReservationPageDto) {
    return this.reservations.panel(access, branchId, async (tx, s) => {
      const { version, note, phone, ...rules } = dto;
      const data = { ...rules, phone: phone || null, note: note || null, updatedByName: s.name };
      // Eldeki sürüm eskiyse hiçbir satır yazılmaz.
      const { count } = version
        ? await tx.posReservationPage.updateMany({ where: { branchId, version }, data: { ...data, version: { increment: 1 } } })
        : await tx.posReservationPage.createMany({ data: [{ ...data, branchId, accountId: s.accountId }], skipDuplicates: true });
      if (!count) throw conflict('RESERVATION_PAGE_CHANGED', tmsg('Ayarlar bu arada değişti. Sayfayı yenileyip yeniden deneyin.'));
      await audit(tx, { accountId: s.accountId, userId: s.userId }, { action: 'pos.reservation_page_updated', entityType: 'Branch', entityId: branchId, meta: { enabled: dto.enabled } });
      return this.view(tx, access, s);
    }, { permission: 'POS_MANAGE' });
  }

  // --- misafir ---
  private async shop(tx: Tx, accountId: string, branchId: string): Promise<Shop> {
    const b = await tx.branch.findFirst({ where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } }, include: { business: { select: { name: true, timezone: true } }, salesTarget: { select: { openHour: true, closeHour: true } }, posReservationPage: true } });
    if (!b) throw closed();
    return {
      desk: { accountId, branchId, businessId: b.businessId, timezone: b.timezone ?? b.business.timezone ?? 'Europe/Istanbul', dayShift: recordedDayShift(b.dayCutoffHour, b.salesTarget), userId: null, name: GUEST, history: false, online: true },
      rules: rulesOf(b.posReservationPage ?? DEFAULTS), businessName: b.business.name, branchName: b.name, address: b.address,
    };
  }
  /** Sayfa açık mı: ayar, modül, şube kuralı ve abonelik. */
  private async openShop(tx: Tx, accountId: string, branchId: string): Promise<Shop> {
    const s = await this.shop(tx, accountId, branchId);
    if (!await this.isOpen(tx, s)) throw closed();
    return s;
  }
  private async isOpen(tx: Tx, { rules, desk: { accountId, branchId } }: Shop): Promise<boolean> {
    return rules.enabled && this.active(tx, accountId, branchId);
  }
  private async active(tx: Tx, accountId: string, branchId: string): Promise<boolean> {
    const account = await tx.account.findUnique({ where: { id: accountId } });
    const { active } = await loadModuleState(tx, accountId);
    return !!account && ['ACTIVE', 'TRIAL'].includes(effectiveAccountState(account, new Date()).status) && active.includes('RESERVATION') && branchModuleEnabled(tx, accountId, branchId, 'RESERVATION');
  }
  private onPage<T>(token: string, fn: (tx: Tx, s: Shop) => Promise<T>) {
    const { accountId, branchId } = readPage(token);
    return this.db.run({ accountId }, async (tx) => fn(tx, await this.openShop(tx, accountId, branchId)), { timeoutMs: 20_000 });
  }
  private async calendar(tx: Tx, s: Desk, from: string, to: string): Promise<HolidayCalendar> {
    const cal = await loadHolidayCalendar(tx, { id: s.branchId, businessId: s.businessId }, from, to);
    if (cal.week.length) return cal;
    return { ...cal, week: defaultWeek(await tx.branchSalesTarget.findFirst({ where: { branchId: s.branchId }, select: { openHour: true, closeHour: true } })) };
  }

  page(token: string) {
    return this.onPage(token, async (tx, { desk, rules, businessName, branchName, address }) => {
      const today = localClock(new Date(), desk.timezone).day;
      const lastDay = addDays(today, rules.daysAhead);
      const cal = await this.calendar(tx, desk, addDays(today, -1), lastDay);
      const closedDays: string[] = [];
      for (let day = today; day <= lastDay; day = addDays(day, 1)) {
        if (!slotMinutes(resolveDay(day, cal), resolveDay(addDays(day, -1), cal), rules.stepMinutes, rules.lastMinutes).length) closedDays.push(day);
      }
      return { businessName, branchName, phone: rules.phone, address, timezone: desk.timezone, today, lastDay, closedDays, maxParty: rules.maxParty, note: rules.note, ...(canMail(this.mail) ? { acceptsEmail: true } : {}) };
    });
  }

  /** Değiştirilen kaydın süresi: personelin verdiği uzun süre, sayfanın süresine kısalmaz. */
  private minutesOf({ rules }: Shop, r: PosReservation) { return Math.max(rules.durationMinutes, durationOf(r)); }

  /**
   * Günün, bu kişi sayısına masa bulunabilen saatleri. `own`: değiştirilen rezervasyon; kendi masası boş sayılır,
   * saat onun süresiyle aranır. Kendi saati sayfanın aralığına uymasa da listededir; kalabalık artmıyorsa hep durur.
   */
  private async times(tx: Tx, shop: Shop, day: string, partySize: number, own?: PosReservation): Promise<string[]> {
    const { desk: s, rules } = shop;
    if (partySize > rules.maxParty) throw new BadRequestException({ statusCode: 400, code: 'RESERVATION_PARTY_TOO_BIG', message: tmsg('İnternetten en çok {n} kişilik rezervasyon alınır. Daha kalabalıksanız işletmeyi arayın.', { n: rules.maxParty }) });
    const mine = own && localClock(own.startsAt, s.timezone);
    const kept = mine?.day === day ? { time: formatHm(mine.minute), at: own!.startsAt } : null;
    const sure = kept && partySize <= own!.partySize ? kept.time : null;
    const found = await this.freeTimes(tx, shop, day, partySize, own, kept);
    return sure && !found.includes(sure) ? [...found, sure].sort() : found;
  }
  private async freeTimes(tx: Tx, shop: Shop, day: string, partySize: number, own: PosReservation | undefined, kept: { time: string; at: Date } | null): Promise<string[]> {
    const { desk: s, rules } = shop;
    const minutes = own ? this.minutesOf(shop, own) : rules.durationMinutes;
    const now = new Date();
    const today = localClock(now, s.timezone).day;
    // Geçersiz gün de (2027-02-31) burada elenir.
    if (!startOf(day, '12:00', s.timezone) || day < today || day > addDays(today, rules.daysAhead)) return [];
    const cal = await this.calendar(tx, s, addDays(day, -1), day);
    const earliest = plus(now, rules.noticeMinutes);
    const starts = slotMinutes(resolveDay(day, cal), resolveDay(addDays(day, -1), cal), rules.stepMinutes, rules.lastMinutes)
      .flatMap((m) => { const at = startOf(day, formatHm(m), s.timezone); return at && at >= earliest ? [{ time: formatHm(m), at }] : []; });
    if (kept && kept.at >= earliest && !starts.some((x) => x.time === kept.time)) starts.push(kept);
    if (!starts.length) return [];
    starts.sort((a, b) => a.at.getTime() - b.at.getTime());
    const tables = await tx.posTable.findMany({ where: { branchId: s.branchId, archivedAt: null, area: { archivedAt: null } }, select: { id: true, areaId: true, seats: true, x: true, y: true } });
    const holds = await holdsIn(tx, s, starts[0].at, plus(starts[starts.length - 1].at, minutes), { id: own?.id });
    const occupied = new Set((await tx.posTicket.findMany({ where: { branchId: s.branchId, status: 'OPEN', tableId: { not: null } }, select: { tableId: true } })).map((x) => x.tableId!));
    const soon = plus(now, OCCUPIED_WARNING);
    return starts.filter(({ at }) => {
      const end = plus(at, minutes);
      const overlapping = holds.filter((h) => h.startsAt < end && h.endsAt > at);
      const held = new Set(overlapping.flatMap((h) => h.tableIds));
      let free = tables.filter((x) => !held.has(x.id) && !(at <= soon && occupied.has(x.id)));
      // Masası seçilmeden onaylanan rezervasyon da yer ister: önerilecek masalar onun için ayrılmış sayılır, kalabalık önce.
      for (const h of overlapping.filter((x) => x.status === 'CONFIRMED' && !x.tableIds.length).sort((a, b) => b.partySize - a.partySize)) {
        const taken = suggestTables(free, h.partySize);
        free = free.filter((x) => !taken.includes(x.id));
      }
      return suggestTables(free, partySize).length > 0;
    }).map((x) => x.time);
  }
  slots(token: string, dto: OnlineSlotsDto) {
    return this.onPage(token, async (tx, shop) => ({ day: dto.day, times: await this.times(tx, shop, dto.day, dto.partySize) }));
  }

  slotsFor(ref: string, dto: OnlineSlotsDto) {
    return this.onRequest(ref, async (tx, shop, id) => {
      if (!(await this.own(tx, shop, id)).canChange) throw this.fixed();
      return { day: dto.day, times: await this.times(tx, shop, dto.day, dto.partySize, await tx.posReservation.findUniqueOrThrow({ where: { id } })) };
    });
  }
  private fixed() { return conflict('RESERVATION_STATE', tmsg('Bu rezervasyon artık buradan değiştirilemez. Lütfen işletmeyi arayın.')); }

  /**
   * Misafir gününü, saatini ya da kişi sayısını değiştirir. Aynı saatte daha az kişi onayı bozmaz; öteki
   * değişiklik yeniden onay bekler. Aynı istek yeniden gelirse kayıt zaten öyledir, bir şey yazılmaz.
   */
  async change(ref: string, dto: ChangeRequestDto) {
    const { view, branchId } = await this.onRequest(ref, async (tx, shop, id) => {
      const s = shop.desk;
      await this.queue(tx, s);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_reservations WHERE account_id = ${s.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const before = await this.own(tx, shop, id);
      const sameTime = before.day === dto.day && before.time === dto.time;
      if (!before.canChange) throw this.fixed();
      if (sameTime && before.partySize === dto.partySize) return { view: before, branchId: null };
      const row = await tx.posReservation.findUniqueOrThrow({ where: { id } });
      const { version, name } = row;
      const key = { clientRequestId: randomUUID(), version };
      if (sameTime && dto.partySize < before.partySize) await this.reservations.update(tx, s, id, { ...key, partySize: dto.partySize });
      else {
        if (!(await this.times(tx, shop, dto.day, dto.partySize, row)).includes(dto.time)) throw conflict('RESERVATION_SLOT_TAKEN', tmsg('Bu saat artık uygun değil. Başka bir saat seçin.'));
        await this.reservations.askAgain(tx, s, id, { ...key, ...dto, durationMinutes: this.minutesOf(shop, row) });
        // Eski onayın haberi geçersiz: eski saatine dönüp yeniden onaylanan misafire de haber gider.
        await tx.posReservationMail.updateMany({ where: { reservationId: id }, data: { sentKey: null } });
      }
      await this.tell(tx, shop, 'RESERVATION_GUEST_CHANGED', { ...dto, name });
      return { view: await this.own(tx, shop, id), branchId: s.branchId };
    });
    if (branchId) this.events.publish(branchId, { type: 'floor' });
    return view;
  }
  /** Şubenin internet istekleri sırayla yazılır: sınırlar aynı anda gelen isteklerde de tutar. */
  private queue(tx: Tx, s: Desk) {
    return tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`pos-reservation-online:${s.branchId}`}, 0))`);
  }

  async ask(token: string, { email, ...dto }: OnlineRequestDto) {
    const { view, branchId } = await this.onPage(token, async (tx, shop) => {
      const s = shop.desk;
      await this.queue(tx, s);
      const seen = await tx.posReservation.findFirst({ where: { requestId: dto.clientRequestId, branchId: s.branchId, online: true }, select: { id: true } });
      if (seen) return { view: await this.own(tx, shop, seen.id), branchId: s.branchId };
      const waiting = { branchId: s.branchId, status: 'PENDING', online: true, endsAt: { gt: new Date() } };
      const guest = await guestByPhone(tx, s, dto.phone);
      if ((guest && await tx.posReservation.count({ where: { ...waiting, customerId: guest.id } }) >= PER_PHONE) || await tx.posReservation.count({ where: waiting }) >= PER_BRANCH) {
        throw conflict('RESERVATION_TOO_MANY', tmsg('Onay bekleyen çok sayıda istek var. Yanıtı bekleyin ya da işletmeyi arayın.'));
      }
      if (!(await this.times(tx, shop, dto.day, dto.partySize)).includes(dto.time)) throw conflict('RESERVATION_SLOT_TAKEN', tmsg('Bu saat artık uygun değil. Başka bir saat seçin.'));
      const { id } = await this.reservations.create(tx, s, { ...dto, status: 'PENDING', durationMinutes: shop.rules.durationMinutes });
      if (email && canMail(this.mail)) await tx.posReservationMail.create({ data: { reservationId: id, accountId: s.accountId, emailCipher: sealEmail(id, email), lang: currentLanguage() } });
      await this.tell(tx, shop, 'RESERVATION_REQUEST', dto);
      return { view: await this.own(tx, shop, id), branchId: s.branchId };
    });
    this.events.publish(branchId, { type: 'floor' });
    return view;
  }

  // --- kapıdaki misafirin sırası ---
  private onQueue<T>(token: string, fn: (tx: Tx, s: Shop) => Promise<T>) {
    const { accountId, branchId } = readPage(token);
    return this.db.run({ accountId }, async (tx) => {
      const shop = await this.shop(tx, accountId, branchId);
      if (!shop.rules.queue || !await this.active(tx, accountId, branchId)) throw queueClosed();
      return fn(tx, shop);
    }, { timeoutMs: 20_000 });
  }
  /** Bugünün bekleme listesi; önceki günden kalan kayıt sayılmaz. */
  private today(s: Desk) {
    const now = new Date();
    const { from: opened, to } = dayRange(businessDayOf(now, s.timezone, s.dayShift), s.timezone, s.dayShift);
    const night = plus(now, -PAST_MIDNIGHT_HOURS * 60);
    const from = !s.dayShift && night < opened ? night : opened;
    return { branchId: s.branchId, status: 'WAITING', startsAt: { gte: from, lt: to } };
  }
  queuePage(token: string) {
    return this.onQueue(token, async (tx, { desk, rules, businessName, branchName }) => ({ businessName, branchName, phone: rules.phone, maxParty: rules.maxParty, waiting: await tx.posReservation.count({ where: this.today(desk) }) }));
  }
  /** Misafir bekleme listesinin sonuna yazılır. Aynı telefon sırada bir kez durur; bağlantısı başkasına söylenmez. */
  async join(token: string, dto: QueueRequestDto) {
    const { view, branchId } = await this.onQueue(token, async (tx, shop) => {
      const s = shop.desk;
      await this.queue(tx, s);
      const seen = await tx.posReservation.findFirst({ where: { requestId: dto.clientRequestId, branchId: s.branchId, online: true, queued: true }, select: { id: true } });
      if (seen) return { view: await this.own(tx, shop, seen.id), branchId: null };
      if (dto.partySize > shop.rules.maxParty) throw new BadRequestException({ statusCode: 400, code: 'RESERVATION_PARTY_TOO_BIG', message: tmsg('Karekodla en çok {n} kişi sıraya girer. Daha kalabalıksanız görevliye söyleyin.', { n: shop.rules.maxParty }) });
      const waiting = this.today(s);
      const guest = await guestByPhone(tx, s, dto.phone);
      const now = new Date();
      // Masası verilen ama henüz oturmayan misafir de sıradadır.
      const held = { branchId: s.branchId, queued: true, status: 'CONFIRMED', startsAt: { gte: waiting.startsAt.gte, lte: plus(now, AT_DOOR) }, endsAt: { gt: now } };
      if (guest && await tx.posReservation.count({ where: { customerId: guest.id, OR: [waiting, held] } })) throw conflict('RESERVATION_ALREADY_WAITING', tmsg('Bu telefonla zaten sıradasınız. Sayfanızı kapattıysanız görevliden bağlantınızı isteyin.'));
      if (await tx.posReservation.count({ where: waiting }) >= PER_BRANCH) throw conflict('RESERVATION_TOO_MANY', tmsg('Sıra çok kalabalık. Lütfen görevliye söyleyin.'));
      const { id } = await this.reservations.create(tx, s, { ...dto, status: 'WAITING' });
      return { view: await this.own(tx, shop, id), branchId: s.branchId };
    });
    if (branchId) this.events.publish(branchId, { type: 'floor' });
    return view;
  }

  /** Telefon bildirime yazılmaz: bildirim kilitli ekranda da görünür. */
  private async tell(tx: Tx, { desk: s, branchName }: Shop, kind: 'RESERVATION_REQUEST' | 'RESERVATION_GUEST_CANCELLED' | 'RESERVATION_GUEST_CHANGED', r: { day: string; time: string; partySize: number; name: string }) {
    const [y, m, d] = r.day.split('-');
    await this.notifications.notifyLocalized(tx, s.accountId, {
      kind, entityType: 'BRANCH', entityId: s.branchId, branchId: s.branchId, link: `/panel/satis-ekrani/rezervasyonlar?sube=${s.branchId}`,
      title: (lang) => (kind === 'RESERVATION_REQUEST' ? t(lang, 'Yeni rezervasyon isteği: {şube}', { şube: branchName }) : kind === 'RESERVATION_GUEST_CHANGED' ? t(lang, 'Misafir rezervasyonunu değiştirdi: {şube}', { şube: branchName }) : t(lang, 'Misafir rezervasyonunu iptal etti: {şube}', { şube: branchName })),
      body: (lang) => t(lang, '{ad}, {gün} {saat}, {n} kişi', { ad: r.name, gün: `${d}.${m}.${y}`, saat: r.time, n: r.partySize }),
      recipients: await membersCoveringBranch(tx, s.accountId, 'POS_RESERVATION', { id: s.branchId, businessId: s.businessId }),
    });
  }

  /**
   * Bekleme listesindeki misafirin sırası: önünde kaç kayıt var. Masa verilip boşalınca sıranın yerine masanın adı gelir.
   * Süre tahmini yapılmaz, başkasının adı ve kişi sayısı söylenmez. Önceki günden kalan kayıt kapanmış sayılır.
   */
  private async line(tx: Tx, s: Desk, r: PosReservation & { tables: { tableId: string; table: { name: string; archivedAt: Date | null } }[] }): Promise<{ live: boolean; over: boolean; shown: { queue?: { ahead: number }; tableReady?: { name: string }; tablePending?: true } }> {
    const none = { live: false, over: false, shown: {} };
    if (!waited(r) || !['WAITING', 'CONFIRMED'].includes(r.status)) return none;
    const now = new Date();
    if (r.status === 'WAITING') {
      const today = this.today(s);
      if (r.startsAt < today.startsAt.gte) return { ...none, over: true };
      const ahead = await tx.posReservation.count({ where: { ...today, OR: [{ createdAt: { lt: r.createdAt } }, { createdAt: r.createdAt, id: { lt: r.id } }] } });
      return { live: true, over: false, shown: { queue: { ahead } } };
    }
    if (r.startsAt > plus(now, AT_DOOR) || r.endsAt <= now) return none;
    const tables = r.tables.filter((x) => !x.table.archivedAt);
    // Masa seçilmemişse ya da üstünde açık adisyon varsa misafir masaya çağrılmaz.
    const busy = r.startsAt > now || !tables.length || await tx.posTicket.count({ where: { branchId: s.branchId, status: 'OPEN', tableId: { in: tables.map((x) => x.tableId) } } });
    return { live: true, over: false, shown: busy ? { tablePending: true } : { tableReady: { name: tables.map((x) => x.table.name).join(' + ') } } };
  }

  /** Misafirin kendi isteği. Gelmedi işareti ve kapanış nedeni söylenmez. */
  private async own(tx: Tx, shop: Shop, id: string) {
    const { desk: s, rules, businessName, branchName } = shop;
    const r = await tx.posReservation.findUniqueOrThrow({ where: { id }, include: { mail: { select: { reservationId: true } }, tables: { orderBy: { sortOrder: 'asc' }, select: { tableId: true, table: { select: { name: true, archivedAt: true } } } } } });
    const line = await this.line(tx, s, r);
    const at = localClock(r.startsAt, s.timezone);
    const status = r.status === 'NO_SHOW' || line.over ? 'CLOSED' : r.status === 'WAITING' ? 'PENDING' : r.status;
    const ahead = r.startsAt > new Date();
    return { ref: requestToken(s.accountId, id), status, day: at.day, time: formatHm(at.minute), partySize: r.partySize, businessName, branchName, phone: rules.phone,
      canCancel: ['PENDING', 'WAITING', 'CONFIRMED'].includes(r.status) && (ahead || line.live),
      ...line.shown,
      /** Gün, saat ya da kişi sayısı buradan değişir; `page` boş günleri veren sayfadır. */
      ...(['PENDING', 'CONFIRMED'].includes(r.status) && ahead && await this.isOpen(tx, shop) ? { canChange: true, page: pageToken(s.accountId, s.branchId) } : { canChange: false }),
      ...(await this.canPreorder(tx, shop, r, line.live) ? { preorder: preorderItems(r) } : {}),
      emailUpdates: !!r.mail && canMail(this.mail),
      canReview: canReview(r), review: r.reviewStars ? { stars: r.reviewStars, comment: r.reviewComment } : null };
  }
  /** Oturana kadar değiştirilir; saati geçen rezervasyonda masada verilir. */
  private async canPreorder(tx: Tx, { rules, desk }: Shop, r: PosReservation, waiting: boolean): Promise<boolean> {
    return rules.preorder && ['PENDING', 'WAITING', 'CONFIRMED'].includes(r.status) && (r.startsAt > new Date() || waiting)
      && await this.active(tx, desk.accountId, desk.branchId) && this.preorders.ready(tx, desk);
  }
  private onPreorder<T>(ref: string, fn: (tx: Tx, shop: Shop, r: PosReservation) => Promise<T>, lock = false) {
    return this.onRequest(ref, async (tx, shop, id) => {
      if (lock) await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_reservations WHERE account_id = ${shop.desk.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const r = await tx.posReservation.findUniqueOrThrow({ where: { id }, include: { tables: { select: { tableId: true, table: { select: { name: true, archivedAt: true } } } } } });
      const { live } = await this.line(tx, shop.desk, r);
      if (!await this.canPreorder(tx, shop, r, live)) {
        if (['PENDING', 'WAITING', 'CONFIRMED'].includes(r.status) && (r.startsAt > new Date() || live)) throw new ForbiddenException({ statusCode: 403, code: 'RESERVATION_PREORDER_CLOSED', message: tmsg('Yemek önceden seçilemiyor. Siparişinizi masada verirsiniz.') });
        throw this.fixed();
      }
      return fn(tx, shop, r);
    });
  }
  async preorderMenu(ref: string) {
    const { s, r } = await this.onPreorder(ref, async (_tx, shop, row) => ({ s: shop.desk, r: row }));
    return this.preorders.menu(s, r);
  }
  preorderQuote(ref: string, lines: CartLineDto[]) {
    return this.onPreorder(ref, (tx, { desk }, r) => this.preorders.quote(tx, desk, r, lines));
  }
  async preorderSave(ref: string, lines: CartLineDto[]) {
    const { view, branchId } = await this.onPreorder(ref, async (tx, shop, r) => {
      await this.preorders.save(tx, shop.desk, r, lines);
      return { view: await this.own(tx, shop, r.id), branchId: shop.desk.branchId };
    }, true);
    this.events.publish(branchId, { type: 'floor' });
    return view;
  }
  private onRequest<T>(ref: string, fn: (tx: Tx, shop: Shop, id: string) => Promise<T>) {
    const { accountId, reservationId } = readRequest(ref);
    return this.db.run({ accountId }, async (tx) => {
      const row = await tx.posReservation.findFirst({ where: { id: reservationId }, select: { branchId: true } });
      if (!row) throw new NotFoundException({ statusCode: 404, code: 'RESERVATION_NOT_FOUND', message: tmsg('Rezervasyon bulunamadı.') });
      return fn(tx, await this.shop(tx, accountId, row.branchId), reservationId);
    }, { timeoutMs: 20_000 });
  }
  /** Bir kez yazılır. Aynı istek yeniden gelirse kayıtlı yorum döner, başka puan onu değiştirmez. */
  async review(ref: string, dto: ReviewDto) {
    const { view, branchId } = await this.onRequest(ref, async (tx, shop, id) => {
      const s = shop.desk, now = new Date(), comment = dto.comment || null;
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_reservations WHERE account_id = ${s.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const r = await tx.posReservation.findUniqueOrThrow({ where: { id } });
      const old = reviewOf(r);
      if (old) {
        if (old.stars !== dto.stars || old.comment !== comment) throw conflict('RESERVATION_REVIEWED', tmsg('Bu ziyaret için yorumunuz zaten alındı.'));
        return { view: await this.own(tx, shop, id), branchId: null };
      }
      if (!canReview(r, now)) throw conflict('RESERVATION_REVIEW_CLOSED', tmsg('Bu rezervasyon için yorum alınmıyor.'));
      await tx.posReservation.update({ where: { id }, data: { reviewStars: dto.stars, reviewComment: comment, reviewedAt: now } });
      const at = localClock(r.startsAt, s.timezone);
      await this.tellReview(tx, shop, { day: at.day, name: r.name, stars: dto.stars });
      return { view: await this.own(tx, shop, id), branchId: s.branchId };
    });
    if (branchId) this.events.publish(branchId, { type: 'floor' });
    return view;
  }
  /** Yorumun metni bildirime yazılmaz: bildirim kilitli ekranda da görünür. */
  private async tellReview(tx: Tx, { desk: s, branchName }: Shop, r: { day: string; name: string; stars: number }) {
    const [y, m, d] = r.day.split('-');
    await this.notifications.notifyLocalized(tx, s.accountId, {
      kind: 'RESERVATION_REVIEW', entityType: 'BRANCH', entityId: s.branchId, branchId: s.branchId, link: `/panel/satis-ekrani/rezervasyonlar?sube=${s.branchId}`,
      title: (lang) => t(lang, 'Rezervasyon misafiri puan verdi: {şube}', { şube: branchName }),
      body: (lang) => t(lang, '{ad}, {gün}: 5 üzerinden {puan}', { ad: r.name, gün: `${d}.${m}.${y}`, puan: r.stars }),
      recipients: await membersCoveringBranch(tx, s.accountId, 'POS_RESERVATION', { id: s.branchId, businessId: s.businessId }),
    });
  }
  /** E-postanın ve takvim dosyasının bilgisi. Şube arşivlendiyse `null`. */
  async visit(tx: Tx, accountId: string, r: PosReservation): Promise<Visit | null> {
    const shop = await this.shop(tx, accountId, r.branchId).catch((e) => { if (e instanceof ForbiddenException) return null; throw e; });
    return shop && {
      id: r.id, version: r.version, place: placeOf(shop), address: shop.address, phone: shop.rules.phone, timezone: shop.desk.timezone,
      startsAt: r.startsAt, endsAt: r.endsAt, partySize: r.partySize, url: requestUrl(accountId, r.id), pageUrl: pageUrl(accountId, r.branchId),
    };
  }
  /** Onaylanan rezervasyonun takvim dosyası. */
  calendarFile(ref: string): Promise<string> {
    return this.onRequest(ref, async (tx, { desk: s }, id) => {
      const r = await tx.posReservation.findUniqueOrThrow({ where: { id } });
      const visit = r.status === 'CONFIRMED' ? await this.visit(tx, s.accountId, r) : null;
      if (!visit) throw conflict('RESERVATION_STATE', tmsg('Takvim dosyası rezervasyon onaylanınca iner.'));
      return reservationIcs(visit, new Date(), currentLanguage());
    });
  }
  mine(ref: string) {
    return this.onRequest(ref, (tx, shop, id) => this.own(tx, shop, id));
  }
  async cancel(ref: string) {
    const { view, branchId } = await this.onRequest(ref, async (tx, shop, id) => {
      const s = shop.desk;
      await tx.$queryRaw(Prisma.sql`SELECT id FROM pos_reservations WHERE account_id = ${s.accountId}::uuid AND id = ${id}::uuid FOR UPDATE`);
      const before = await this.own(tx, shop, id);
      if (before.status === 'CANCELLED') return { view: before, branchId: null };
      if (!before.canCancel) throw conflict('RESERVATION_STATE', tmsg('Bu rezervasyon artık buradan iptal edilemez. Lütfen işletmeyi arayın.'));
      const row = await tx.posReservation.findUniqueOrThrow({ where: { id } });
      const { version, name } = row;
      await this.reservations.close(tx, s, id, { clientRequestId: randomUUID(), version }, 'CANCELLED');
      // Kendi iptali misafire ayrıca haber verilmez.
      const after = await tx.posReservation.findUniqueOrThrow({ where: { id } });
      await tx.posReservationMail.updateMany({ where: { reservationId: id }, data: { sentKey: stateKey(after) } });
      await this.tell(tx, shop, 'RESERVATION_GUEST_CANCELLED', { ...before, name });
      return { view: await this.own(tx, shop, id), branchId: s.branchId };
    });
    if (branchId) this.events.publish(branchId, { type: 'floor' });
    return view;
  }
}
