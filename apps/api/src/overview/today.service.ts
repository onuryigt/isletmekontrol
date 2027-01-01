/**
 * Genel bakışın "şu an" bölümü: şu an içeride kaç kişi var ve bugün
 * yöneticinin bakması gereken işler ("Dikkat isteyenler").
 *
 * Günlük özetin aksine tek bir izin istemez ve 403 vermez: her bölüm kendi
 * izniyle gelir, izni olmayan bölüm boş döner. Personel (yalnızca kendi
 * kayıtlarını gören, OWN kapsamı) bu bölümlerden hiçbirini almaz; başka
 * birinin mesaisi ya da kasası onu ilgilendirmez.
 *
 *  - Şu an içeride: ATTENDANCE_VIEW (şube/işletme/hesap kapsamı).
 *  - Sayım farkı: COUNT_MANAGE (sayım ekranıyla aynı hesap, dün ve bugün).
 *  - Ciro geride / satış gelmiyor: SALES_VIEW (gün içi uyarı kayıtları).
 *  - Açık vardiya, vardiya talepleri: SHIFT_MANAGE.
 *  - Çıkışı unutulan kayıt, mola aşımı: ATTENDANCE_MANAGE.
 *  - İzin talepleri: LEAVE_APPROVE (şube süzgeci seçiliyse gösterilmez,
 *    izin şubeye değil kişiye bağlıdır).
 *  - Kritik stok, vadesi geçen ve onay bekleyen fatura, veri göndermeyen
 *    kasa bağlantısı: 51. aşama, bkz. attention-extras.service.ts.
 *
 * `detail` verilirse uyarılar fişini, masasını ve kişisini de taşır; iptal ve
 * reçete birimi uyarıları yalnız o zaman gelir (eski ekran bu türleri bilmez).
 */
import { Injectable, NotFoundException } from '@nestjs/common';

import { Access } from '../access/access';
import { addDays } from '../common/clock';
import { CountsService } from '../counts/counts.service';
import { PrismaService, Tx } from '../db/prisma.service';
import { dayIn } from '../workforce/dates';
import { LeavesService } from '../workforce/leaves.service';
import { ShiftRequestsService } from '../workforce/shift-requests.service';
import { AttentionExtrasService } from './attention-extras.service';
import {
  AttentionItem,
  breakOverMinutes,
  countSeverity,
  isMissingClockOut,
  ATTENTION_DETAIL_LIMIT,
  limitAttention,
  MISSING_CLOCK_OUT_HOURS,
  MISSING_CLOCK_OUT_MAX_DAYS,
  OPEN_SHIFT_HORIZON_HOURS,
} from './attention';

const HOUR = 3_600_000;
const DEFAULT_TZ = 'Europe/Istanbul';

export interface TodayQuery {
  branchId?: string;
  detail?: boolean;
}

const dateStr = (d: Date) => d.toISOString().slice(0, 10);

@Injectable()
export class TodayService {
  constructor(
    private readonly db: PrismaService,
    private readonly counts: CountsService,
    private readonly leaves: LeavesService,
    private readonly shiftRequests: ShiftRequestsService,
    private readonly extras: AttentionExtrasService,
  ) {}

  /** İzin yönetici kapsamında mı (OWN değil): şube süzgeci ya da null. */
  private managerWhere(access: Access, permission: string, branchId?: string): Record<string, unknown> | null {
    const scope = access.scopeOf(permission);
    if (!scope || scope === 'OWN') return null;
    const where = access.branchWhere(permission);
    if (!where) return null;
    const base = { AND: [where, { archivedAt: null, business: { archivedAt: null } }] };
    return branchId ? { AND: [base, { id: branchId }] } : base;
  }

  async today(access: Access, q: TodayQuery, now = new Date()) {
    if (q.branchId) {
      const found = await this.db.run(access, (tx) => tx.branch.findUnique({ where: { id: q.branchId }, select: { id: true } }));
      if (!found) throw new NotFoundException('Şube bulunamadı.');
    }
    const direct = await this.db.run(access, async (tx) => ({
      presence: await this.presence(tx, access, q, now),
      items: [
        ...(await this.salesAlerts(tx, access, q, now)),
        ...(await this.openShifts(tx, access, q, now)),
        ...(await this.attendance(tx, access, q, now)),
      ],
    }));
    const items = [...direct.items, ...(await this.countDiffs(access, q, now)), ...(await this.requests(access, q)), ...(await this.leaveRequests(access, q)), ...(await this.extras.items(access, q, now))];
    return { asOf: now.toISOString(), presence: direct.presence, attentionDetail: !!q.detail, attention: limitAttention(items, q.detail ? ATTENTION_DETAIL_LIMIT : undefined) };
  }

