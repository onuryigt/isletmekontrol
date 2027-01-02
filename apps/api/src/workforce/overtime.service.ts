import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';

import { t, type Lang } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { refuseReused, requestKey, requestReused, seenRequest } from '../db/request-repeat';
import { PrismaService, Tx } from '../db/prisma.service';
import { membersCoveringPerson } from '../notifications/recipients';
import { NotificationsService } from '../notifications/notifications.service';
import { DAY, dayIn, parseDay } from './dates';
import { BulkOvertimeDto, CreateOvertimeDto, DecideOvertimeDto, DeclareOvertimeDto, OvertimeQueryDto } from './phase41.dto';
import { branchFilter, branchTimeZone, loadActiveMember, loadBranch, visibility, workplacesOf, worksAt } from './workplace';
import { labelText, replyText } from '../i18n/label-text';

export const OVERTIME_STATUS_LABEL: Record<string, string> = {
  PENDING: 'Onay bekliyor',
  APPROVED: 'Onaylandı',
  REJECTED: 'Reddedildi',
  CANCELLED: 'Geri çekildi',
};
export const OVERTIME_SOURCE_LABEL: Record<string, string> = {
  CLOCK_OUT: 'Çıkışta bildirildi',
  SELF: 'Sonradan bildirildi',
  MANAGER: 'Yönetici ekledi',
};
const MAX_RANGE_DAYS = 370;
const MANAGE = 'ATTENDANCE_MANAGE';

type Row = {
  id: string;
  branchId: string;
  membershipId: string;
  attendanceRecordId: string | null;
  workDate: Date;
  plannedEndAt: Date | null;
  declaredMinutes: number;
  approvedMinutes: number | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
  source: string;
  note: string | null;
  decisionNote: string | null;
  decidedById: string | null;
  decidedAt: Date | null;
  createdAt: Date;
};

