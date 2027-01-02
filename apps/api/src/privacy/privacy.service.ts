/**
 * KVKK araçları.
 *
 *  - Kişisel veri dışa aktarma: giriş yapmış herkes, bütün hesaplardaki
 *    kendi kayıtlarını JSON olarak indirir.
 *  - Hesap verisi dışa aktarma: hesap sahibi, hesabın bütün verisini indirir.
 *  - Hesap kapatma: sahip, parolasını ve hesabın adını yazarak talep eder.
 *    Hesap hemen salt okunur olur, abonelik dönem sonunda biter, veriler
 *    `ACCOUNT_DELETION_GRACE_DAYS` (varsayılan 30) gün sonra kalıcı silinir.
 *    Bu süre içinde talep geri alınabilir.
 *  - Kişisel hesabı silme: kişi bilgileri anonimleştirilir, giriş kapanır.
 *    İşyeri kayıtları (giriş-çıkış, vardiya, izin) işverenin yasal saklama
 *    yükümlülüğü için kalır; kimlik bilgisi yerine "Silinmiş kullanıcı" görünür.
 */
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomBytes } from 'node:crypto';

import { Access } from '../access/access';
import { accountSettingsExport, ownAccountSettingsExport } from '../account/account-export';
import { apiAccessExport } from '../api-access/privacy-export';
import { audit } from '../audit/audit';
import { hashPassword, verifyPassword } from '../auth/password';
import { PAYMENT_PROVIDER, PaymentProvider } from '../billing/payment-provider';
import { PrismaService, Tx } from '../db/prisma.service';
import { BRIEF_KIND } from '../notifications/assistant-brief';
import { NotificationsService } from '../notifications/notifications.service';
import { accountPersonnelExport, ownPersonnelFile } from '../personnel/personnel-export';
import { PersonnelFileStorage } from '../personnel/personnel-file-storage';
import { AvatarStorage } from '../auth/avatar-storage';
import { financeExport } from '../finance/finance-export';
import { stockExport } from '../stock/stock-export';
import { aiExport, ownAiExport } from '../ai/ai-export';
import { einvoiceExport, loyaltyExport } from '../loyalty/loyalty-export';
import { inspectionExport } from '../inspections/inspection-export';
import { CloseAccountDto, DeleteMeDto } from './privacy.dto';
import { TaskPhotoStorage } from '../workforce/task-photo-storage';
import { t } from '../i18n/dictionary';
import { emailText, loginTypeOf } from '../members/login-type';

const DAY = 86_400_000;
/** Çok satışlı hesabın zincirleme silinmesi varsayılan 5 saniyeyi aşar; sığmazsa hesap hiç silinemez. */
const PURGE_TIMEOUT_MS = 120_000;
export const EXPORT_FORMAT_VERSION = 1;

export function deletionGraceDays(env: NodeJS.ProcessEnv = process.env): number {
  const n = Number(env.ACCOUNT_DELETION_GRACE_DAYS ?? 30);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 30;
}

const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase('tr') === b.trim().toLocaleLowerCase('tr');

/** Kişinin çağrıldığı eğitim oturumları: katılımı, puanı ve kendi yazdıkları. */
async function ownTrainingSessions(tx: Tx, membershipId: string) {
  const rows = await tx.trainingSessionAttendee.findMany({
    where: { membershipId },
    select: { sessionId: true, rsvp: true, declineReason: true, checkedInAt: true, absentAt: true, score: true, rating: true, feedback: true },
    orderBy: { createdAt: 'asc' },
  });
  const sessions = await tx.trainingSession.findMany({ where: { id: { in: rows.map((r) => r.sessionId) } }, select: { id: true, title: true, startsAt: true } });
  const byId = new Map(sessions.map((x) => [x.id, x]));
  return rows.map(({ sessionId, ...r }) => ({ title: byId.get(sessionId)?.title ?? null, startsAt: byId.get(sessionId)?.startsAt ?? null, ...r }));
}

