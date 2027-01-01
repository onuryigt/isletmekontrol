import { BadRequestException, ForbiddenException, HttpException, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { LEAVE_TYPE_LABEL } from '../notifications/format';
import { PrismaService } from '../db/prisma.service';
import { AttendanceCorrectionsService } from './attendance-corrections.service';
import { DAY } from './dates';
import { LeavesService } from './leaves.service';
import { OpenShiftsService } from './open-shifts.service';
import { OperationalRequestsService } from './operational-requests.service';
import { t } from '../i18n/dictionary';
import { currentLanguage } from '../i18n/language';
import { durationText, isoDate, OvertimeService } from './overtime.service';
import { OvertimeYearService } from './overtime-year.service';
import { ApprovalTab, APPROVAL_TABS, BulkApprovalDto, DecideApprovalDto } from './phase41.dto';
import { ShiftRequestsService } from './shift-requests.service';
import { labelText, replyText } from '../i18n/label-text';
import { tmsg } from '../i18n/msg';

/** Sekmeler: ad ve karar için gereken yetki. */
export const APPROVAL_TAB: Record<ApprovalTab, { label: string; permission: string; bulkable: boolean }> = {
  leaves: { label: 'İzin talepleri', permission: 'LEAVE_APPROVE', bulkable: true },
  'shift-requests': { label: 'Vardiya talepleri', permission: 'SHIFT_MANAGE', bulkable: true },
  'open-shifts': { label: 'Açık vardiya başvuruları', permission: 'SHIFT_MANAGE', bulkable: false },
  overtime: { label: 'Fazla mesai', permission: 'ATTENDANCE_MANAGE', bulkable: true },
  corrections: { label: 'Giriş-çıkış düzeltmeleri', permission: 'ATTENDANCE_MANAGE', bulkable: true },
  operational: { label: 'Gün içi talepler', permission: 'ATTENDANCE_MANAGE', bulkable: true },
};

const SHIFT_REQUEST_LABEL: Record<string, string> = { CHANGE: 'Saat değişikliği', SWAP: 'Vardiya takası', HANDOVER: 'Vardiya devri' };

export type ApprovalItem = {
  /** Karar verilecek kaydın kimliği (açık vardiyada başvurunun kimliği). */
  id: string;
  tab: ApprovalTab;
  kind: string;
  kindLabel: string;
  membershipId: string | null;
  personName: string;
  branchName: string;
  /** Ne istendiği, tek satır (saat içermez; saatler aşağıdaki alanlardan biçimlenir). */
  detail: string;
  /** Saat aralığı (vardiya, kayıt) ya da gün aralığı (izin, çalışma günü). */
  startsAt: Date | string | null;
  endsAt: Date | string | null;
  date: string | null;
  endDate: string | null;
  /** Fazla mesai ve gün içi taleplerde istenen dakika (düzelterek onay için). */
  minutes: number | null;
  note: string | null;
  /** Karar öncesi bilinmesi gereken durum (çakışma, engel). */
  warning: string | null;
  createdAt: Date;
  expiresAt: Date | string | null;
  canDecide: boolean;
  bulkable: boolean;
  /** Ayrıntı sayfası. */
  link: string;
  openShiftId: string | null;
  /** Reddederken neden yazmak zorunlu mu? (izin talepleri) */
  rejectReasonRequired: boolean;
};

const failure = (e: unknown) => (e instanceof HttpException ? (typeof e.getResponse() === 'object' ? ((e.getResponse() as { message?: string | string[] }).message ?? e.message) : e.message) : null);

/**
 * Birleşik onay kutusu (41. aşama): izin, vardiya talebi, açık vardiya
 * başvurusu, fazla mesai, giriş-çıkış düzeltmesi ve gün içi talepler tek
 * listede. Her sekme kendi servisinin kapsam ve yetki kurallarıyla okunur ve
 * karar yine o servisten geçer; burada ayrı bir yetki yolu yoktur.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly db: PrismaService,
    private readonly leaves: LeavesService,
    private readonly shiftRequests: ShiftRequestsService,
    private readonly openShifts: OpenShiftsService,
    private readonly overtime: OvertimeService,
    private readonly corrections: AttendanceCorrectionsService,
    private readonly operational: OperationalRequestsService,
    private readonly overtimeYear: OvertimeYearService,
  ) {}

  private available(access: Access, tab: ApprovalTab) {
    return access.has(APPROVAL_TAB[tab].permission);
  }

  /** `counting`: sayaç her panel sayfasında okunur; yıllık fazla mesai hesabı orada yapılmaz. */
  private async load(access: Access, tab: ApprovalTab, counting = false): Promise<ApprovalItem[]> {
    if (!this.available(access, tab)) return [];
    const base = { tab, bulkable: APPROVAL_TAB[tab].bulkable, startsAt: null, endsAt: null, date: null, endDate: null, minutes: null, warning: null, expiresAt: null, openShiftId: null, rejectReasonRequired: false };
    switch (tab) {
      case 'leaves': {
        const rows = await this.leaves.list(access, { status: 'PENDING' });
        return rows.map((r) => ({
          ...base,
          id: r.id,
          kind: r.type,
          kindLabel: labelText(LEAVE_TYPE_LABEL[r.type]) ?? labelText('İzin'),
          membershipId: r.membershipId,
          personName: r.personName,
          branchName: r.branchNames.join(', '),
          detail: replyText(tmsg('{n} gün', { n: r.days })),
          date: r.startDate,
          endDate: r.endDate,
          note: r.note,
          warning:
            [
              r.shiftConflicts ? replyText(tmsg('Bu günlerde {n} planlı vardiyası var.', { n: r.shiftConflicts })) : null,
              r.overlaps.length ? replyText(tmsg('Aynı günlerde {n} kişi daha izinli ya da izin istiyor.', { n: r.overlaps.length })) : null,
            ]
              .filter(Boolean)
              .join(' ') || null,
          createdAt: r.createdAt,
          canDecide: r.canDecide,
          rejectReasonRequired: r.rejectReasonRequired,
          link: '/panel/izinler',
        }));
      }
      case 'shift-requests': {
        const rows = await this.shiftRequests.list(access, { state: 'OPEN' });
        return rows
          .filter((r) => r.status === 'PENDING')
          .map((r) => ({
            ...base,
            id: r.id,
            kind: r.type,
            kindLabel: labelText(SHIFT_REQUEST_LABEL[r.type]) ?? labelText('Vardiya talebi'),
            membershipId: r.requesterId,
            personName: r.requesterName,
            branchName: r.targetBranchName ? new Intl.ListFormat(currentLanguage(), { type: 'conjunction' }).format([r.branchName, r.targetBranchName]) : r.branchName,
            detail: replyText(r.type === 'CHANGE' ? 'Vardiya saatinin değişmesini istiyor' : tmsg(r.type === 'SWAP' ? '{ad} ile takas' : '{ad} devralacak', { ad: r.targetName ?? labelText('İş arkadaşı') })),
            startsAt: r.type === 'CHANGE' && r.requestedStartsAt ? r.requestedStartsAt : r.shift.startsAt,
            endsAt: r.type === 'CHANGE' && r.requestedEndsAt ? r.requestedEndsAt : r.shift.endsAt,
            note: r.note,
            warning: replyText(r.problem),
            createdAt: r.createdAt,
            expiresAt: r.expiresAt,
            canDecide: r.canDecide,
            link: '/panel/vardiya-talepleri',
          }));
      }
      case 'open-shifts': {
        const rows = await this.openShifts.list(access, { state: 'OPEN' });
        return rows.flatMap((r) =>
          r.applications
            .filter((a) => a.status === 'APPLIED')
            .map((a) => ({
              ...base,
              id: a.id,
              kind: 'OPEN_SHIFT',
              kindLabel: labelText('Açık vardiya başvurusu'),
              membershipId: a.membershipId,
              personName: a.fullName,
              branchName: r.branchName,
              detail: replyText(r.applicantCount > 1 ? tmsg('{n} başvurudan biri', { n: r.applicantCount }) : 'Tek başvuru'),
              startsAt: r.startsAt,
              endsAt: r.endsAt,
              note: a.note,
              warning: replyText(a.conflict ?? (a.availability?.status === 'UNAVAILABLE' ? a.availability.message : null)),
              createdAt: a.createdAt,
              expiresAt: r.startsAt,
              canDecide: !a.conflict,
              unavailable: a.availability?.status === 'UNAVAILABLE',
              link: '/panel/acik-vardiyalar',
              openShiftId: r.id,
            })),
        );
      }
      case 'overtime': {
        const now = Date.now();
        const rows = await this.overtime.pending(access, { from: isoDate(new Date(now - 300 * DAY)), to: isoDate(new Date(now + DAY)) });
        const limits = counting ? new Map<string, string>() : await this.overtimeYear.warnings(access, rows.filter((r) => r.canDecide).map((r) => r.membershipId));
        return rows.map((r) => ({
          ...base,
          id: r.id,
          kind: r.source,
          kindLabel: labelText('Fazla mesai'),
          membershipId: r.membershipId,
          personName: r.personName,
          branchName: r.branchName,
          detail: `${durationText(r.declaredMinutes)} (${r.sourceLabel.toLocaleLowerCase(currentLanguage())})`,
          date: r.workDate,
          minutes: r.declaredMinutes,
          note: r.note,
          warning: limits.get(r.membershipId) ?? null,
          createdAt: r.createdAt,
          canDecide: r.canDecide,
          link: '/panel/fazla-mesai',
        }));
      }
      case 'corrections': {
        const rows = await this.corrections.list(access, { status: 'PENDING' });
        return rows.map((r) => ({
          ...base,
          id: r.id,
          kind: r.kind,
          kindLabel: labelText(r.kind === 'CREATE' ? 'Eksik kayıt' : 'Saat düzeltme'),
          membershipId: r.membershipId,
          personName: r.personName,
          branchName: r.branchName,
          detail: replyText(r.kind === 'CREATE' ? 'Eksik giriş-çıkış kaydının eklenmesini istiyor' : 'Giriş-çıkış saatinin düzeltilmesini istiyor'),
          startsAt: r.newValues?.clockInAt ?? null,
          endsAt: r.newValues?.clockOutAt ?? null,
          note: r.reason,
          createdAt: r.createdAt,
          canDecide: r.canDecide,
          // Kaydın günü açılır; gün, bakan kişinin saat diliminde bulunur.
          link: '/panel/giris-cikis' + (r.newValues?.clockInAt ? '?an=' + encodeURIComponent(r.newValues.clockInAt) : ''),
        }));
      }
      case 'operational': {
        const rows = await this.operational.list(access, { status: 'PENDING' });
        return rows.map((r) => ({
          ...base,
          id: r.id,
          kind: r.kind,
          kindLabel: r.kindLabel,
          membershipId: r.membershipId,
          personName: r.personName,
          branchName: r.branchName,
          detail: r.minutes ? durationText(r.minutes) : replyText('Süre belirtilmedi'),
          date: r.workDate,
          minutes: r.minutes,
          note: r.note,
          createdAt: r.createdAt,
          expiresAt: r.expiresAt,
          canDecide: r.canDecide,
          link: '/panel/onaylar?sekme=gun-ici',
        }));
      }
    }
  }

  /**
   * Hesapta bekleyen kaydı olan sekmeler. Sayaç her panel sayfasında istenir; çoğu gün
   * sekmelerin çoğu boştur ve boş sekmenin kişi, şube, çakışma sorguları hiç açılmaz.
   * Kişinin kapsamına bakmaz: dolu görünen sekme kendi servisinden okunur.
   */
  private async waiting(access: Access): Promise<Set<ApprovalTab>> {
    const [row] = await this.db.run(access, (tx) => tx.$queryRaw<Record<ApprovalTab, boolean>[]>`
      SELECT EXISTS (SELECT 1 FROM leave_requests WHERE account_id = ${access.accountId}::uuid AND status = 'PENDING') AS "leaves",
             EXISTS (SELECT 1 FROM shift_change_requests WHERE account_id = ${access.accountId}::uuid AND status = 'PENDING') AS "shift-requests",
             EXISTS (SELECT 1 FROM open_shift_applications WHERE account_id = ${access.accountId}::uuid AND status = 'APPLIED') AS "open-shifts",
             EXISTS (SELECT 1 FROM overtime_records WHERE account_id = ${access.accountId}::uuid AND status = 'PENDING') AS "overtime",
             EXISTS (SELECT 1 FROM attendance_corrections WHERE account_id = ${access.accountId}::uuid AND status = 'PENDING') AS "corrections",
             EXISTS (SELECT 1 FROM operational_requests WHERE account_id = ${access.accountId}::uuid AND status = 'PENDING') AS "operational"`);
    return new Set(APPROVAL_TABS.filter((k) => row![k]));
  }

  /** Sekme sayaçları: yalnızca bu kişinin karar verebileceği bekleyen işler sayılır. */
  async summary(access: Access) {
    const tabs = [];
    const waiting = APPROVAL_TABS.some((k) => this.available(access, k)) ? await this.waiting(access) : new Set<ApprovalTab>();
    for (const key of APPROVAL_TABS) {
      const available = this.available(access, key);
      const items = available && waiting.has(key) ? await this.load(access, key, true) : [];
      tabs.push({ key, label: t(currentLanguage(), APPROVAL_TAB[key].label), available, count: items.filter((i) => i.canDecide).length, bulkable: APPROVAL_TAB[key].bulkable });
    }
    return { total: tabs.reduce((s, t) => s + t.count, 0), tabs };
  }

  async list(access: Access, tab?: ApprovalTab) {
    const tabs = tab ? [tab] : [...APPROVAL_TABS];
    if (tab && !this.available(access, tab)) throw new ForbiddenException('Bu onay türünü görme yetkiniz yok.');
    const items: ApprovalItem[] = [];
    for (const t of tabs) items.push(...(await this.load(access, t)));
    items.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    return { items, count: items.filter((i) => i.canDecide).length };
  }

  async decide(access: Access, dto: DecideApprovalDto) {
    if (!this.available(access, dto.tab)) throw new ForbiddenException('Bu onay türünde karar verme yetkiniz yok.');
    const note = dto.note || undefined;
    switch (dto.tab) {
      case 'leaves':
        await this.leaves.decide(access, dto.id, { decision: dto.decision, note });
        break;
      case 'shift-requests':
        await this.shiftRequests.decide(access, dto.id, { decision: dto.decision, note });
        break;
      case 'open-shifts':
        if (dto.decision !== 'APPROVED') throw new BadRequestException('Açık vardiya başvurusu tek tek reddedilmez. Başka bir başvuruyu seçin ya da açık vardiyayı yayından kaldırın.');
        if (!dto.openShiftId) throw new BadRequestException('Başvurunun ait olduğu açık vardiya belirtilmeli.');
        await this.openShifts.select(access, dto.openShiftId, { applicationId: dto.id, allowUnavailable: dto.allowUnavailable });
        break;
      case 'overtime':
        await this.overtime.decide(access, dto.id, { decision: dto.decision, approvedMinutes: dto.decision === 'APPROVED' ? dto.minutes : undefined, note });
        break;
      case 'corrections':
        await this.corrections.decide(access, dto.id, { decision: dto.decision, note });
        break;
      case 'operational':
        await this.operational.decide(access, dto.id, { decision: dto.decision, grantedMinutes: dto.decision === 'APPROVED' ? dto.minutes : undefined, note });
        break;
    }
    return { ok: true, tab: dto.tab, id: dto.id, decision: dto.decision };
  }

  /** Toplu yanıt: her kayıt kendi işleminde; biri hata verirse diğerleri sürer. */
  async bulk(access: Access, dto: BulkApprovalDto) {
    if (!this.available(access, dto.tab)) throw new ForbiddenException('Bu onay türünde karar verme yetkiniz yok.');
    if (!APPROVAL_TAB[dto.tab].bulkable) throw new BadRequestException('Açık vardiya başvuruları toplu yanıtlanamaz; her vardiya için bir kişi seçilir.');
    const results: { id: string; ok: boolean; message: string | null }[] = [];
    for (const id of [...new Set(dto.ids)]) {
      try {
        await this.decide(access, { tab: dto.tab, id, decision: dto.decision, note: dto.note });
        results.push({ id, ok: true, message: null });
      } catch (e) {
        const message = failure(e);
        if (message === null) throw e;
        results.push({ id, ok: false, message: Array.isArray(message) ? message.map((m) => replyText(m)).join(' ') : replyText(message) });
      }
    }
    const done = results.filter((r) => r.ok).length;
    return { tab: dto.tab, decision: dto.decision, done, failed: results.length - done, results };
  }
}