export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
/** `minutesText`in istek dilindeki karşılığı; kaydedilen metinde kullanılmaz. */
export function durationText(m: number, lang: Lang = currentLanguage()): string {
  if (m < 60) return t(lang, '{dk} dk', { dk: m });
  const vars = { sa: Math.floor(m / 60), dk: m % 60 };
  return t(lang, vars.dk ? '{sa} sa {dk} dk' : '{sa} sa', vars);
}
export const minutesText = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} sa${m % 60 ? ` ${m % 60} dk` : ''}` : `${m} dk`);

/**
 * Fazla mesai (41. aşama). Geç çıkışta çalışanın bildirdiği ya da yöneticinin
 * eklediği süre onay bekler; yönetici onaylar, reddeder ya da süreyi
 * düzelterek onaylar. Onaylanan dakika puantaja akar ve sonraki aşamaların
 * (ödeme, bordro tahmini) kullanması için `approvedByDay` ile okunur.
 */
@Injectable()
export class OvertimeService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  private async views(tx: Tx, access: Access, rows: Row[]) {
    const memberIds = [...new Set(rows.map((r) => r.membershipId))];
    const branchIds = [...new Set(rows.map((r) => r.branchId))];
    const userIds = [...new Set(rows.map((r) => r.decidedById).filter((x): x is string => !!x))];
    const [members, branches, users] = await Promise.all([
      memberIds.length ? tx.membership.findMany({ where: { id: { in: memberIds } }, select: { id: true, user: { select: { fullName: true } } } }) : [],
      branchIds.length ? tx.branch.findMany({ where: { id: { in: branchIds } }, select: { id: true, name: true, businessId: true } }) : [],
      userIds.length ? tx.user.findMany({ where: { id: { in: userIds } }, select: { id: true, fullName: true } }) : [],
    ]);
    const member = new Map(members.map((m) => [m.id, m.user.fullName]));
    const branch = new Map(branches.map((b) => [b.id, b]));
    const user = new Map(users.map((u) => [u.id, u.fullName]));
    return rows.map((r) => {
      const b = branch.get(r.branchId);
      const own = r.membershipId === access.membershipId;
      return {
        id: r.id,
        branchId: r.branchId,
        branchName: b?.name ?? '',
        membershipId: r.membershipId,
        personName: member.get(r.membershipId) ?? 'Ayrılmış kişi',
        attendanceRecordId: r.attendanceRecordId,
        workDate: isoDate(r.workDate),
        plannedEndAt: r.plannedEndAt,
        declaredMinutes: r.declaredMinutes,
        approvedMinutes: r.approvedMinutes,
        adjusted: r.status === 'APPROVED' && r.approvedMinutes !== r.declaredMinutes,
        status: r.status,
        statusLabel: labelText(OVERTIME_STATUS_LABEL[r.status]),
        source: r.source,
        sourceLabel: labelText(OVERTIME_SOURCE_LABEL[r.source]) ?? r.source,
        note: r.note,
        decisionNote: r.decisionNote,
        decidedByName: r.decidedById ? (user.get(r.decidedById) ?? null) : null,
        decidedAt: r.decidedAt,
        createdAt: r.createdAt,
        own,
        canDecide: r.status !== 'CANCELLED' && !!b && access.coversBranch(MANAGE, { id: b.id, businessId: b.businessId }) && (!own || access.isOwner),
        canCancel: own && r.status === 'PENDING',
      };
    });
  }

  private range(q: { from?: string; to?: string }) {
    const to = q.to ? parseDay(q.to) : new Date(Date.now() + DAY);
    const from = q.from ? parseDay(q.from) : new Date(Date.now() - 31 * DAY);
    if (!from || !to) throw new BadRequestException('Tarih biçimi geçersiz.');
    if (to < from) throw new BadRequestException('Bitiş tarihi başlangıçtan önce olamaz.');
    if ((to.getTime() - from.getTime()) / DAY > MAX_RANGE_DAYS) throw new BadRequestException('En fazla bir yıllık dönem seçilebilir.');
    return { from: new Date(isoDate(from)), to: new Date(isoDate(to)) };
  }

  /** Onay kutusu: bekleyen kayıtlar, dönemin sonuçlanmış kayıtları okunmadan. Kapsam `list` ile aynıdır. */
  async pending(access: Access, q: { from: string; to: string }) {
    const range = this.range(q);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind === 'none') throw new ForbiddenException('Fazla mesai kayıtlarını görme yetkiniz yok.');
      const scope = vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!;
      const rows = (await tx.overtimeRecord.findMany({
        where: { AND: [{ workDate: { gte: range.from, lte: range.to }, status: 'PENDING' }, scope] },
        orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
        take: 3000,
      })) as Row[];
      return this.views(tx, access, rows);
    });
  }

  /** Yöneticinin listesi: kapsadığı şubelerin fazla mesaileri, özet ve kişi toplamlarıyla. */
  async list(access: Access, q: OvertimeQueryDto) {
    const range = this.range(q);
    return this.db.run(access, async (tx) => {
      const vis = await visibility(tx, access, 'ATTENDANCE_VIEW');
      if (vis.kind === 'none') throw new ForbiddenException('Fazla mesai kayıtlarını görme yetkiniz yok.');
      const scope = vis.kind === 'own' ? { membershipId: access.membershipId } : branchFilter(vis)!;
      const base = {
        AND: [
          { workDate: { gte: range.from, lte: range.to } },
          scope,
          q.branchId ? { branchId: q.branchId } : {},
          q.membershipId ? { membershipId: q.membershipId } : {},
        ],
      };
      const all = (await tx.overtimeRecord.findMany({ where: base, orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }], take: 3000 })) as Row[];
      const views = await this.views(tx, access, all);
      const sum = (rows: typeof views, f: (r: (typeof views)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
      const by = (s: string) => views.filter((r) => r.status === s);
      const people = new Map<string, { membershipId: string; personName: string; count: number; approvedMinutes: number; pendingMinutes: number }>();
      for (const r of views) {
        if (r.status === 'CANCELLED' || r.status === 'REJECTED') continue;
        let p = people.get(r.membershipId);
        if (!p) people.set(r.membershipId, (p = { membershipId: r.membershipId, personName: r.personName, count: 0, approvedMinutes: 0, pendingMinutes: 0 }));
        p.count += 1;
        if (r.status === 'APPROVED') p.approvedMinutes += r.approvedMinutes ?? 0;
        else p.pendingMinutes += r.declaredMinutes;
      }
      return {
        from: isoDate(range.from),
        to: isoDate(range.to),
        rows: q.status ? views.filter((r) => r.status === q.status) : views,
        summary: {
          total: views.length,
          pending: { count: by('PENDING').length, minutes: sum(by('PENDING'), (r) => r.declaredMinutes) },
          approved: { count: by('APPROVED').length, minutes: sum(by('APPROVED'), (r) => r.approvedMinutes ?? 0), adjusted: by('APPROVED').filter((r) => r.adjusted).length },
          rejected: { count: by('REJECTED').length, minutes: sum(by('REJECTED'), (r) => r.declaredMinutes) },
          cancelled: { count: by('CANCELLED').length },
        },
        people: [...people.values()].sort((a, b) => b.approvedMinutes + b.pendingMinutes - (a.approvedMinutes + a.pendingMinutes) || a.personName.localeCompare(b.personName, 'tr')),
      };
    });
  }

  /** Çalışanın kendi fazla mesaileri (son 90 gün). */
  async mine(access: Access) {
    return this.db.run(access, async (tx) => {
      const rows = (await tx.overtimeRecord.findMany({
        where: { membershipId: access.membershipId, workDate: { gte: new Date(Date.now() - 90 * DAY) } },
        orderBy: [{ workDate: 'desc' }, { createdAt: 'desc' }],
        take: 200,
      })) as Row[];
      return this.views(tx, access, rows);
    });
  }

  /** Çıkış anında (ikinci onayda) bildirilen fazla mesai. */
  async declareIn(
    tx: Tx,
    access: Access,
    p: { record: { id: string; branchId: string; membershipId: string; clockInAt: Date }; timeZone: string; minutes: number; plannedEndAt: Date | null; note?: string | null; source: 'CLOCK_OUT' | 'SELF' },
  ) {
    const minutes = Math.min(960, Math.max(1, Math.round(p.minutes)));
    const existing = await tx.overtimeRecord.findFirst({ where: { attendanceRecordId: p.record.id, status: { not: 'CANCELLED' } } });
    if (existing) throw new ConflictException('Bu mesai için zaten fazla mesai bildirimi var.');
    const row = (await tx.overtimeRecord.create({
      data: {
        accountId: access.accountId,
        branchId: p.record.branchId,
        membershipId: p.record.membershipId,
        attendanceRecordId: p.record.id,
        workDate: new Date(dayIn(p.record.clockInAt, p.timeZone)),
        plannedEndAt: p.plannedEndAt,
        declaredMinutes: minutes,
        source: p.source,
        note: p.note || null,
        createdById: access.userId,
      },
    })) as Row;
    await audit(tx, access, { action: 'overtime.declared', entityType: 'OvertimeRecord', entityId: row.id, meta: { membershipId: row.membershipId, minutes, source: p.source } });
    const person = await tx.membership.findUnique({ where: { id: row.membershipId }, select: { user: { select: { fullName: true } } } });
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'OVERTIME_DECLARED',
      title: (lang) => t(lang, '{ad} {sure} fazla mesai bildirdi', { ad: person?.user.fullName ?? t(lang, 'Bir çalışan'), sure: durationText(minutes, lang) }),
      body: (lang) => (p.note ? t(lang, 'Not: {not}', { not: p.note }) : t(lang, 'Onaylayabilir, süreyi düzeltebilir ya da reddedebilirsiniz.')),
      link: '/panel/onaylar?sekme=fazla-mesai',
      branchId: row.branchId,
      entityType: 'OVERTIME',
      entityId: row.id,
      recipients: await membersCoveringPerson(tx, access.accountId, MANAGE, row.membershipId),
      exclude: row.membershipId,
    });
    return row;
  }

  /** Çalışan, kapanmış kendi kaydı için sonradan fazla mesai bildirir. */
  async declare(access: Access, dto: DeclareOvertimeDto) {
    return this.db.run(access, async (tx) => {
      const record = await tx.attendanceRecord.findUnique({ where: { id: dto.attendanceRecordId }, include: { branch: { include: { business: { select: { timezone: true } } } } } });
      if (!record || record.membershipId !== access.membershipId) throw new NotFoundException('Kayıt bulunamadı.');
      if (!record.clockOutAt || record.clockOutMissing) throw new BadRequestException('Fazla mesai, çıkışı yapılmış bir kayıt için bildirilir.');
      const gross = Math.floor((record.clockOutAt.getTime() - record.clockInAt.getTime()) / 60_000);
      if (dto.minutes > gross) throw new BadRequestException(tmsg('Fazla mesai, çalışılan süreden ({sure}) uzun olamaz.', { sure: minutesText(gross) }));
      const row = await this.declareIn(tx, access, {
        record,
        timeZone: branchTimeZone(record.branch),
        minutes: dto.minutes,
        plannedEndAt: null,
        note: dto.note,
        source: 'SELF',
      });
      return (await this.views(tx, access, [row]))[0];
    });
  }

  /** Yönetici elle fazla mesai ekler (varsayılan: onaylanmış). */
  async create(access: Access, dto: CreateOvertimeDto) {
    const day = parseDay(dto.workDate);
    if (!day) throw new BadRequestException('Tarih biçimi geçersiz.');
    if (day.getTime() > Date.now() + DAY) throw new BadRequestException('İleri bir güne fazla mesai eklenemez.');
    const request = requestKey(access, ['overtime'], dto);
    return refuseReused(request, this.db.run(access, async (tx) => {
      const branch = await loadBranch(tx, dto.branchId, { active: true });
      if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin fazla mesailerini yönetme yetkiniz yok.');
      if (dto.membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendinize fazla mesai ekleyemezsiniz.');
      if (request && (await seenRequest(tx, access, request))) {
        const old = (await tx.overtimeRecord.findUnique({ where: { id: request.id } })) as Row | null;
        if (!old || old.status === 'CANCELLED') requestReused();
        return { ...(await this.views(tx, access, [old]))[0], duplicate: true };
      }
      await loadActiveMember(tx, dto.membershipId);
      if (!worksAt(await workplacesOf(tx, dto.membershipId), branch.id)) throw new BadRequestException('Bu kişi bu şubede çalışmıyor.');
      const approve = dto.approve !== false;
      const row = (await tx.overtimeRecord.create({
        data: {
          id: request?.id,
          accountId: access.accountId,
          branchId: branch.id,
          membershipId: dto.membershipId,
          workDate: new Date(dto.workDate),
          declaredMinutes: dto.minutes,
          approvedMinutes: approve ? dto.minutes : null,
          status: approve ? 'APPROVED' : 'PENDING',
          source: 'MANAGER',
          note: dto.note,
          createdById: access.userId,
          decidedById: approve ? access.userId : null,
          decidedAt: approve ? new Date() : null,
        },
      })) as Row;
      await audit(tx, access, { action: 'overtime.created', entityType: 'OvertimeRecord', entityId: row.id, meta: { membershipId: row.membershipId, workDate: dto.workDate, minutes: dto.minutes, approved: approve }, request });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'OVERTIME_DECIDED',
        title: (lang) => t(lang, '{tarih} için {sure} fazla mesai eklendi', { tarih: dto.workDate.split('-').reverse().join('.'), sure: minutesText(dto.minutes) }),
        body: (lang) => t(lang, 'Not: {not}', { not: dto.note }),
        link: '/m/giris-cikis',
        entityType: 'OVERTIME',
        entityId: row.id,
        recipients: [row.membershipId],
        exclude: access.membershipId,
      });
      return (await this.views(tx, access, [row]))[0];
    }));
  }

  private async decideIn(tx: Tx, access: Access, id: string, dto: DecideOvertimeDto) {
    const current = (await tx.overtimeRecord.findUnique({ where: { id } })) as Row | null;
    if (!current) throw new NotFoundException('Fazla mesai kaydı bulunamadı.');
    const branch = await loadBranch(tx, current.branchId);
    if (!access.coversBranch(MANAGE, branch)) throw new ForbiddenException('Bu şubenin fazla mesailerini onaylama yetkiniz yok.');
    if (current.membershipId === access.membershipId && !access.isOwner) throw new ForbiddenException('Kendi fazla mesainizi onaylayamazsınız.');
    if (current.status === 'CANCELLED') throw new ConflictException('Bu bildirim geri çekilmiş.');
    const note = dto.note?.trim() || null;
    const approved = dto.decision === 'APPROVED' ? (dto.approvedMinutes ?? current.declaredMinutes) : null;
    if (dto.decision === 'REJECTED' && (!note || note.length < 3)) throw new BadRequestException('Reddetme nedenini yazın.');
    if (approved !== null && approved !== current.declaredMinutes && (!note || note.length < 3)) {
      throw new BadRequestException('Süreyi değiştirirken nedenini yazın.');
    }
    const redecide = current.status !== 'PENDING';
    if (redecide && current.status === dto.decision && current.approvedMinutes === approved) throw new ConflictException('Bu kayıt zaten bu şekilde sonuçlandı.');
    if (redecide && (!note || note.length < 3)) throw new BadRequestException('Verilmiş kararı değiştirirken nedenini yazın.');
    const row = (await tx.overtimeRecord.update({
      where: { id },
      data: { status: dto.decision, approvedMinutes: approved, decisionNote: note, decidedById: access.userId, decidedAt: new Date() },
    })) as Row;
    await audit(tx, access, {
      action: 'overtime.decided',
      entityType: 'OvertimeRecord',
      entityId: id,
      meta: {
        membershipId: row.membershipId,
        decision: dto.decision,
        before: { status: current.status, approvedMinutes: current.approvedMinutes },
        after: { status: row.status, approvedMinutes: row.approvedMinutes },
        declaredMinutes: current.declaredMinutes,
        note,
      },
    });
    const date = isoDate(row.workDate).split('-').reverse().join('.');
    const title = (lang: Lang) =>
      dto.decision === 'REJECTED'
        ? t(lang, '{tarih} fazla mesai bildiriminiz reddedildi', { tarih: date })
        : approved === current.declaredMinutes
          ? t(lang, '{tarih} fazla mesainiz onaylandı ({sure})', { tarih: date, sure: durationText(approved!, lang) })
          : t(lang, '{tarih} fazla mesainiz {sure} olarak onaylandı', { tarih: date, sure: durationText(approved!, lang) });
    await this.notifications.notifyLocalized(tx, access.accountId, {
      kind: 'OVERTIME_DECIDED',
      title,
      body: (lang) =>
        [
          approved !== null && approved !== current.declaredMinutes ? t(lang, 'Bildirilen süre {sure}.', { sure: durationText(current.declaredMinutes, lang) }) : null,
          note ? t(lang, 'Not: {not}', { not: note }) : null,
        ]
          .filter(Boolean)
          .join(' ') || null,
      link: '/m/giris-cikis',
      entityType: 'OVERTIME',
      entityId: id,
      recipients: [row.membershipId],
      exclude: access.membershipId,
    });
    return row;
  }

  /** Onayla, reddet ya da süreyi düzelterek onayla. */
  async decide(access: Access, id: string, dto: DecideOvertimeDto) {
    return this.db.run(access, async (tx) => (await this.views(tx, access, [await this.decideIn(tx, access, id, dto)]))[0]);
  }

  /** Toplu karar: her kayıt kendi işleminde; biri başarısız olursa diğerleri etkilenmez. */
  async bulk(access: Access, dto: BulkOvertimeDto) {
    const results: { id: string; ok: boolean; message?: string }[] = [];
    for (const id of [...new Set(dto.ids)]) {
      try {
        await this.db.run(access, (tx) => this.decideIn(tx, access, id, { decision: dto.decision, note: dto.note }));
        results.push({ id, ok: true });
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        const res = err.getResponse();
        const message = typeof res === 'string' ? res : ((res as { message?: string | string[] }).message ?? err.message);
        results.push({ id, ok: false, message: Array.isArray(message) ? message.map((m) => replyText(m)).join(' ') : replyText(message) });
      }
    }
    return { done: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  /** Çalışan, bekleyen kendi bildirimini geri çeker. */
  async cancel(access: Access, id: string) {
    return this.db.run(access, async (tx) => {
      const current = (await tx.overtimeRecord.findUnique({ where: { id } })) as Row | null;
      if (!current || current.membershipId !== access.membershipId) throw new NotFoundException('Fazla mesai kaydı bulunamadı.');
      if (current.status !== 'PENDING') throw new ConflictException('Yalnızca onay bekleyen bildirim geri çekilebilir.');
      const row = (await tx.overtimeRecord.update({ where: { id }, data: { status: 'CANCELLED' } })) as Row;
      await audit(tx, access, { action: 'overtime.cancelled', entityType: 'OvertimeRecord', entityId: id, meta: { membershipId: row.membershipId, minutes: row.declaredMinutes } });
      return (await this.views(tx, access, [row]))[0];
    });
  }

  /** Bkz. `overtimeByDay`. */
  byDay(tx: Tx, p: { membershipIds: string[]; from: string; to: string }) {
    return overtimeByDay(tx, p);
  }
}

/**
 * Kişi ve gün bazında onaylı ve bekleyen fazla mesai dakikaları. Puantaj
 * kullanır; sonraki aşamalar (ödeme, bordro tahmini) da buradan okur.
 */
export async function overtimeByDay(tx: Tx, p: { membershipIds: string[]; from: string; to: string }) {
  const out = new Map<string, Map<string, { approved: number; pending: number }>>();
  if (!p.membershipIds.length) return out;
  const rows = await tx.overtimeRecord.findMany({
    where: { membershipId: { in: p.membershipIds }, workDate: { gte: new Date(p.from), lte: new Date(p.to) }, status: { in: ['APPROVED', 'PENDING'] } },
    select: { membershipId: true, workDate: true, status: true, declaredMinutes: true, approvedMinutes: true },
  });
  for (const r of rows) {
    let m = out.get(r.membershipId);
    if (!m) out.set(r.membershipId, (m = new Map()));
    const day = isoDate(r.workDate);
    const cell = m.get(day) ?? { approved: 0, pending: 0 };
    if (r.status === 'APPROVED') cell.approved += r.approvedMinutes ?? 0;
    else cell.pending += r.declaredMinutes;
    m.set(day, cell);
  }
  return out;
}