  /** Şu an içeride (çıkışı unutulmuş eski kayıtlar sayılmaz) ve bunların kaçı molada. */
  private async presence(tx: Tx, access: Access, q: TodayQuery, now: Date) {
    const where = this.managerWhere(access, 'ATTENDANCE_VIEW', q.branchId);
    if (!where) return null;
    const branches = await tx.branch.findMany({ where, select: { id: true } });
    if (!branches.length) return { inside: 0, onBreak: 0 };
    const open = await tx.attendanceRecord.findMany({
      where: { branchId: { in: branches.map((b) => b.id) }, clockOutAt: null, clockInAt: { gt: new Date(now.getTime() - MISSING_CLOCK_OUT_HOURS * HOUR), lte: now } },
      select: { id: true, breaks: { where: { endedAt: null }, select: { id: true } } },
    });
    return { inside: open.length, onBreak: open.filter((r) => r.breaks.length > 0).length };
  }

  /** Bugünün gün içi satış uyarıları (şubenin saatiyle bugün). Satış yeniden geldiyse "satış gelmiyor" düşer. */
  private async salesAlerts(tx: Tx, access: Access, q: TodayQuery, now: Date): Promise<AttentionItem[]> {
    const where = this.managerWhere(access, 'SALES_VIEW', q.branchId);
    if (!where) return [];
    const branches = await tx.branch.findMany({ where, select: { id: true, name: true, timezone: true, business: { select: { timezone: true } } } });
    if (!branches.length) return [];
    const alerts = await tx.branchSalesAlert.findMany({
      where: { branchId: { in: branches.map((b) => b.id) }, createdAt: { gte: new Date(now.getTime() - 30 * HOUR) } },
      orderBy: { createdAt: 'desc' },
    });
    const byId = new Map(branches.map((b) => [b.id, b]));
    const latest = alerts.some((a) => a.kind === 'NO_SALES')
      ? await tx.sale.groupBy({ by: ['branchId'], where: { branchId: { in: branches.map((b) => b.id) }, status: 'COMPLETED' }, _max: { soldAt: true } })
      : [];
    const lastSale = new Map(latest.map((r) => [r.branchId, r._max.soldAt]));
    const out: AttentionItem[] = [];
    const seen = new Set<string>();
    for (const a of alerts) {
      const b = byId.get(a.branchId)!;
      const tz = b.timezone ?? b.business.timezone ?? DEFAULT_TZ;
      if (dateStr(a.day) !== dayIn(now, tz)) continue;
      const key = `${a.kind}:${a.branchId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (a.kind === 'NO_SALES') {
        const last = lastSale.get(a.branchId);
        if (last && last > a.createdAt) continue;
        out.push({
          id: `no-sales:${a.id}`,
          kind: 'NO_SALES',
          severity: 'warning',
          branchId: b.id,
          branchName: b.name,
          at: a.createdAt.toISOString(),
          link: access.has('SALES_MANAGE') ? '/panel/satis-kaynaklari' : '/panel/satislar',
          data: { lastSaleAt: last ? last.toISOString() : null },
        });
      } else {
        out.push({
          id: `behind:${a.id}`,
          kind: 'SALES_BEHIND',
          severity: 'warning',
          branchId: b.id,
          branchName: b.name,
          at: a.createdAt.toISOString(),
          link: `/panel?sube=${b.id}`,
          data: { net: a.net, expected: a.expected ?? null },
        });
      }
    }
    return out;
  }

  /** Önümüzdeki 48 saatte başlayacak, hâlâ açık vardiyalar; şube başına bir satır. */
  private async openShifts(tx: Tx, access: Access, q: TodayQuery, now: Date): Promise<AttentionItem[]> {
    const where = this.managerWhere(access, 'SHIFT_MANAGE', q.branchId);
    if (!where) return [];
    const rows = await tx.openShift.findMany({
      where: { status: 'OPEN', startsAt: { gt: now, lte: new Date(now.getTime() + OPEN_SHIFT_HORIZON_HOURS * HOUR) }, branch: where },
      select: { id: true, branchId: true, startsAt: true, branch: { select: { name: true } }, _count: { select: { applications: true } } },
      orderBy: { startsAt: 'asc' },
    });
    const groups = new Map<string, typeof rows>();
    for (const r of rows) groups.set(r.branchId, [...(groups.get(r.branchId) ?? []), r]);
    return [...groups.values()].map((g) => ({
      id: `open-shift:${g[0].branchId}`,
      kind: 'OPEN_SHIFT' as const,
      severity: 'warning' as const,
      branchId: g[0].branchId,
      branchName: g[0].branch.name,
      // Süregelen bir durum: anı "şimdi".
      at: now.toISOString(),
      link: '/panel/acik-vardiyalar',
      data: { count: g.length, firstStartsAt: g[0].startsAt.toISOString(), applicants: g.reduce((a, r) => a + r._count.applications, 0) },
    }));
  }

  /** Çıkışı unutulmuş olabilecek kayıtlar ve sınırını aşan molalar. */
  private async attendance(tx: Tx, access: Access, q: TodayQuery, now: Date): Promise<AttentionItem[]> {
    const where = this.managerWhere(access, 'ATTENDANCE_MANAGE', q.branchId);
    if (!where) return [];
    const rows = await tx.attendanceRecord.findMany({
      where: {
        OR: [{ clockOutAt: null }, { clockOutMissing: true }],
        clockInAt: { gte: new Date(now.getTime() - MISSING_CLOCK_OUT_MAX_DAYS * 24 * HOUR), lte: now },
        branch: where,
      },
      select: {
        id: true,
        branchId: true,
        clockInAt: true,
        clockOutMissing: true,
        branch: { select: { name: true } },
        membership: { select: { user: { select: { fullName: true } } } },
        breaks: { where: { endedAt: null }, select: { id: true, startedAt: true, limitMinutes: true } },
      },
    });
    const out: AttentionItem[] = [];
    for (const r of rows) {
      const personName = r.membership.user.fullName;
      if (r.clockOutMissing || isMissingClockOut(r.clockInAt, now)) {
        out.push({
          id: `clock-out:${r.id}`,
          kind: 'MISSING_CLOCK_OUT',
          severity: 'warning',
          branchId: r.branchId,
          branchName: r.branch.name,
          at: r.clockInAt.toISOString(),
          link: '/panel/giris-cikis',
          data: { personName, clockInAt: r.clockInAt.toISOString() },
        });
        continue;
      }
      for (const b of r.breaks) {
        const over = breakOverMinutes(b.startedAt, b.limitMinutes, now);
        if (over === null) continue;
        out.push({
          id: `break:${b.id}`,
          kind: 'BREAK_OVER',
          severity: 'warning',
          branchId: r.branchId,
          branchName: r.branch.name,
          at: b.startedAt.toISOString(),
          link: '/panel/giris-cikis',
          data: { personName, overMinutes: over, limitMinutes: b.limitMinutes },
        });
      }
    }
    return out;
  }

  /** Dün ve bugünün farklı çıkan kör sayımları (sayım ekranındaki hesapla). */
  private async countDiffs(access: Access, q: TodayQuery, now: Date): Promise<AttentionItem[]> {
    const scope = access.scopeOf('COUNT_MANAGE');
    if (!scope || scope === 'OWN') return [];
    const today = dayIn(now, DEFAULT_TZ);
    const report = await this.counts.report(access, { from: addDays(today, -1), to: today, flagged: 'true', branchId: q.branchId });
    return report.sessions
      .filter((s) => s.status === 'ACTIVE')
      .map((s) => ({
        id: `count:${s.id}`,
        kind: 'COUNT_DIFF' as const,
        severity: countSeverity(s.summary.cashDifference),
        branchId: s.branchId,
        branchName: s.branchName,
        at: new Date(s.submittedAt).toISOString(),
        link: '/panel/sayim',
        data: {
          cashDifference: s.summary.cashDifference,
          flagged: s.summary.flagged,
          countedBy: s.countedBy.name,
          templateName: s.templateName,
          businessDate: s.businessDate,
        },
      }));
  }

  /** Kararınızı bekleyen vardiya talepleri; şube başına bir satır. */
  private async requests(access: Access, q: TodayQuery): Promise<AttentionItem[]> {
    const scope = access.scopeOf('SHIFT_MANAGE');
    if (!scope || scope === 'OWN') return [];
    const list = (await this.shiftRequests.list(access, { state: 'OPEN', branchId: q.branchId })).filter((r) => r.status === 'PENDING' && r.canDecide);
    const groups = new Map<string, typeof list>();
    for (const r of list) groups.set(r.branchId, [...(groups.get(r.branchId) ?? []), r]);
    return [...groups.values()].map((g) => ({
      id: `shift-requests:${g[0].branchId}`,
      kind: 'SHIFT_REQUESTS' as const,
      severity: 'info' as const,
      branchId: g[0].branchId,
      branchName: g[0].branchName,
      at: new Date(Math.max(...g.map((r) => new Date(r.createdAt).getTime()))).toISOString(),
      link: '/panel/vardiya-talepleri',
      data: { count: g.length },
    }));
  }

  /** Onay bekleyen izin talepleri (tek satır). */
  private async leaveRequests(access: Access, q: TodayQuery): Promise<AttentionItem[]> {
    if (q.branchId) return [];
    const scope = access.scopeOf('LEAVE_APPROVE');
    if (!scope || scope === 'OWN') return [];
    const list = (await this.leaves.list(access, { status: 'PENDING' })).filter((l) => l.canDecide);
    if (!list.length) return [];
    const first = [...list].sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    return [
      {
        id: 'leave-requests',
        kind: 'LEAVE_REQUESTS',
        severity: 'info',
        branchId: null,
        branchName: null,
        at: new Date(Math.max(...list.map((l) => new Date(l.createdAt).getTime()))).toISOString(),
        link: '/panel/izinler',
        data: { count: list.length, personName: list.length === 1 ? first.personName : null, firstStart: first.startDate },
      },
    ];
  }
}
