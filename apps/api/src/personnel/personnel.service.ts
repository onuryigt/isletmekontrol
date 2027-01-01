/**
 * Personel kartı (39. aşama): kişi listesi (arama, rol ve şube süzgeci,
 * çalışanlar / ayrılanlar), kartın hesap bölümü (işe giriş, kıdem, mesai
 * aktif anahtarı), işten çıkış ve yeniden işe alma, özlük bilgileri ve
 * fotoğraf.
 *
 * İşten çıkış, var olan pasifleştirme üzerine kurulur: üyelik DISABLED
 * olur (giriş kapanır, bildirim almaz), ayrılış tarihi ve nedeni yazılır.
 * Satış ekranı PIN'i ve kasa oturumları silinir; yeniden işe alınana yeni PIN
 * verilir. Kişi silinmez: geçmiş vardiyaları, puantajı ve raporlardaki yeri kalır.
 */
import { t } from '../i18n/dictionary';
import { requestLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

import { Access } from '../access/access';
import { assertMayChange, personChanges } from '../access/person-rights';
import { audit } from '../audit/audit';
import { PrismaService, Tx } from '../db/prisma.service';
import { lockRow } from '../db/row-lock';
import { loginTypeOf } from '../members/login-type';
import { assertMemberVersion } from '../members/member-version';
import { revokePhoneLinks } from '../members/revoke-phone-links';
import { assertTillRoom } from '../members/till-rules';
import { lockCourierShifts, openCourierShifts, settleCourierShifts } from '../pos/delivery/courier-guard';
import { membersWithAccess } from '../pos/members';
import { lockAccountPins, removeStaffPin } from '../pos/pin-assign';
import { WITH_PIN } from '../pos/pin';
import { runPinTx } from '../pos/pin-queue';
import { pinRight } from '../pos/pin-rights';
import { dayStartIn } from '../reports/period';
import { detectImage } from '../workforce/task-photo-storage';
import { dayIn } from '../workforce/dates';
import { activeBranches } from '../workforce/workplace';
import { documentSummaries, emptySummary } from './document-summary';
import { maskIban, maskTail, sealField, tryOpenField } from './field-crypto';
import { managedRegions } from '../network/region-access';
import { assertHireDay, covers, coversWhole, DEFAULT_TZ, loadPerson, matchesQuery, PERSON_INCLUDE, personCtx, PersonCtx, PersonRow, personRights, personState, personView, todayDay } from './person';
import { DepartureDto, EmploymentDto, PeopleQueryDto, RehireDto } from './personnel.dto';
import { maxPersonnelFileBytes, PersonnelFileStorage, UploadedFile } from './personnel-file-storage';
import { parseProfileInput, PLAIN_FIELDS, plainToData, ProfileInputDto, SENSITIVE_COLUMN, SENSITIVE_FIELDS, SensitiveField, SensitiveValues } from './profile-fields';
import { ageOn, dayDate, isoDay, isRealDay } from './validators';

const DAY_MS = 86_400_000;

type ProfileRow = NonNullable<Awaited<ReturnType<Tx['memberProfile']['findUnique']>>>;

/** Hassas alanın yanıttaki hali: değer yalnızca açıkça istenince ve yetki varsa gelir. */
export interface SensitiveView {
  set: boolean;
  masked: string | null;
  value?: string | null;
}

export function sensitiveViews(accountId: string, membershipId: string, profile: ProfileRow | null, reveal: boolean): Record<SensitiveField, SensitiveView> {
  const out = {} as Record<SensitiveField, SensitiveView>;
  for (const f of SENSITIVE_FIELDS) {
    const sealed = profile?.[SENSITIVE_COLUMN[f]] ?? null;
    const plain = tryOpenField({ accountId, ownerId: membershipId, field: f }, sealed);
    out[f] = {
      set: !!sealed,
      masked: !sealed ? null : plain === null ? '••••' : f === 'iban' ? maskIban(plain) : maskTail(plain, f === 'nationalId' ? 2 : 4),
      ...(reveal ? { value: plain } : {}),
    };
  }
  return out;
}

/** Özlük bilgilerinin yanıttaki hali (hassas alanlar maskeli). */
export function profileView(accountId: string, membershipId: string, profile: ProfileRow | null, today: string, reveal = false) {
  const plain = Object.fromEntries(PLAIN_FIELDS.map((f) => [f, profile ? (profile as Record<string, unknown>)[f] ?? null : null])) as Record<string, unknown>;
  const birthDate = profile?.birthDate ? isoDay(profile.birthDate) : null;
  return {
    ...plain,
    birthDate,
    age: birthDate ? ageOn(birthDate, today) : null,
    hasPhoto: !!profile?.photoKey,
    sensitive: sensitiveViews(accountId, membershipId, profile, reveal),
    updatedAt: profile?.updatedAt ?? null,
  };
}

/**
 * Düz ve hassas alanları karta yazar (hassaslar şifrelenir). Değişen alan
 * adlarını döner; değerler işlem kaydına yazılmaz.
 */
export async function writeProfile(
  tx: Tx,
  accountId: string,
  membershipId: string,
  plain: Record<string, unknown>,
  sensitive: SensitiveValues,
  updatedById: string | null,
): Promise<string[]> {
  const data: Record<string, unknown> = { ...plain };
  for (const f of SENSITIVE_FIELDS) {
    const v = sensitive[f];
    if (v === undefined) continue;
    data[SENSITIVE_COLUMN[f]] = v === null ? null : sealField({ accountId, ownerId: membershipId, field: f }, v);
  }
  const fields = [...Object.keys(plain), ...SENSITIVE_FIELDS.filter((f) => sensitive[f] !== undefined)];
  if (!fields.length) return [];
  await tx.memberProfile.upsert({
    where: { membershipId },
    create: { accountId, membershipId, updatedById, ...data },
    update: { updatedById, ...data },
  });
  return fields;
}

@Injectable()
export class PersonnelService {
  constructor(
    private readonly db: PrismaService,
    private readonly files: PersonnelFileStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // Kişi listesi
  // ---------------------------------------------------------------------------

  /**
   * Kişiler: yetkilinin kapsadığı kişiler ve kendisi. Arama (ad, e-posta,
   * telefon), rol ve şube süzgeci; durum sekmesi (çalışanlar, pasifler,
   * ayrılanlar). Sayaçlar arama ve süzgeçlere göre hesaplanır.
   */
  async people(access: Access, q: PeopleQueryDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const [rows, branches] = await Promise.all([
        tx.membership.findMany({ include: PERSON_INCLUDE, orderBy: { createdAt: 'asc' } }),
        activeBranches(tx),
      ]);
      const all = (rows as PersonRow[])
        .map((m) => personCtx(access, m, branches))
        .filter((c) => c.self || covers(access, 'MEMBER_VIEW', c))
        .filter((c) => !q.q || matchesQuery(c.member, q.q))
        .filter((c) => !q.roleId || c.member.roleId === q.roleId)
        .filter((c) => !q.branchId || (!c.wp.all && c.wp.branches.some((b) => b.id === q.branchId)));
      const counts = { active: 0, passive: 0, departed: 0, total: all.length };
      for (const c of all) {
        const s = personState(c.member);
        if (s === 'ACTIVE') counts.active += 1;
        else if (s === 'PASSIVE') counts.passive += 1;
        else counts.departed += 1;
      }
      const state = q.state ?? 'ACTIVE';
      const shown = all.filter((c) => state === 'ALL' || personState(c.member) === state);
      const fileIds = shown.filter((c) => covers(access, 'PERSONNEL_VIEW', c)).map((c) => c.member.id);
      const manageIds = shown.filter((c) => personRights(access, c).fileManage).map((c) => c.member.id);
      const activeIds = new Set(shown.filter((c) => c.member.status === 'ACTIVE').map((c) => c.member.id));
      const [summaries, pending, photos] = await Promise.all([
        documentSummaries(tx, fileIds, activeIds, today),
        manageIds.length
          ? tx.memberProfileChange.findMany({ where: { membershipId: { in: manageIds }, status: 'PENDING' }, select: { membershipId: true } })
          : [],
        tx.memberProfile.findMany({ where: { membershipId: { in: shown.map((c) => c.member.id) }, photoKey: { not: null } }, select: { membershipId: true } }),
      ]);
      const fileSet = new Set(fileIds);
      const pendingSet = new Set(pending.map((p) => p.membershipId));
      const photoSet = new Set(photos.map((p) => p.membershipId));
      const people = shown
        .map((c) => ({
          ...personView(c, today),
          self: c.self,
          hasPhoto: photoSet.has(c.member.id),
          /** Yalnızca özlük dosyasını görebilen yetkiliye. */
          documents: fileSet.has(c.member.id) ? (summaries.get(c.member.id) ?? emptySummary()) : null,
          pendingChange: pendingSet.has(c.member.id),
        }))
        .sort((a, b) => a.user.fullName.localeCompare(b.user.fullName, 'tr'));
      return { counts, people };
    });
  }

  // ---------------------------------------------------------------------------
  // Kart
  // ---------------------------------------------------------------------------

  private async visiblePerson(tx: Tx, access: Access, id: string): Promise<PersonCtx> {
    const ctx = await loadPerson(tx, access, id);
    // Kapsam dışındaki kişi "yok" gibi görünür: var olduğu bilgisi de sızmaz.
    if (!personRights(access, ctx).view) throw new NotFoundException('Kişi bulunamadı.');
    return ctx;
  }

  /** Sekmeler: açık, kilitli (modülü kapalı) ya da hiç yok. Web'deki sekme kaydı bununla eşleşir. */
  private tabs(access: Access, ctx: PersonCtx) {
    const rights = personRights(access, ctx);
    const on = (perm: string) => covers(access, perm, ctx) || (ctx.self && access.has(perm));
    const tabs: { key: string; state: 'open' | 'locked'; module?: string }[] = [{ key: 'overview', state: 'open' }];
    if (on('SHIFT_VIEW')) tabs.push({ key: 'shifts', state: 'open' });
    if (on('ATTENDANCE_VIEW')) tabs.push({ key: 'attendance', state: 'open' });
    if (covers(access, 'LEAVE_APPROVE', ctx)) tabs.push({ key: 'leaves', state: 'open' });
    if (covers(access, 'TASK_VIEW', ctx)) tabs.push({ key: 'tasks', state: 'open' });
    if (covers(access, 'BONUS_MANAGE', ctx)) tabs.push({ key: 'bonus', state: 'open' });
    else if (access.blockedByModule('BONUS_MANAGE')) tabs.push({ key: 'bonus', state: 'locked', module: 'BONUS' });
    // 46. aşama: hak ediş ve ödemeler (ücret yetkisiyle; kapsam ücret ekranıyla aynı).
    if (covers(access, 'PAYROLL_VIEW', ctx)) tabs.push({ key: 'payments', state: 'open' });
    if (rights.recordsView) tabs.push({ key: 'records', state: 'open' });
    if (rights.fileView) tabs.push({ key: 'documents', state: 'open' });
    if (rights.fileView) tabs.push({ key: 'profile', state: 'open' });
    tabs.push({ key: 'account', state: 'open' });
    return tabs;
  }

  async card(access: Access, id: string) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      const rights = personRights(access, ctx);
      const changes = rights.manageAccount ? await personChanges(tx, access, id) : null;
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: id }, select: { photoKey: true } });
      const [summary, pending, departedBy] = await Promise.all([
        rights.fileView ? documentSummaries(tx, [id], new Set(ctx.member.status === 'ACTIVE' ? [id] : []), today) : null,
        rights.fileManage ? tx.memberProfileChange.count({ where: { membershipId: id, status: 'PENDING' } }) : 0,
        ctx.member.leftOn && ctx.member.departedById
          ? tx.user.findUnique({ where: { id: ctx.member.departedById }, select: { fullName: true } })
          : null,
      ]);
      return {
        person: {
          ...personView(ctx, today),
          regions: (await managedRegions(tx, [id])).get(id) ?? [],
          self: ctx.self,
          hasPhoto: !!profile?.photoKey,
          departedAt: ctx.member.departedAt,
          departedByName: departedBy?.fullName ?? null,
          documents: summary ? (summary.get(id) ?? emptySummary()) : null,
          pendingChange: pending > 0,
        },
        can: {
          manageAccount: rights.manageAccount,
          editMember: rights.editMember,
          depart: rights.depart && !!changes?.EMPLOYMENT,
          /** Rolü, birimleri ve kişiye özel izinleri: kişinin yetkisi yetkilininkinden geniş olmamalı. */
          changeRole: !!changes?.RIGHTS,
          fileView: rights.fileView,
          fileManage: rights.fileManage,
          recordsView: rights.recordsView,
          sensitive: rights.sensitive,
          sensitiveManage: rights.sensitiveManage,
          transferOwnership: rights.transferOwnership,
        },
        tabs: this.tabs(access, ctx),
      };
    });
  }

  /**
   * Genel görünüm: bu haftanın gün gün vardiya ve çalışma özeti, açık
   * görevler, bekleyen ve yaklaşan izinler. Her parça yalnızca yetkilinin
   * o veriyi görme izni varsa gelir (yoksa `null`).
   */
  async overview(access: Access, id: string, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      const on = (perm: string) => covers(access, perm, ctx) || (ctx.self && access.has(perm));
      const tz = ctx.wp.branches[0]?.timezone ?? DEFAULT_TZ;
      const today = dayIn(now, tz);
      const weekday = (dayDate(today).getUTCDay() + 6) % 7; // Pazartesi = 0
      const monday = new Date(dayDate(today).getTime() - weekday * DAY_MS);
      const days = Array.from({ length: 7 }, (_, i) => isoDay(new Date(monday.getTime() + i * DAY_MS)));
      const from = dayStartIn(monday, tz);
      const to = dayStartIn(new Date(monday.getTime() + 7 * DAY_MS), tz);

      const canShifts = on('SHIFT_VIEW');
      const canAttendance = on('ATTENDANCE_VIEW');
      const [shifts, records] = await Promise.all([
        canShifts
          ? tx.shift.findMany({
              where: { membershipId: id, startsAt: { gte: from, lt: to } },
              select: { id: true, startsAt: true, endsAt: true, branch: { select: { name: true } } },
              orderBy: { startsAt: 'asc' },
            })
          : [],
        canAttendance
          ? tx.attendanceRecord.findMany({
              where: { membershipId: id, clockInAt: { gte: from, lt: to } },
              select: { clockInAt: true, clockOutAt: true, breaks: { select: { startedAt: true, endedAt: true } } },
            })
          : [],
      ]);
      const minutes = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / 60_000));
      const week = days.map((date) => {
        const dayShifts = shifts.filter((s) => dayIn(s.startsAt, tz) === date);
        const dayRecords = records.filter((r) => dayIn(r.clockInAt, tz) === date);
        return {
          date,
          shifts: dayShifts.map((s) => ({ id: s.id, startsAt: s.startsAt, endsAt: s.endsAt, branchName: s.branch.name })),
          plannedMinutes: canShifts ? dayShifts.reduce((a, s) => a + minutes(s.startsAt, s.endsAt), 0) : null,
          workedMinutes: canAttendance ? dayRecords.reduce((a, r) => a + (r.clockOutAt ? minutes(r.clockInAt, r.clockOutAt) : 0), 0) : null,
          breakMinutes: canAttendance
            ? dayRecords.reduce((a, r) => a + r.breaks.reduce((x, b) => x + (b.endedAt ? minutes(b.startedAt, b.endedAt) : 0), 0), 0)
            : null,
          /** Girişi yapılmış, çıkışı henüz yapılmamış kayıt var mı (şu an çalışıyor). */
          open: canAttendance ? dayRecords.some((r) => !r.clockOutAt) : false,
        };
      });
      const sum = (key: 'plannedMinutes' | 'workedMinutes' | 'breakMinutes') => week.reduce((a, d) => a + (d[key] ?? 0), 0);

      const [openTasks, overdueTasks] = covers(access, 'TASK_VIEW', ctx)
        ? await Promise.all([
            tx.task.count({ where: { assigneeId: id, status: 'OPEN' } }),
            tx.task.count({ where: { assigneeId: id, status: 'OPEN', submittedAt: null, dueAt: { lt: now } } }),
          ])
        : [null, null];
      const todayDate = dayDate(today);
      const leaves = covers(access, 'LEAVE_APPROVE', ctx)
        ? {
            pending: await tx.leaveRequest.count({ where: { membershipId: id, status: 'PENDING' } }),
            upcoming: await tx.leaveRequest.findMany({
              where: { membershipId: id, status: 'APPROVED', endDate: { gte: todayDate } },
              select: { id: true, type: true, startDate: true, endDate: true },
              orderBy: { startDate: 'asc' },
              take: 3,
            }),
          }
        : null;
      return {
        timeZone: tz,
        today,
        week: {
          from: days[0],
          to: days[6],
          days: week,
          plannedMinutes: canShifts ? sum('plannedMinutes') : null,
          workedMinutes: canAttendance ? sum('workedMinutes') : null,
          breakMinutes: canAttendance ? sum('breakMinutes') : null,
        },
        tasks: openTasks === null ? null : { open: openTasks, overdue: overdueTasks },
        leaves: leaves && {
          pending: leaves.pending,
          upcoming: leaves.upcoming.map((l) => ({ id: l.id, type: l.type, startDate: isoDay(l.startDate), endDate: isoDay(l.endDate) })),
        },
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Hesap bölümü: işe giriş, mesai aktif, işten çıkış
  // ---------------------------------------------------------------------------

  private assertManageAccount(access: Access, ctx: PersonCtx) {
    if (ctx.self && !access.isOwner) throw new ForbiddenException('Kendi kartınızın hesap bölümünü değiştiremezsiniz.');
    if (ctx.member.role.isOwner && !access.isOwner) throw new ForbiddenException('Hesap sahibini yalnızca hesap sahibi değiştirebilir.');
    if (!covers(access, 'MEMBER_MANAGE', ctx)) throw new ForbiddenException('Bu kişiyi yönetme yetkiniz yok.');
  }

  /** İşten çıkış ve yeniden işe alma kişinin bütün açık şubelerini kapsamayı ister. */
  private async assertManageWhole(tx: Tx, access: Access, ctx: PersonCtx) {
    this.assertManageAccount(access, ctx);
    if (!coversWhole(access, 'MEMBER_MANAGE', ctx.member)) {
      throw new ForbiddenException('Bu kişi yetkiniz dışındaki bir şubede de çalışıyor. Bu işlemi bütün şubelerini yöneten biri yapabilir.');
    }
    await assertMayChange(tx, access, ctx.member.id, 'EMPLOYMENT');
  }

  async updateEmployment(access: Access, id: string, dto: EmploymentDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      await lockRow(tx, 'memberships', id);
      const ctx = await this.visiblePerson(tx, access, id);
      this.assertManageAccount(access, ctx);
      const m = ctx.member;
      assertMemberVersion(dto.expectedVersion, m);
      const data: { hiredOn?: Date | null; shiftEnabled?: boolean } = {};
      const meta: Record<string, unknown> = { email: m.user.email };
      if (dto.hiredOn !== undefined) {
        if (dto.hiredOn !== null) {
          assertHireDay(dto.hiredOn, today);
          if (m.leftOn && dto.hiredOn > isoDay(m.leftOn)) throw new BadRequestException('İşe giriş tarihi ayrılış tarihinden sonra olamaz.');
        }
        const before = m.hiredOn ? isoDay(m.hiredOn) : null;
        if (before !== dto.hiredOn) {
          data.hiredOn = dto.hiredOn === null ? null : dayDate(dto.hiredOn);
          meta.hiredOnFrom = before;
          meta.hiredOnTo = dto.hiredOn;
        }
      }
      if (dto.shiftEnabled !== undefined && dto.shiftEnabled !== m.shiftEnabled) {
        data.shiftEnabled = dto.shiftEnabled;
        meta.shiftEnabled = dto.shiftEnabled;
      }
      // Mesai kapatılırsa planlanmış vardiyalar silinmez; kaç tane olduğu söylenir.
      const futureShifts = data.shiftEnabled === false ? await tx.shift.count({ where: { membershipId: id, startsAt: { gt: new Date() } } }) : 0;
      if (Object.keys(data).length) {
        await tx.membership.update({ where: { id }, data });
        await audit(tx, access, { action: 'member.employment_updated', entityType: 'Membership', entityId: id, meta });
      }
      const after = await loadPerson(tx, access, id);
      return { ...personView(after, today), futureShifts };
    });
  }

  private async assertAnotherOwner(tx: Tx, exceptMembershipId: string) {
    const others = await tx.membership.count({ where: { id: { not: exceptMembershipId }, status: 'ACTIVE', role: { isOwner: true } } });
    if (others === 0) throw new ConflictException('Hesapta en az bir hesap sahibi kalmalı. Önce sahipliği başka birine devredin.');
  }

  /** İşten çıkış: tarih ve neden yazılır, kişi ayrılanlar listesine geçer ve hesaba giremez. */
  async depart(access: Access, id: string, dto: DepartureDto) {
    const today = todayDay();
    return runPinTx(this.db, access, async (tx) => {
      // Kilit sırası her yerde aynı: hesabın PIN kilidi, şubelerin paket kilidi, sonra üyelik satırı. Kişi kilitten sonra okunur.
      await lockAccountPins(tx, access.accountId);
      const shifts = await lockCourierShifts(tx, access.accountId, [id]);
      await lockRow(tx, 'memberships', id);
      const ctx = await this.visiblePerson(tx, access, id);
      if (ctx.self) throw new ForbiddenException('Kendi işten çıkışınızı kaydedemezsiniz.');
      await this.assertManageWhole(tx, access, ctx);
      const m = ctx.member;
      assertMemberVersion(dto.expectedVersion, m);
      if (m.leftOn) throw new ConflictException('Bu kişinin işten çıkışı zaten kayıtlı.');
      if (!isRealDay(dto.leftOn)) throw new BadRequestException('Ayrılış tarihi geçersiz.');
      if (dto.leftOn > today) throw new BadRequestException('Ayrılış tarihi bugünden ileri olamaz. Kişi ayrıldığı gün kaydedin.');
      if (m.hiredOn && dto.leftOn < isoDay(m.hiredOn)) throw new BadRequestException('Ayrılış tarihi işe giriş tarihinden önce olamaz.');
      if (m.role.isOwner) await this.assertAnotherOwner(tx, m.id);
      await settleCourierShifts(tx, access, shifts);
      await tx.membership.update({
        where: { id },
        data: {
          status: 'DISABLED',
          leftOn: dayDate(dto.leftOn),
          leaveReason: dto.reason,
          leaveNote: dto.note ?? null,
          departedAt: new Date(),
          departedById: access.userId,
        },
      });
      // Ayrılan kişinin bundan sonraki vardiyaları plandan kalkar (istenmezse kalır).
      let removedShifts = 0;
      if (dto.removeFutureShifts !== false) {
        removedShifts = (await tx.shift.deleteMany({ where: { membershipId: id, startsAt: { gt: new Date() } } })).count;
      }
      // Bekleyen özlük değişikliği artık onaylanamaz.
      await tx.memberProfileChange.updateMany({ where: { membershipId: id, status: 'PENDING' }, data: { status: 'CANCELLED', changes: {}, sensitiveEnc: null } });
      // Kasadan aynı anda düşer; panel üyeliğine çevirme daveti de geçersiz olur.
      const pinRemoved = await removeStaffPin(tx, access.accountId, id);
      await revokePhoneLinks(tx, id);
      await tx.invitation.updateMany({ where: { membershipId: id, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date(), posPinHash: null } });
      await audit(tx, access, {
        action: 'member.departed',
        entityType: 'Membership',
        entityId: id,
        meta: { email: m.user.email, leftOn: dto.leftOn, reason: dto.reason, removedShifts, pinRemoved },
      });
      const after = await loadPerson(tx, access, id);
      return { ...personView(after, today), removedShifts, pinRemoved };
    });
  }

  /**
   * Ayrılıştan önce açık kalan işler: mesai, kasa, adisyon ve kurye vardiyası.
   * İlk üçü uyarıdır; nakdi ya da paketi olan kurye vardiyası ayrılışı engeller
   * (`courier-guard`). Garsonu olmayan adisyon, açan kişinin sayılır; kapsam
   * dışındakiler sayılmaz, `openTicketsElsewhere` yalnız var olduklarını söyler.
   * PIN'in var olup olmadığı yalnız PIN'i yönetebilene döner, yoksa `null`.
   *
   * Yetkilinin kapsamadığı şubedeki mesai, kasa ve kurye vardiyası yalnız "var" olarak döner:
   * `elsewhere` işaretlidir, adlar genel bir addır, saat denetimin yapıldığı
   * andır (ekran geçerli bir tarih bekler). Kapsam dışındaki kasaların sayısı
   * verilmez, hepsi tek satırdır.
   */
  async departureCheck(access: Access, id: string, now = new Date()) {
    const lang = await requestLanguage();
    return this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      if (ctx.self) throw new ForbiddenException('Kendi işten çıkışınızı kaydedemezsiniz.');
      this.assertManageAccount(access, ctx);
      const attendance = await tx.attendanceRecord.findFirst({
        where: { membershipId: id, clockOutAt: null },
        orderBy: { clockInAt: 'desc' },
        select: { clockInAt: true, branch: { select: { id: true, businessId: true, name: true } } },
      });
      const drawers = await tx.posDrawerSession.findMany({
        where: { cashierId: id, closedAt: null },
        orderBy: { openedAt: 'asc' },
        select: { terminalId: true, branchId: true, openedAt: true },
      });
      const branches = drawers.length ? await tx.branch.findMany({ where: { id: { in: drawers.map((d) => d.branchId) } }, select: { id: true, businessId: true, name: true } }) : [];
      const seen = drawers.flatMap((d) => {
        const branch = branches.find((b) => b.id === d.branchId);
        return branch && access.coversBranch('MEMBER_MANAGE', branch) ? [{ ...d, branchName: branch.name }] : [];
      });
      const terminals = seen.length ? await tx.posTerminal.findMany({ where: { id: { in: seen.map((d) => d.terminalId) } }, select: { id: true, name: true } }) : [];
      // Kasası artık açılamayan şubenin vardiyası kapatılamaz ve ayrılışı engellemez: listede yer almaz.
      const shifts = (await openCourierShifts(tx, access.accountId, [id])).filter((s) => s.closable);
      const seenShifts = shifts.filter((s) => access.coversBranch('MEMBER_MANAGE', s.branch));
      const tickets = await tx.posTicket.groupBy({
        by: ['branchId'],
        where: { status: 'OPEN', OR: [{ waiterMembershipId: id }, { waiterMembershipId: null, openedByMembershipId: id }] },
        _count: { _all: true },
      });
      const all = await tx.branch.findMany({ select: { id: true, businessId: true, archivedAt: true } });
      const coveredTickets = tickets.filter((g) => access.coversBranch('MEMBER_MANAGE', all.find((b) => b.id === g.branchId)!));
      const [person] = await membersWithAccess(tx, access.accountId, { ids: [id], anyStatus: true });
      const managesPin = pinRight(access, person, all.filter((b) => !b.archivedAt)) === 'OK';
      const elsewhere = { branchName: t(lang, 'Başka bir şube'), elsewhere: true };
      return {
        openAttendance: !attendance
          ? null
          : access.coversBranch('MEMBER_MANAGE', attendance.branch)
            ? { branchName: attendance.branch.name, clockInAt: attendance.clockInAt }
            : { ...elsewhere, clockInAt: now },
        openDrawers: [
          ...seen.map((d) => ({ terminalName: terminals.find((x) => x.id === d.terminalId)?.name ?? '', branchName: d.branchName, openedAt: d.openedAt })),
          ...(seen.length < drawers.length ? [{ ...elsewhere, terminalName: t(lang, 'Kasa'), openedAt: now }] : []),
        ],
        openTickets: coveredTickets.reduce((n, g) => n + g._count._all, 0),
        openTicketsElsewhere: coveredTickets.length < tickets.length,
        openCourierShifts: [
          ...seenShifts.map((s) => ({ branchName: s.branch.name, openedAt: s.openedAt, hasCash: s.cash !== 0, packages: s.packages })),
          ...(seenShifts.length < shifts.length ? [{ ...elsewhere, openedAt: now, hasCash: null, packages: null }] : []),
        ],
        hasPin: managesPin ? (await tx.posStaffPin.count({ where: { membershipId: id, ...WITH_PIN } })) > 0 : null,
      };
    });
  }

  /** Geri alma / yeniden işe alma: kişi yeniden etkin olur, ayrılış bilgisi işlem kaydında kalır. */
  async rehire(access: Access, id: string, dto: RehireDto) {
    const today = todayDay();
    return runPinTx(this.db, access, async (tx) => {
      await lockAccountPins(tx, access.accountId);
      await lockRow(tx, 'memberships', id);
      const ctx = await this.visiblePerson(tx, access, id);
      await this.assertManageWhole(tx, access, ctx);
      const m = ctx.member;
      assertMemberVersion(dto.expectedVersion, m);
      if (!m.leftOn) throw new ConflictException('Bu kişi ayrılanlar listesinde değil.');
      if (dto.hiredOn) assertHireDay(dto.hiredOn, today);
      if (loginTypeOf(m.user) === 'TILL') await assertTillRoom(tx, m.units.flatMap((u) => u.branchId ?? []), id);
      await tx.membership.update({
        where: { id },
        data: {
          status: 'ACTIVE',
          leftOn: null,
          leaveReason: null,
          leaveNote: null,
          departedAt: null,
          departedById: null,
          ...(dto.hiredOn ? { hiredOn: dayDate(dto.hiredOn) } : {}),
        },
      });
      // PIN silinmeden önceki sürümde ayrılmış olabilir: eski PIN geri gelmez, yönetici yenisini verir.
      await removeStaffPin(tx, access.accountId, id);
      await audit(tx, access, {
        action: 'member.rehired',
        entityType: 'Membership',
        entityId: id,
        meta: { email: m.user.email, previousLeftOn: isoDay(m.leftOn), previousReason: m.leaveReason, ...(dto.hiredOn ? { hiredOn: dto.hiredOn } : {}) },
      });
      const after = await loadPerson(tx, access, id);
      return personView(after, today);
    });
  }

  // ---------------------------------------------------------------------------
  // Özlük bilgileri
  // ---------------------------------------------------------------------------

  /**
   * Özlük bilgileri. Kimlik numarası, IBAN ve hesap numarası maskeli gelir;
   * `reveal` ile açık hali yalnızca PERSONNEL_SENSITIVE izni olan yetkiliye
   * verilir ve işlem kaydına yazılır.
   */
  async profile(access: Access, id: string, reveal: boolean) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      const rights = personRights(access, ctx);
      if (!rights.fileView) throw new ForbiddenException('Bu kişinin özlük dosyasını görme yetkiniz yok.');
      if (reveal && !rights.sensitive) throw new ForbiddenException('Kimlik numarası ve banka bilgilerini açık görme yetkiniz yok.');
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: id } });
      if (reveal) {
        await audit(tx, access, {
          action: 'personnel.sensitive_viewed',
          entityType: 'Membership',
          entityId: id,
          meta: { email: ctx.member.user.email, fields: SENSITIVE_FIELDS.filter((f) => !!profile?.[SENSITIVE_COLUMN[f]]) },
        });
      }
      return profileView(access.accountId, id, profile, today, reveal);
    });
  }

  async updateProfile(access: Access, id: string, dto: ProfileInputDto) {
    const today = todayDay();
    return this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      const rights = personRights(access, ctx);
      if (!rights.fileManage) {
        throw new ForbiddenException(
          ctx.self ? 'Kendi özlük dosyanızı buradan değiştiremezsiniz. Kendi dosyanızdan düzeltme gönderin.' : 'Bu kişinin özlük dosyasını düzenleme yetkiniz yok.',
        );
      }
      const current = await tx.memberProfile.findUnique({ where: { membershipId: id } });
      const { plain, sensitive } = parseProfileInput(dto, today, current?.nationality);
      if (Object.keys(sensitive).length && !rights.sensitiveManage) {
        throw new ForbiddenException('Kimlik numarası ve banka bilgilerini değiştirme yetkiniz yok.');
      }
      const fields = await writeProfile(tx, access.accountId, id, plainToData(plain), sensitive, access.userId);
      if (fields.length) {
        await audit(tx, access, {
          action: 'personnel.profile_updated',
          entityType: 'Membership',
          entityId: id,
          // Yalnızca alan adları: değerler (kimlik no, IBAN dahil) kayda yazılmaz.
          meta: { email: ctx.member.user.email, fields },
        });
      }
      const profile = await tx.memberProfile.findUnique({ where: { membershipId: id } });
      return profileView(access.accountId, id, profile, today);
    });
  }

  // ---------------------------------------------------------------------------
  // Fotoğraf
  // ---------------------------------------------------------------------------

  private assertPhoto(file: UploadedFile | undefined) {
    if (!file || !file.buffer?.length) throw new BadRequestException('Fotoğraf seçin.');
    if (file.size > maxPersonnelFileBytes()) throw new BadRequestException(tmsg('Fotoğraf en fazla {mb} MB olabilir.', { mb: Math.round(maxPersonnelFileBytes() / 1024 / 1024) }));
    const image = detectImage(file.buffer);
    if (!image) throw new BadRequestException({ statusCode: 400, code: 'PHOTO_TYPE', message: 'Yalnızca JPEG, PNG ya da WebP fotoğraf yüklenebilir.' });
    return image;
  }

  /** Fotoğrafı yükler. Yönetici (özlük dosyasını düzenleyebilen) ya da kişinin kendisi. */
  async setPhoto(access: Access, id: string, file: UploadedFile | undefined) {
    const image = this.assertPhoto(file);
    const key = PersonnelFileStorage.keyFor(access.accountId, id, randomUUID(), image.ext);
    let written = false;
    let oldKey: string | null = null;
    try {
      const result = await this.db.run(access, async (tx) => {
        const ctx = await this.visiblePerson(tx, access, id);
        if (!ctx.self && !personRights(access, ctx).fileManage) throw new ForbiddenException('Bu kişinin fotoğrafını değiştirme yetkiniz yok.');
        const current = await tx.memberProfile.findUnique({ where: { membershipId: id }, select: { photoKey: true } });
        oldKey = current?.photoKey ?? null;
        await tx.memberProfile.upsert({
          where: { membershipId: id },
          create: { accountId: access.accountId, membershipId: id, photoKey: key, photoMime: image.mime, updatedById: access.userId },
          update: { photoKey: key, photoMime: image.mime, updatedById: access.userId },
        });
        await this.files.save(key, file!.buffer);
        written = true;
        await audit(tx, access, { action: 'personnel.photo_updated', entityType: 'Membership', entityId: id, meta: { email: ctx.member.user.email, removed: false } });
        return { hasPhoto: true };
      });
      await this.files.remove([oldKey]);
      return result;
    } catch (e) {
      if (written) await this.files.remove([key]);
      throw e;
    }
  }

  async removePhoto(access: Access, id: string) {
    let oldKey: string | null = null;
    const result = await this.db.run(access, async (tx) => {
      const ctx = await this.visiblePerson(tx, access, id);
      if (!ctx.self && !personRights(access, ctx).fileManage) throw new ForbiddenException('Bu kişinin fotoğrafını değiştirme yetkiniz yok.');
      const current = await tx.memberProfile.findUnique({ where: { membershipId: id }, select: { photoKey: true } });
      if (!current?.photoKey) return { hasPhoto: false };
      oldKey = current.photoKey;
      await tx.memberProfile.update({ where: { membershipId: id }, data: { photoKey: null, photoMime: null, updatedById: access.userId } });
      await audit(tx, access, { action: 'personnel.photo_updated', entityType: 'Membership', entityId: id, meta: { email: ctx.member.user.email, removed: true } });
      return { hasPhoto: false };
    });
    await this.files.remove([oldKey]);
    return result;
  }

  /** Fotoğraf dosyası: kişiyi görebilen herkes (kişi listesindeki görünürlükle aynı). */
  async photoFile(access: Access, id: string) {
    const row = await this.db.run(access, async (tx) => {
      await this.visiblePerson(tx, access, id);
      return tx.memberProfile.findUnique({ where: { membershipId: id }, select: { photoKey: true, photoMime: true } });
    });
    if (!row?.photoKey) throw new NotFoundException('Fotoğraf bulunamadı.');
    try {
      return { data: await this.files.read(row.photoKey), mimeType: row.photoMime ?? 'image/jpeg' };
    } catch {
      throw new NotFoundException('Fotoğraf bulunamadı.');
    }
  }
}