@Injectable()
export class PrivacyService {
  private readonly logger = new Logger('Privacy');

  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(PAYMENT_PROVIDER) private readonly payments: PaymentProvider,
    private readonly photos: TaskPhotoStorage,
    private readonly personnelFiles: PersonnelFileStorage,
    private readonly avatars: AvatarStorage,
  ) {}

  // ---------------------------------------------------------------------------
  // Dışa aktarma
  // ---------------------------------------------------------------------------

  /** Kişinin bütün hesaplardaki kendi verisi. */
  async exportMe(userId: string, now = new Date()) {
    const { user, memberships, security } = await this.db.run({ userId }, async (tx) => ({
      user: await tx.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          phone: true,
          phoneVerifiedAt: true,
          fullName: true,
          createdAt: true,
          updatedAt: true,
          passwordChangedAt: true,
          // Profil fotoğrafı (53. aşama): dosyanın kendisi değil, türü ve yüklenme zamanı.
          avatarMime: true,
          avatarUpdatedAt: true,
          legalAcceptances: { select: { document: true, version: true, acceptedAt: true, ip: true }, orderBy: { acceptedAt: 'asc' } },
        },
      }),
      memberships: await tx.membership.findMany({ where: { userId }, select: { accountId: true } }),
      security: await ownAccountSettingsExport(tx, userId),
    }));
    if (!user) throw new UnauthorizedException();
    const accounts = [];
    for (const { accountId } of memberships) {
      accounts.push(
        await this.db.run({ userId, accountId }, async (tx) => {
          const m = await tx.membership.findFirst({
            where: { userId },
            include: {
              account: { select: { id: true, name: true } },
              role: { select: { name: true } },
              units: { select: { business: { select: { name: true } }, branch: { select: { name: true } } } },
            },
          });
          if (!m) return null;
          const mid = m.id;
          const personnelFile = await ownPersonnelFile(tx, accountId, m);
          const [shifts, attendance, tasks, leaves, shiftRequests, notifications, payRates, notificationPreferences, availability, fixedShifts, openShiftApplications] = await Promise.all([
            tx.shift.findMany({ where: { membershipId: mid }, select: { startsAt: true, endsAt: true, note: true, branch: { select: { name: true } } }, orderBy: { startsAt: 'asc' } }),
            tx.attendanceRecord.findMany({
              where: { membershipId: mid },
              select: {
                clockInAt: true,
                clockOutAt: true,
                clockInLat: true,
                clockInLng: true,
                clockInDistanceM: true,
                clockOutLat: true,
                clockOutLng: true,
                clockOutDistanceM: true,
                source: true,
                note: true,
                branch: { select: { name: true } },
                breaks: { select: { startedAt: true, endedAt: true, paid: true, source: true, breakType: { select: { name: true } } }, orderBy: { startedAt: 'asc' } },
              },
              orderBy: { clockInAt: 'asc' },
            }),
            tx.task.findMany({
              where: { OR: [{ assigneeId: mid }, { createdById: userId }, { completedById: userId }, { submittedById: userId }] },
              select: {
                title: true,
                description: true,
                status: true,
                dueAt: true,
                plannedStartAt: true,
                startedAt: true,
                completedAt: true,
                completionNote: true,
                submittedAt: true,
                approvedAt: true,
                returnedAt: true,
                returnReason: true,
                rating: true,
                reviewComment: true,
                reviewedAt: true,
                createdAt: true,
                branch: { select: { name: true } },
              },
              orderBy: { createdAt: 'asc' },
            }),
            tx.leaveRequest.findMany({
              where: { membershipId: mid },
              select: {
                type: true,
                startDate: true,
                endDate: true,
                startMinute: true,
                endMinute: true,
                workDays: true,
                note: true,
                status: true,
                decidedAt: true,
                decisionNote: true,
                cancelledAt: true,
                cancelNote: true,
                createdAt: true,
              },
              orderBy: { startDate: 'asc' },
            }),
            tx.shiftChangeRequest.findMany({
              where: { OR: [{ requesterId: mid }, { targetMembershipId: mid }] },
              select: {
                type: true,
                status: true,
                requesterId: true,
                requestedStartsAt: true,
                requestedEndsAt: true,
                note: true,
                peerRespondedAt: true,
                decidedAt: true,
                decisionNote: true,
                expiredReason: true,
                createdAt: true,
                branch: { select: { name: true } },
                targetBranch: { select: { name: true } },
              },
              orderBy: { createdAt: 'asc' },
            }),
            tx.notification.findMany({
              where: { membershipId: mid },
              select: { kind: true, title: true, body: true, readAt: true, createdAt: true },
              orderBy: { createdAt: 'asc' },
            }),
            tx.memberPayRate.findMany({
              where: { membershipId: mid },
              select: { payType: true, amount: true, monthlyHours: true, effectiveFrom: true },
              orderBy: { effectiveFrom: 'asc' },
            }),
            tx.notificationPreference.findFirst({
              where: { membershipId: mid },
              select: {
                mutedInApp: true,
                mutedPush: true,
                emailOn: true,
                assistantBriefHour: true,
                assistantBriefRisksOnly: true,
                assistantBriefNextAt: true,
                assistantMonthlyComment: true,
                assistantMonthlyNextAt: true,
                quietEnabled: true,
                quietStart: true,
                quietEnd: true,
                quietTimeZone: true,
                quietMode: true,
                updatedAt: true,
              },
            }),
            tx.availabilitySlot.findMany({
              where: { membershipId: mid },
              select: { weekday: true, date: true, startMinute: true, endMinute: true, kind: true, note: true, createdAt: true },
              orderBy: [{ weekday: 'asc' }, { date: 'asc' }, { startMinute: 'asc' }],
            }),
            tx.fixedShift.findMany({
              where: { membershipId: mid },
              select: { weekday: true, startMinute: true, endMinute: true, startsOn: true, endsOn: true, note: true, taskTitle: true, taskDescription: true, createdAt: true, branch: { select: { name: true } } },
              orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
            }),
            tx.openShiftApplication.findMany({
              where: { membershipId: mid },
              select: {
                status: true,
                note: true,
                decidedAt: true,
                createdAt: true,
                openShift: { select: { startsAt: true, endsAt: true, branch: { select: { name: true } } } },
              },
              orderBy: { createdAt: 'asc' },
            }),
          ]);
          // İzin bakiyesi ve çalışma koşulları (40. aşama).
          const [workConditions, leaveAdjustments, weeklyOffDays] = await Promise.all([
            tx.workCondition.findMany({
              where: { membershipId: mid },
              select: { effectiveFrom: true, weeklyDays: true, dailyMinutes: true, paidWeeklyOff: true, annualLeaveDays: true, overtimeRatePct: true, note: true, createdAt: true },
              orderBy: { effectiveFrom: 'asc' },
            }),
            tx.leaveBalanceAdjustment.findMany({
              where: { membershipId: mid },
              select: { effectiveOn: true, days: true, kind: true, note: true, createdAt: true },
              orderBy: { effectiveOn: 'asc' },
            }),
            tx.weeklyOffDay.findMany({
              where: { membershipId: mid },
              select: { day: true, note: true, createdAt: true },
              orderBy: { day: 'asc' },
            }),
          ]);
          // Belge onayı (45. aşama): kişinin verdiği okundu onayları ile soru ve itirazları.
          const [ackConfirmations, ackResponses] = await Promise.all([
            tx.ackDocumentConfirmation.findMany({
              where: { membershipId: mid },
              select: {
                versionNumber: true,
                personName: true,
                statement: true,
                contentHash: true,
                method: true,
                openedAt: true,
                confirmedAt: true,
                ip: true,
                userAgent: true,
                document: { select: { title: true } },
              },
              orderBy: { confirmedAt: 'asc' },
            }),
            tx.ackDocumentResponse.findMany({
              where: { membershipId: mid },
              select: { kind: true, note: true, versionNumber: true, createdAt: true, answer: true, answeredAt: true, document: { select: { title: true } } },
              orderBy: { createdAt: 'asc' },
            }),
          ]);
          // Duyurular (42. aşama): kişiye gelen duyurular ve okunma zamanı.
          const announcements = await tx.announcementRecipient.findMany({
            where: { membershipId: mid },
            select: { readAt: true, createdAt: true, announcement: { select: { title: true, body: true, sentAt: true, createdByName: true } } },
            orderBy: { createdAt: 'asc' },
          });
          // Yazdığı ve devraldığı vardiya devirleri.
          const shiftHandovers = await tx.shiftHandover.findMany({
            where: { createdById: userId },
            select: { note: true, createdAt: true, withdrawnAt: true, branch: { select: { name: true } }, items: { select: { text: true, urgent: true, doneAt: true }, orderBy: { position: 'asc' } } },
            orderBy: { createdAt: 'asc' },
          });
          const shiftHandoverReceipts = await tx.shiftHandoverReceipt.findMany({ where: { userId }, select: { receivedAt: true, handover: { select: { createdAt: true, branch: { select: { name: true } } } } }, orderBy: { receivedAt: 'asc' } });
          // Yüz yüze eğitimleri (puanıyla) ve şube adına açtığı denetim itirazları.
          const trainingSessions = await ownTrainingSessions(tx, mid);
          const inspectionAppeals = await tx.inspectionAppeal.findMany({
            where: { createdById: userId },
            select: { reason: true, status: true, createdAt: true, decidedAt: true, decisionNote: true },
            orderBy: { createdAt: 'asc' },
          });
          const inspectionResponses = await tx.inspectionResponse.findMany({ where: { createdById: userId }, select: { note: true, createdAt: true, updatedAt: true }, orderBy: { createdAt: 'asc' } });
          const inspectionSignatures = await tx.inspectionSignature.findMany({ where: { signedById: userId }, select: { role: true, strokes: true, scorePct: true, signedAt: true }, orderBy: { signedAt: 'asc' } });
          // Yapay zekâ (56. aşama): kişinin kendi asistan konuşmaları, bağlantıları ve planlama sınırları.
          const ai = await ownAiExport(tx, mid);
          return {
            account: m.account,
            role: m.role.name,
            status: m.status,
            joinedAt: m.createdAt,
            workplaces: m.units.map((u) => u.branch?.name ?? u.business?.name ?? ''),
            personnelFile,
            shifts: shifts.map(({ branch, ...s }) => ({ ...s, branch: branch.name })),
            attendance: attendance.map(({ branch, ...a }) => ({ ...a, branch: branch.name })),
            tasks: tasks.map(({ branch, ...t }) => ({ ...t, branch: branch.name })),
            leaveRequests: leaves,
            workConditions,
            leaveBalanceAdjustments: leaveAdjustments,
            weeklyOffDays,
            shiftRequests: shiftRequests.map(({ branch, requesterId, ...r }) => ({ ...r, branch: branch.name, mine: requesterId === mid })),
            // Kişisel dışa aktarma üyelik kapandıktan sonra da açıktır. Şube cirosunu taşıma.
            notifications: notifications.map(n => n.kind === BRIEF_KIND ? { ...n, title: BRIEF_KIND, body: null } : n),
            announcements,
            shiftHandovers,
            shiftHandoverReceipts,
            trainingSessions,
            inspectionAppeals,
            inspectionResponses,
            inspectionSignatures,
            payRates,
            notificationPreferences,
            availability,
            fixedShifts: fixedShifts.map(({ branch, ...f }) => ({ ...f, branch: branch.name })),
            openShiftApplications: openShiftApplications.map(({ openShift, ...a }) => ({
              ...a,
              startsAt: openShift.startsAt,
              endsAt: openShift.endsAt,
              branch: openShift.branch.name,
            })),
            documentConfirmations: ackConfirmations.map(({ document, ...c }) => ({ ...c, document: document.title })),
            documentResponses: ackResponses.map(({ document, ...r }) => ({ ...r, document: document.title })),
            ai,
          };
        }),
      );
    }
    return {
      format: 'isletme-kisisel-veri',
      version: EXPORT_FORMAT_VERSION,
      exportedAt: now,
      user,
      security,
      accounts: accounts.filter((a) => a !== null),
    };
  }

  /** Hesabın bütün verisi (hesap sahibi). Gizli değerler (parola, bağlantı anahtarları) çıkarılır. */
  async exportAccount(access: Access, now = new Date()) {
    return this.db.run(access, async (tx) => {
      const account = await tx.account.findUniqueOrThrow({
        where: { id: access.accountId },
        select: {
          id: true,
          name: true,
          status: true,
          trialEndsAt: true,
          accessEndsAt: true,
          closureRequestedAt: true,
          deletionScheduledFor: true,
          createdAt: true,
        },
      });
      const [businesses, branches, roles, members, invitations, shifts, attendance, tasks, leaves, shiftRequests, availability, fixedShifts, openShifts, openShiftApplications, subscription, billingProfile, payments, auditLogs, payRates, salesTargets, salesAlerts, branchQuietHours] =
        await Promise.all([
          tx.business.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.branch.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.role.findMany({ include: { permissions: { select: { permission: true, scope: true } } }, orderBy: { createdAt: 'asc' } }),
          tx.membership.findMany({
            include: {
              user: { select: { fullName: true, email: true, phone: true, tillAccountId: true } },
              role: { select: { name: true } },
              units: { select: { businessId: true, branchId: true } },
            },
            orderBy: { createdAt: 'asc' },
          }),
          tx.invitation.findMany({
            select: { id: true, email: true, roleId: true, units: true, invitedById: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true },
          }),
          tx.shift.findMany({ orderBy: { startsAt: 'asc' } }),
          tx.attendanceRecord.findMany({ orderBy: { clockInAt: 'asc' } }),
          tx.task.findMany({ include: { files: { omit: { storageKey: true }, orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'asc' } }),
          tx.leaveRequest.findMany({ orderBy: { startDate: 'asc' } }),
          tx.shiftChangeRequest.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.availabilitySlot.findMany({ orderBy: [{ membershipId: 'asc' }, { createdAt: 'asc' }] }),
          tx.fixedShift.findMany({ orderBy: [{ membershipId: 'asc' }, { weekday: 'asc' }, { startMinute: 'asc' }] }),
          tx.openShift.findMany({ orderBy: { startsAt: 'asc' } }),
          tx.openShiftApplication.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.subscription.findUnique({
            where: { accountId: access.accountId },
            select: {
              status: true,
              period: true,
              branchLimit: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              cancelAtPeriodEnd: true,
              canceledAt: true,
              provider: true,
              paymentMethodLabel: true,
              paymentMethodExpiresAt: true,
              createdAt: true,
            },
          }),
          tx.billingProfile.findUnique({ where: { accountId: access.accountId } }),
          tx.payment.findMany({
            orderBy: { createdAt: 'asc' },
            include: { invoice: { select: { status: true, documentType: true, number: true, ettn: true, issuedAt: true, totalKurus: true } } },
          }),
          tx.auditLog.findMany({ orderBy: { createdAt: 'asc' }, take: 20_000 }),
          tx.memberPayRate.findMany({ orderBy: [{ membershipId: 'asc' }, { effectiveFrom: 'asc' }] }),
          tx.branchSalesTarget.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.branchSalesAlert.findMany({ orderBy: { createdAt: 'asc' } }),
          tx.branchQuietHours.findMany({ orderBy: { updatedAt: 'asc' } }),
        ]);
      const modules = await tx.accountModule.findMany({ select: { module: true, enabled: true, updatedAt: true }, orderBy: { module: 'asc' } });
      const billingCards = await tx.billingCard.findMany({ select: { label: true, expiresAt: true, createdAt: true }, orderBy: { createdAt: 'asc' } });
      const finance = await financeExport(tx);
      const stock = await stockExport(tx);
      const loyalty = await loyaltyExport(tx);
      const einvoice = await einvoiceExport(tx);
      const apiAccess = await apiAccessExport(tx);
      // 56. aşama: yapay zekâ ayarları, kredi hareketleri, konuşmalar (içeriksiz), bağlantılar, planlama sınırları.
      const ai = await aiExport(tx);
      const inspections = await inspectionExport(tx);
      const breakTypes = await tx.breakType.findMany({ orderBy: { createdAt: 'asc' } });
      const attendanceBreaks = await tx.attendanceBreak.findMany({ orderBy: { startedAt: 'asc' } });
      const timesheetSettings = await tx.timesheetSettings.findMany({ orderBy: { createdAt: 'asc' } });
      // 41. aşama: mola kuralları, günlük mola hakları, giriş-çıkış kuralları.
      const breakEntitlementRules = await tx.breakEntitlementRule.findMany({ orderBy: { createdAt: 'asc' } });
      const departments = await tx.department.findMany({ orderBy: { createdAt: 'asc' } });
      const stations = await tx.station.findMany({ orderBy: { createdAt: 'asc' } });
      const quickShifts = await tx.quickShift.findMany({ orderBy: { createdAt: 'asc' } });
      const staffingRules = await tx.staffingRule.findMany({ orderBy: { createdAt: 'asc' } });
      const laborTargets = await tx.branchLaborTarget.findMany({ orderBy: { branchId: 'asc' } });
      const wasteLimits = await tx.branchWasteLimit.findMany({ orderBy: { branchId: 'asc' } });
      const planningRules = await tx.planningRule.findMany({ orderBy: { createdAt: 'asc' } });
      const breakAllowances = await tx.breakAllowance.findMany({ orderBy: { createdAt: 'asc' } });
      const attendancePolicies = await tx.attendancePolicy.findMany({ orderBy: { createdAt: 'asc' } });
      const overtimeRecords = await tx.overtimeRecord.findMany({ orderBy: { createdAt: 'asc' } });
      const attendanceCorrections = await tx.attendanceCorrection.findMany({ orderBy: { createdAt: 'asc' } });
      const operationalRequests = await tx.operationalRequest.findMany({ orderBy: { createdAt: 'asc' } });
      const attendanceCodeLocks = await tx.attendanceCodeLock.findMany({ orderBy: { updatedAt: 'asc' } });
      const holidays = await tx.businessHoliday.findMany({ orderBy: [{ businessId: 'asc' }, { date: 'asc' }] });
      const memberRestDays = await tx.memberRestDay.findMany({ orderBy: { createdAt: 'asc' } });
      const leaveTypeSettings = await tx.leaveTypeSetting.findMany({ orderBy: { type: 'asc' } });
      const leavePolicies = await tx.leavePolicy.findMany();
      const workConditions = await tx.workCondition.findMany({ orderBy: [{ membershipId: 'asc' }, { effectiveFrom: 'asc' }] });
      const leaveBalanceAdjustments = await tx.leaveBalanceAdjustment.findMany({ orderBy: [{ membershipId: 'asc' }, { effectiveOn: 'asc' }] });
      const weeklyOffDays = await tx.weeklyOffDay.findMany({ orderBy: [{ membershipId: 'asc' }, { day: 'asc' }] });
      const shiftTemplates = await tx.shiftTemplate.findMany({ include: { slots: { orderBy: { position: 'asc' } } }, orderBy: { createdAt: 'asc' } });
      const countTemplates = await tx.countTemplate.findMany({ include: { items: { orderBy: { sortOrder: 'asc' } } }, orderBy: { createdAt: 'asc' } });
      // Kalemler ayrı okunur: iç içe yükleme binlerce sayımda PostgreSQL'in yığın sınırını aşar.
      const countSessionRows = await tx.countSession.findMany({ orderBy: { submittedAt: 'asc' } });
      const countEntryRows = await tx.countEntry.findMany({ orderBy: [{ sessionId: 'asc' }, { sortOrder: 'asc' }] });
      const entriesBySession = new Map<string, typeof countEntryRows>();
      for (const e of countEntryRows) entriesBySession.set(e.sessionId, [...(entriesBySession.get(e.sessionId) ?? []), e]);
      const countSessions = countSessionRows.map((cs) => ({ ...cs, entries: entriesBySession.get(cs.id) ?? [] }));
      const bonusPlans = await tx.bonusPlan.findMany({ orderBy: { createdAt: 'asc' } });
      const bonusPayouts = await tx.bonusPayout.findMany({ orderBy: { paidAt: 'asc' } });
      const bonusPointAdjustments = await tx.bonusPointAdjustment.findMany({ orderBy: { createdAt: 'asc' } });
      // Personel ödemeleri (46. aşama): silinenler dahil bütün kayıtlar; belgelerin kendisi değil, türü ve boyutu.
      const staffLedgerEntries = await tx.staffLedgerEntry.findMany({ orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }] });
      const staffLedgerDocuments = await tx.staffLedgerDocument.findMany({ omit: { storageKey: true }, orderBy: { createdAt: 'asc' } });
      const productCategories = await tx.productCategory.findMany({ orderBy: [{ businessId: 'asc' }, { sortOrder: 'asc' }] });
      const posMappings = await tx.posMapping.findMany({ orderBy: [{ sourceId: 'asc' }, { kind: 'asc' }, { externalKey: 'asc' }] });
      const posDayCloses = await tx.posDayClose.findMany({ orderBy: [{ businessDate: 'asc' }, { createdAt: 'asc' }] });
      const saleAlertSettings = await tx.saleAlertSettings.findMany({ orderBy: { createdAt: 'asc' } });
      const saleReviews = await tx.saleReview.findMany({ orderBy: { reviewedAt: 'asc' } });
      // Satış derinliği (38. aşama): rapor grupları ve fiyat değişiklikleri. Fişler gibi silinen kalemler ve sayılmayan ödemeler de dökümde yer almaz.
      const productReportGroups = await tx.productReportGroup.findMany({ include: { items: true }, orderBy: { createdAt: 'asc' } });
      const salePriceChanges = await tx.salePriceChange.findMany({ orderBy: { changedAt: 'asc' } });
      // Belge onayı (45. aşama). Ek dosyaların kendisi dökümde yer almaz; adı, boyutu ve özeti yer alır.
      const ackDocumentTypes = await tx.ackDocumentType.findMany({ orderBy: { createdAt: 'asc' } });
      const ackDocuments = await tx.ackDocument.findMany({ include: { audiences: true }, orderBy: { createdAt: 'asc' } });
      const ackDocumentVersions = await tx.ackDocumentVersion.findMany({ omit: { fileKey: true }, orderBy: [{ documentId: 'asc' }, { number: 'asc' }] });
      const ackDocumentConfirmations = await tx.ackDocumentConfirmation.findMany({ orderBy: { confirmedAt: 'asc' } });
      const ackDocumentResponses = await tx.ackDocumentResponse.findMany({ orderBy: { createdAt: 'asc' } });
      const ackDocumentMarks = await tx.ackDocumentMark.findMany({ orderBy: { createdAt: 'asc' } });
      // Zamanlanmış bildirimler ve duyurular (42. aşama). Görsellerin kendisi dökümde yer almaz.
      const reminderPolicies = await tx.reminderPolicy.findMany({ orderBy: { createdAt: 'asc' } });
      const scheduledNoticeLogs = await tx.scheduledNoticeLog.findMany({ orderBy: { createdAt: 'asc' } });
      const shiftHandovers = await tx.shiftHandover.findMany({ include: { items: { orderBy: { position: 'asc' } }, receipts: { orderBy: { receivedAt: 'asc' } } }, orderBy: { createdAt: 'asc' } });
      const announcements = await tx.announcement.findMany({ omit: { imageKey: true }, orderBy: { createdAt: 'asc' } });
      const announcementRecipients = await tx.announcementRecipient.findMany({ orderBy: { createdAt: 'asc' } });
      const announcementTemplates = await tx.announcementTemplate.findMany({ omit: { imageKey: true }, orderBy: { createdAt: 'asc' } });
      // Görev tanımları (43. aşama): tekrar kuralları, kontrol listesi şablonları ve madde havuzu.
      const taskRecurrences = await tx.taskRecurrence.findMany({ orderBy: { createdAt: 'asc' } });
      const taskTemplates = await tx.taskTemplate.findMany({ orderBy: { createdAt: 'asc' } });
      const taskPoolItems = await tx.taskPoolItem.findMany({ orderBy: { createdAt: 'asc' } });
      // Haftalık özet gönderimleri (53. aşama).
      const weeklySummarySends = await tx.weeklySummarySend.findMany({ orderBy: [{ weekStart: 'asc' }, { createdAt: 'asc' }] });
      // Rehber ilerlemesi ve okunan yenilikler (51. aşama).
      const guideProgress = await tx.guideProgress.findMany({ orderBy: { createdAt: 'asc' } });
      const releaseNoteReads = await tx.releaseNoteRead.findMany({ orderBy: { readAt: 'asc' } });
      // Personel dosyası (39. aşama): kimlik numarası, IBAN ve hesap numarası yalnızca maskeli.
      const personnel = await accountPersonnelExport(tx, access.accountId);
      // Hesap ve ayarlar (54. aşama).
      const settings = await accountSettingsExport(tx);
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'account.exported', entityType: 'ACCOUNT', entityId: access.accountId });
      return {
        format: 'isletme-hesap-verisi',
        version: EXPORT_FORMAT_VERSION,
        exportedAt: now,
        account,
        settings,
        modules,
        finance,
        stock,
        loyalty,
        einvoice,
        apiAccess,
        ai,
        inspections,
        businesses,
        branches,
        roles,
        members: members.map((m) => ({
          id: m.id,
          userId: m.userId,
          fullName: m.user.fullName,
          email: emailText(m.user.email),
          loginType: loginTypeOf(m.user),
          phone: m.user.phone,
          role: m.role.name,
          roleId: m.roleId,
          status: m.status,
          units: m.units,
          createdAt: m.createdAt,
          hiredOn: m.hiredOn,
          shiftEnabled: m.shiftEnabled,
          leftOn: m.leftOn,
          leaveReason: m.leaveReason,
          leaveNote: m.leaveNote,
        })),
        ...personnel,
        invitations,
        shifts,
        attendance,
        breakTypes,
        attendanceBreaks,
        breakEntitlementRules,
        departments,
        stations,
        quickShifts,
        staffingRules,
        laborTargets,
        wasteLimits,
        planningRules,
        breakAllowances,
        attendancePolicies,
        overtimeRecords,
        attendanceCorrections,
        operationalRequests,
        attendanceCodeLocks,
        timesheetSettings,
        holidays,
        memberRestDays,
        leaveTypeSettings,
        leavePolicies,
        workConditions,
        leaveBalanceAdjustments,
        weeklyOffDays,
        shiftTemplates,
        countTemplates,
        countSessions,
        bonusPlans,
        bonusPayouts,
        bonusPointAdjustments,
        staffLedgerEntries,
        staffLedgerDocuments,
        productCategories,
        posMappings,
        posDayCloses,
        saleAlertSettings,
        saleReviews,
        productReportGroups,
        salePriceChanges,
        ackDocumentTypes,
        ackDocuments,
        ackDocumentVersions,
        ackDocumentConfirmations,
        ackDocumentResponses,
        ackDocumentMarks,
        reminderPolicies,
        scheduledNoticeLogs,
        announcements,
        announcementRecipients,
        shiftHandovers,
        announcementTemplates,
        tasks,
        taskRecurrences,
        taskTemplates,
        taskPoolItems,
        weeklySummarySends,
        guideProgress,
        releaseNoteReads,
        leaveRequests: leaves,
        shiftRequests,
        availability,
        fixedShifts,
        openShifts,
        openShiftApplications,
        payRates,
        salesTargets,
        salesAlerts,
        branchQuietHours,
        subscription,
        billingProfile,
        billingCards,
        payments: payments.map(({ providerRef: _ref, ...p }) => p),
        auditLogs,
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Hesap kapatma
  // ---------------------------------------------------------------------------

  async closureStatus(access: Access) {
    return this.db.run(access, async (tx) => {
      const a = await tx.account.findUniqueOrThrow({
        where: { id: access.accountId },
        select: { closureRequestedAt: true, closureRequestedById: true, deletionScheduledFor: true },
      });
      const by = a.closureRequestedById
        ? await tx.membership.findFirst({ where: { userId: a.closureRequestedById }, select: { user: { select: { fullName: true } } } })
        : null;
      return {
        requested: !!a.deletionScheduledFor,
        requestedAt: a.closureRequestedAt,
        requestedBy: by?.user.fullName ?? null,
        deletionScheduledFor: a.deletionScheduledFor,
        graceDays: deletionGraceDays(),
      };
    });
  }

  async requestClosure(access: Access, dto: CloseAccountDto, now = new Date()) {
    await this.assertPassword(access.userId, dto.password);
    const result = await this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`);
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
      if (account.deletionScheduledFor) throw new ConflictException('Hesap için kapatma talebi zaten var.');
      if (!sameName(account.name, dto.confirmName)) throw new BadRequestException('Hesap adı eşleşmiyor.');
      const deletionScheduledFor = new Date(now.getTime() + deletionGraceDays() * DAY);
      await tx.account.update({
        where: { id: access.accountId },
        data: { closureRequestedAt: now, closureRequestedById: access.userId, deletionScheduledFor },
      });
      // Abonelik dönem sonunda biter; yenileme yapılmaz.
      const sub = await tx.subscription.findUnique({ where: { accountId: access.accountId } });
      let subscriptionCanceled = false;
      if (sub && !sub.cancelAtPeriodEnd) {
        await tx.subscription.update({
          where: { accountId: access.accountId },
          data: { cancelAtPeriodEnd: true, canceledAt: now, status: 'CANCELED' },
        });
        await tx.account.update({ where: { id: access.accountId }, data: { accessEndsAt: sub.currentPeriodEnd } });
        subscriptionCanceled = true;
      }
      await audit(
        tx,
        { accountId: access.accountId, userId: access.userId },
        { action: 'account.closure_requested', entityType: 'ACCOUNT', entityId: access.accountId, meta: { deletionScheduledFor: deletionScheduledFor.toISOString(), subscriptionCanceled } },
      );
      const others = await tx.membership.findMany({ where: { status: 'ACTIVE', id: { not: access.membershipId } }, select: { id: true } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'ACCOUNT_CLOSING',
        title: (lang) => t(lang, '{hesap} hesabı kapatılıyor', { hesap: account.name }),
        body: (lang) =>
          t(lang, 'Hesap salt okunur oldu. Veriler {tarih} tarihinde silinecek; kendi verinizi Gizlilik sayfasından indirebilirsiniz.', {
            tarih: deletionScheduledFor.toISOString().slice(0, 10),
          }),
        entityType: 'ACCOUNT',
        entityId: access.accountId,
        recipients: others.map((o) => o.id),
      });
      return { deletionScheduledFor, subscriptionCanceled };
    });
    return { requested: true, ...result, graceDays: deletionGraceDays() };
  }

  async cancelClosure(access: Access) {
    return this.db.run(access, async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${access.accountId}::uuid FOR UPDATE`);
      const account = await tx.account.findUniqueOrThrow({ where: { id: access.accountId } });
      if (!account.deletionScheduledFor) throw new ConflictException('Bekleyen bir kapatma talebi yok.');
      await tx.account.update({
        where: { id: access.accountId },
        data: { closureRequestedAt: null, closureRequestedById: null, deletionScheduledFor: null },
      });
      await audit(tx, { accountId: access.accountId, userId: access.userId }, { action: 'account.closure_cancelled', entityType: 'ACCOUNT', entityId: access.accountId });
      const others = await tx.membership.findMany({ where: { status: 'ACTIVE', id: { not: access.membershipId } }, select: { id: true } });
      await this.notifications.notifyLocalized(tx, access.accountId, {
        kind: 'ACCOUNT_CLOSING_CANCELLED',
        title: (lang) => t(lang, '{hesap} hesabının kapatılması geri alındı', { hesap: account.name }),
        entityType: 'ACCOUNT',
        entityId: access.accountId,
        recipients: others.map((o) => o.id),
      });
      return { requested: false };
    });
  }

  /** Silme günü gelmiş hesapları kalıcı siler. Zamanlayıcı çağırır. */
  async purgeDueAccounts(now = new Date()) {
    const rows = await this.db.run({}, (tx) =>
      tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT account_deletion_due_ids AS id FROM account_deletion_due_ids(${now.toISOString()}::timestamp)`,
      ),
    );
    const purged: string[] = [];
    for (const { id } of rows) {
      try {
        const done = await this.db.run({ accountId: id }, async (tx) => {
          await tx.$queryRaw(Prisma.sql`SELECT id FROM accounts WHERE id = ${id}::uuid FOR UPDATE`);
          const a = await tx.account.findUnique({ where: { id }, select: { deletionScheduledFor: true } });
          // Son anda geri alınmış olabilir.
          if (!a?.deletionScheduledFor || a.deletionScheduledFor > now) return false;
          const sub = await tx.subscription.findUnique({ where: { accountId: id }, select: { paymentMethodRef: true, provider: true } });
          const spare = await tx.billingCard.findMany({ where: { accountId: id, provider: this.payments.key }, select: { ref: true } });
          // Üyelikler role kısıtlı bağlı: önce onlar, sonra hesap (geri kalan her şey zincirleme silinir).
          await tx.membership.deleteMany({});
          await tx.account.delete({ where: { id } });
          return { cards: [...(sub?.provider === this.payments.key && sub.paymentMethodRef ? [sub.paymentMethodRef] : []), ...spare.map((c) => c.ref)] };
        }, { timeoutMs: PURGE_TIMEOUT_MS });
        if (done) {
          purged.push(id);
          // Görev fotoğrafları diskte, hesap klasöründe: klasör bütünüyle silinir.
          await this.photos.removeAccount(id);
          // Sağlayıcıda saklanan kartlar da silinir (hata olursa hesap yine silinmiş sayılır).
          for (const card of this.payments.deletePaymentMethod ? done.cards : []) {
            await this.payments.deletePaymentMethod!(card).catch((e) => {
              this.logger.error(`Silinen hesabın kayıtlı kartı sağlayıcıdan silinemedi (${id}): ${(e as Error).message}`);
            });
          }
        }
      } catch (e) {
        this.logger.error(`Hesap silinemedi (${id}): ${(e as Error).message}`);
      }
    }
    if (purged.length) this.logger.log(`${purged.length} hesap kalıcı olarak silindi.`);
    return purged;
  }

  // ---------------------------------------------------------------------------
  // Kişisel hesabı silme (anonimleştirme)
  // ---------------------------------------------------------------------------

  async deleteMe(userId: string, dto: DeleteMeDto, now = new Date()) {
    await this.assertPassword(userId, dto.password);
    const memberships = await this.db.run({ userId }, (tx) =>
      tx.membership.findMany({ where: { userId }, select: { accountId: true, status: true, role: { select: { isOwner: true } } } }),
    );
    // Sahibi olduğu etkin bir hesap varsa önce o hesap kapatılmalı ya da sahiplik devredilmeli.
    for (const m of memberships.filter((x) => x.status === 'ACTIVE' && x.role.isOwner)) {
      const closing = await this.db.run({ userId, accountId: m.accountId }, async (tx) => {
        const a = await tx.account.findUnique({ where: { id: m.accountId }, select: { deletionScheduledFor: true } });
        const otherOwners = await tx.membership.count({ where: { status: 'ACTIVE', userId: { not: userId }, role: { isOwner: true } } });
        return !!a?.deletionScheduledFor || otherOwners > 0;
      });
      if (!closing) {
        throw new ForbiddenException('Sahibi olduğunuz bir hesap var. Önce hesabı kapatın ya da sahipliği başka birine verin.');
      }
    }
    const ownMemberships: { accountId: string; membershipId: string }[] = [];
    for (const m of memberships) {
      await this.db.run({ userId, accountId: m.accountId }, async (tx) => {
        const own = await tx.membership.findFirst({ where: { userId }, select: { id: true, status: true } });
        if (!own) return;
        if (own.status === 'ACTIVE') await tx.membership.update({ where: { id: own.id }, data: { status: 'DISABLED' } });
        await tx.notification.deleteMany({ where: { membershipId: own.id } });
        await tx.pushDevice.deleteMany({ where: { membershipId: own.id } });
        await tx.notificationPreference.deleteMany({ where: { membershipId: own.id } });
        await tx.notificationOutbox.deleteMany({ where: { membershipId: own.id } });
        // Özlük bilgileri, fotoğraf, belgeler ve düzeltme istekleri silinir.
        // Uyarı ve teşekkür kayıtları işyerinin kaydı olarak kalır (kişinin adı anonimleşir).
        await tx.memberProfileChange.deleteMany({ where: { membershipId: own.id } });
        await tx.memberDocument.deleteMany({ where: { membershipId: own.id } });
        await tx.memberProfile.deleteMany({ where: { membershipId: own.id } });
        await tx.weeklySummarySend.deleteMany({ where: { membershipId: own.id } });
        // Asistan sohbetini yalnız kişinin kendisi görür: soruları, yanıtları ve hazırlanan yanıt işleriyle silinir.
        await tx.aiConversation.deleteMany({ where: { membershipId: own.id } });
        ownMemberships.push({ accountId: m.accountId, membershipId: own.id });
        await audit(tx, { accountId: m.accountId, userId }, { action: 'member.self_deleted', entityType: 'MEMBER', entityId: own.id });
      });
    }
    // Veritabanı satırları silindi: diskteki fotoğraf ve belge dosyaları da gider.
    for (const o of ownMemberships) await this.personnelFiles.removeMember(o.accountId, o.membershipId);
    // Profil fotoğrafı (53. aşama) kişiye aittir: dosyaları da gider.
    await this.avatars.removeUser(userId);
    await this.db.run({ userId }, async (tx) => {
      await tx.passwordResetToken.deleteMany({ where: { userId } });
      await tx.phoneVerification.deleteMany({ where: { userId } });
      // Oturumlar, e-posta değişiklikleri ve güvenlik olayları (54. aşama) IP ve eski adres taşır: silinir.
      await tx.userSession.deleteMany({ where: { userId } });
      await tx.emailChangeRequest.deleteMany({ where: { userId } });
      await tx.userSecurityEvent.deleteMany({ where: { userId } });
      await tx.user.update({
        where: { id: userId },
        data: {
          fullName: 'Silinmiş kullanıcı',
          email: `silindi+${userId}@invalid.local`,
          phone: null,
          phoneVerifiedAt: null,
          avatarKey: null,
          avatarMime: null,
          avatarUpdatedAt: null,
          passwordHash: await hashPassword(randomBytes(32).toString('hex')),
          // Var olan oturumlar geçersiz olur (jeton zamanı saniye hassasiyetinde: aynı saniyede verilenler de).
          passwordChangedAt: new Date(now.getTime() + 1000),
        },
      });
    });
    return { deleted: true };
  }

  private async assertPassword(userId: string, password: string) {
    const user = await this.db.run({ userId }, (tx) => tx.user.findUnique({ where: { id: userId }, select: { passwordHash: true } }));
    if (!user) throw new NotFoundException('Kullanıcı bulunamadı.');
    if (!(await verifyPassword(password, user.passwordHash))) throw new BadRequestException('Parola yanlış.');
  }
}
