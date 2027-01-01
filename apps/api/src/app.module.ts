import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { AccessService } from './access/access.service';
import { AuthController } from './auth/auth.controller';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { BILLING_PRICING } from './billing/branch-limit';
import { INVOICE_ISSUER } from './billing/invoice-issuer';
import { INVOICE_PROVIDER, INVOICE_SELLER, InvoiceProvider, invoiceProviderFromEnv, sellerFromEnv } from './billing/invoice-provider';
import { InvoiceService } from './billing/invoice.service';
import { BillingNoticeService } from './billing/billing-notice.service';
import { BillingJobsScheduler } from './billing/billing-jobs.scheduler';
import { PAYMENT_PROVIDER, paymentProviderFromEnv } from './billing/payment-provider';
import { PhoneVerificationService } from './phone/phone-verification.service';
import { PhoneVerificationSwitch } from './phone/verification-switch';
import { PlatformSupportMailController } from './platform/support-mail.controller';
import { PlatformSettingsController, SettingsRuntime } from './platform/settings.controller';
import { PlatformChannelsController, ChannelRuntime } from './platform/channels.controller';
import { SMS_SENDER } from './phone/sms';
import { pricingFromEnv } from './billing/pricing';
import { RenewalScheduler } from './billing/renewal.scheduler';
import { AuthService } from './auth/auth.service';
import { PasswordResetService } from './auth/password-reset.service';
import { EmailVerificationService } from './auth/email-verification.service';
import { BusinessesController } from './businesses/businesses.controller';
import { AccountBusinessModelController } from './accounts/business-model.controller';
import { AccountLanguagesController } from './accounts/languages.controller';
import { BranchCopyService } from './businesses/branch-copy.service';
import { BusinessesService } from './businesses/businesses.service';
import { AuthGuard } from './common/auth.guard';
import { PlatformAuthService } from './platform/platform-auth.service';
import { PlatformCouponsController } from './billing/coupons';
import { PlatformFreeGrantsController } from './platform/free-grants.controller';
import { PlatformController, PlatformViewController } from './platform/platform.controller';
import { PlatformService } from './platform/platform.service';
import { PlatformTokens } from './platform/platform-tokens';
import { PlatformViewService } from './platform/view.service';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { TokenVerifier } from './common/token-verifier';
import { PrismaService } from './db/prisma.service';
import { MembersController } from './members/members.controller';
import { MemberAccessController } from './members/member-access.controller';
import { MemberViewController } from './members/member-view.controller';
import { MemberViewService } from './members/member-view.service';
import { PhoneLinkController } from './members/phone-link.controller';
import { PhoneLinkService } from './members/phone-link.service';
import { MemberSessionsService } from './members/member-sessions.service';
import { LiveSessionsService } from './account/live-sessions.service';
import { MemberProfileService } from './members/member-profile.service';
import { IdleAccessService } from './members/idle-access.service';
import { MembersBulkService } from './members/members-bulk.service';
import { MembersService } from './members/members.service';
import { TillStaffService } from './members/till-staff.service';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';
import { FINANCE_CONTROLLERS, FINANCE_PROVIDERS } from './finance/finance.parts';
import { TREASURY_CONTROLLERS, TREASURY_PROVIDERS } from './treasury/treasury.parts';
import { STOCK_CONTROLLERS, STOCK_PROVIDERS } from './stock/stock.parts';
import { ACCOUNTING_CONTROLLERS, ACCOUNTING_PROVIDERS } from './accounting/accounting.parts';
import { PRODUCTION_CONTROLLERS, PRODUCTION_PROVIDERS } from './production/production.parts';
import { EBELGE_CONTROLLERS, EBELGE_PROVIDERS } from './finance/e-belge/ebelge.parts';
import { LOYALTY_CONTROLLERS, LOYALTY_PROVIDERS } from './loyalty/loyalty.parts';
import { INSPECTION_CONTROLLERS, INSPECTION_PROVIDERS } from './inspections/inspections.parts';
import { AI_CONTROLLERS, AI_PROVIDERS } from './ai/ai.parts';
// rapor3: şube royalty oranları ve kişinin rapor kısayolları.
import { REPORT_NETWORK_CONTROLLERS, REPORT_NETWORK_PROVIDERS } from './sales/report-network.controller';
import { NETWORK_CONTROLLERS, NETWORK_PROVIDERS } from './network/network.controller';
// rapor3: arka plan rapor dosyaları ve e-postayla rapor aboneliği.
import { REPORT_DELIVERY_CONTROLLERS, REPORT_DELIVERY_PROVIDERS } from './report-delivery/report-delivery.providers';
import { FRANCHISE_OFFICE_CONTROLLERS, FRANCHISE_OFFICE_PROVIDERS } from './franchise-office/franchise-office.providers';
import { PHASE56_PLANNING_CONTROLLERS, PHASE56_PLANNING_PROVIDERS } from './workforce/phase56.parts';
import { MAIL_SENDER } from './mail/mail';
import { PERSONNEL_CONTROLLERS, PERSONNEL_PROVIDERS } from './personnel/personnel.providers';
import { WORKFORCE_CONTROLLERS, WORKFORCE_PROVIDERS } from './workforce/workforce.controller';
import { LEAVE_TERMS_CONTROLLERS, LEAVE_TERMS_PROVIDERS } from './workforce/leave-terms.controller';
import { PHASE53_CONTROLLERS, PHASE53_PROVIDERS } from './overview/mobile.providers';
import { BranchKeysController, ExternalReadController } from './api-access/branch-keys.controller';
import { API_ACCESS_CONTROLLERS, API_ACCESS_PROVIDERS } from './api-access/api-access.parts';
import { PHASE41_CONTROLLERS, PHASE41_PROVIDERS } from './workforce/phase41.parts';
import { AuditService } from './audit/audit.service';
import { NOTIFICATION_CHANNELS } from './notifications/channels';
import { NotificationsController } from './notifications/notifications.controller';
import { NotificationsService } from './notifications/notifications.service';
import { NotificationOutboxScheduler } from './notifications/outbox.scheduler';
import type { MailSender } from './mail/mail';
import { ReportsController } from './reports/reports.controller';
import { ReportsService } from './reports/reports.service';
import { BonusController } from './bonus/bonus.controller';
import { BonusService } from './bonus/bonus.service';
import { AckDocumentsController, MyAckDocumentsController } from './ack-documents/ack-documents.controller';
import { AckDocumentsScheduler } from './ack-documents/ack-documents.scheduler';
import { AckDocumentsService } from './ack-documents/ack-documents.service';
import { AckFileStorage } from './ack-documents/ack-file-storage';
import { AnnouncementImageStorage } from './notices/announcement-image-storage';
import { AnnouncementsService } from './notices/announcements.service';
import { AnnouncementsController, AnnouncementTemplatesController, MyAnnouncementsController, ReminderSettingsController } from './notices/notices.controller';
import { NoticesScheduler } from './notices/notices.scheduler';
import { ReminderPolicyService } from './notices/reminder-policy.service';
import { RemindersService } from './notices/reminders.service';
import { CountsController } from './counts/counts.controller';
import { CountsService } from './counts/counts.service';
import { TimesheetController } from './timesheet/timesheet.controller';
import { TimesheetService } from './timesheet/timesheet.service';
import { SalesIngestController, SalesIngestService } from './sales/ingest';
import { SalesController, SalesSourcesController } from './sales/sales.controller';
import { SaleAlertsController } from './sales/sale-alerts.controller';
import { SaleAlertsService } from './sales/sale-alerts.service';
import { RevenueWhyService } from './sales/revenue-why.service';
import { SalesReportsService } from './sales/sales-reports.service';
import { SalesDepthAdminService } from './sales/sales-depth-admin.service';
import { SalesDepthController, SalesReportGroupsController } from './sales/sales-depth.controller';
import { SalesDepthService } from './sales/sales-depth.service';
import { OverviewController } from './overview/overview.controller';
import { OverviewService } from './overview/overview.service';
import { TeamService } from './overview/team.service';
import { TodayService } from './overview/today.service';
import { PayrollController } from './payroll/payroll.controller';
import { PayrollService } from './payroll/payroll.service';
import { HrReportService } from './staff-payments/hr-report.service';
import { PayEstimatesService } from './staff-payments/pay-estimates.service';
import { StaffPaymentStorage } from './staff-payments/staff-payment-storage';
import { STAFF_PAYMENT_CONTROLLERS } from './staff-payments/staff-payments.controller';
import { PHASE54_CONTROLLERS, PHASE54_PROVIDERS } from './account/phase54';
import { POS_CONTROLLERS, POS_PROVIDERS } from './pos/pos.parts';
import { StaffPaymentsService } from './staff-payments/staff-payments.service';
import { LaborReportController } from './payroll/labor-report.controller';
import { LaborReportService } from './payroll/labor-report.service';
import { WeakHoursService } from './payroll/weak-hours.service';
import { SalesTargetsController } from './sales/targets.controller';
import { SalesTargetScheduler } from './sales/targets.scheduler';
import { PosHubController } from './pos-hub/pos-hub.controller';
import { PosHubScheduler } from './pos-hub/pos-hub.scheduler';
import { PosHubService } from './pos-hub/pos-hub.service';
import { PosSyncService } from './pos-hub/pos-sync.service';
import { ShiftRequestExpiryScheduler } from './workforce/shift-request-expiry.scheduler';
import { SalesTargetsService } from './sales/targets.service';
import { SalesBudgetsService } from './sales/budgets.service';
import { SalesSourcesService } from './sales/sources.service';
import { AccountPrivacyController, MePrivacyController } from './privacy/privacy.controller';
import { PrivacyService } from './privacy/privacy.service';
import { PlatformBillingController } from './platform/billing.controller';
import { ChannelProfilesController } from './platform/channel-profiles.controller';
import { ProductRolloutController } from './platform/product-rollout.controller';
import { ProductStudioController } from './platform/product-studio.controller';
import { PlatformMarketController } from './platform/market.controller';
import { FranchiseAdminController } from './platform/franchise-admin.controller';
import { FranchiseRequestsController } from './modules/franchise-requests.controller';
import { FranchiseController } from './modules/franchise.controller';
import { MarketInstallController } from './modules/market-install.controller';
import { ModulesController } from './modules/modules.controller';
import { ModulesService } from './modules/modules.service';
import { OnboardingController } from './onboarding/onboarding.controller';
import { OnboardingService } from './onboarding/onboarding.service';
import { PurgeScheduler } from './privacy/purge.scheduler';
import { HealthController } from './health/health.controller';
import { RATE_LIMITER, RateLimitGuard, rateLimiterFromEnv } from './common/rate-limit';
import { PHASE51_CONTROLLERS, PHASE51_PROVIDERS } from './phase51.providers';
import { KAPANIS_EGITIM_CONTROLLERS, KAPANIS_EGITIM_PROVIDERS } from './training/training.providers';

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  }
  return secret;
}

import { DownloadsController, PlatformDownloadsController } from './downloads/downloads.controller';
import { DownloadsService } from './downloads/downloads.service';
import { DownloadStorage } from './downloads/download-storage';
@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: jwtSecret(),
        signOptions: { expiresIn: Number(process.env.JWT_TTL_SECONDS ?? 3600) },
      }),
    }),
  ],
  controllers: [DownloadsController, PlatformDownloadsController, ProductRolloutController, ChannelProfilesController, ProductStudioController, PlatformSupportMailController, PlatformChannelsController, PlatformSettingsController, HealthController, AuthController, BusinessesController, RolesController, MembersController, MemberAccessController, PhoneLinkController, MemberViewController, BillingController, NotificationsController, ReportsController, TimesheetController, CountsController, MyAckDocumentsController, AckDocumentsController, ReminderSettingsController, MyAnnouncementsController, AnnouncementTemplatesController, AnnouncementsController, BonusController, SalesSourcesController, SalesController, SalesDepthController, SalesReportGroupsController, SaleAlertsController, SalesIngestController, PayrollController, LaborReportController, SalesTargetsController, PosHubController, OverviewController, MePrivacyController, AccountPrivacyController, AccountBusinessModelController, AccountLanguagesController, OnboardingController, ModulesController, MarketInstallController, FranchiseRequestsController, FranchiseController, FranchiseAdminController, PlatformMarketController, PlatformBillingController, PlatformCouponsController, PlatformFreeGrantsController, PlatformController, PlatformViewController, ...WORKFORCE_CONTROLLERS, ...PHASE41_CONTROLLERS, ...FINANCE_CONTROLLERS, ...TREASURY_CONTROLLERS, ...PERSONNEL_CONTROLLERS, ...STOCK_CONTROLLERS, ...PRODUCTION_CONTROLLERS, ...ACCOUNTING_CONTROLLERS, ...EBELGE_CONTROLLERS, ...LOYALTY_CONTROLLERS, ...INSPECTION_CONTROLLERS, ...STAFF_PAYMENT_CONTROLLERS, ...LEAVE_TERMS_CONTROLLERS, ...API_ACCESS_CONTROLLERS, BranchKeysController, ExternalReadController, ...PHASE51_CONTROLLERS, ...PHASE54_CONTROLLERS, ...PHASE53_CONTROLLERS, ...PHASE56_PLANNING_CONTROLLERS, ...AI_CONTROLLERS, ...POS_CONTROLLERS, ...REPORT_NETWORK_CONTROLLERS, ...REPORT_DELIVERY_CONTROLLERS, ...FRANCHISE_OFFICE_CONTROLLERS, ...KAPANIS_EGITIM_CONTROLLERS, ...NETWORK_CONTROLLERS],
  providers: [
    PrismaService,
    DownloadsService,
    DownloadStorage,
    AccessService,
    AuthService,
    BusinessesService,
    BranchCopyService,
    RolesService,
    MembersService,
    LiveSessionsService,
    MemberSessionsService,
    PhoneLinkService,
    MemberViewService,
    MembersBulkService,
    IdleAccessService,
    TillStaffService,
    MemberProfileService,
    TokenVerifier,
    PasswordResetService,
    EmailVerificationService,
    BillingService,
    RenewalScheduler,
    ...WORKFORCE_PROVIDERS,
    ...PHASE41_PROVIDERS,
    ...LEAVE_TERMS_PROVIDERS,
    ...PHASE53_PROVIDERS,
    ...API_ACCESS_PROVIDERS,
    ...PERSONNEL_PROVIDERS,
    NotificationsService,
    NotificationOutboxScheduler,
    AuditService,
    ReportsService,
    TimesheetService,
    CountsService,
    AckDocumentsService,
    AckFileStorage,
    AckDocumentsScheduler,
    RemindersService,
    ReminderPolicyService,
    AnnouncementsService,
    AnnouncementImageStorage,
    NoticesScheduler,
    BonusService,
    SalesSourcesService,
    RevenueWhyService,
    SalesReportsService,
    SalesDepthService,
    SalesDepthAdminService,
    SaleAlertsService,
    PayrollService,
    StaffPaymentsService,
    StaffPaymentStorage,
    PayEstimatesService,
    HrReportService,
    LaborReportService,
    WeakHoursService,
    SalesTargetsService,
    SalesTargetScheduler,
    SalesBudgetsService,
    PosHubService,
    PosSyncService,
    PosHubScheduler,
    ShiftRequestExpiryScheduler,
    OverviewService,
    TodayService,
    TeamService,
    SalesIngestService,
    PrivacyService,
    OnboardingService,
    ModulesService,
    PurgeScheduler,
    PlatformTokens,
    PlatformAuthService,
    PlatformService,
    PlatformViewService,
    ...FINANCE_PROVIDERS,
    ...TREASURY_PROVIDERS,
    ...STOCK_PROVIDERS,
    ...ACCOUNTING_PROVIDERS,
    ...PRODUCTION_PROVIDERS,
    ...EBELGE_PROVIDERS,
    ...LOYALTY_PROVIDERS,
    ...INSPECTION_PROVIDERS,
    ...PHASE51_PROVIDERS,
    ...PHASE56_PLANNING_PROVIDERS,
    ...AI_PROVIDERS,
    ...REPORT_NETWORK_PROVIDERS,
    ...NETWORK_PROVIDERS,
    ...REPORT_DELIVERY_PROVIDERS,
    ...FRANCHISE_OFFICE_PROVIDERS,
    { provide: NOTIFICATION_CHANNELS, useFactory: (mail: MailSender, c: ChannelRuntime) => c.bindNotifications(mail), inject: [MAIL_SENDER, ChannelRuntime] },
    { provide: BILLING_PRICING, useFactory: () => pricingFromEnv() },
    { provide: PAYMENT_PROVIDER, useFactory: () => paymentProviderFromEnv() },
    { provide: INVOICE_PROVIDER, useFactory: () => invoiceProviderFromEnv() },
    {
      provide: INVOICE_SELLER,
      useFactory: (p: InvoiceProvider) => sellerFromEnv(process.env, { required: p.enabled && !p.testMode }),
      inject: [INVOICE_PROVIDER],
    },
    InvoiceService,
    { provide: INVOICE_ISSUER, useExisting: InvoiceService },
    BillingNoticeService,
    BillingJobsScheduler,
    PhoneVerificationService,
    PhoneVerificationSwitch,
    ChannelRuntime, SettingsRuntime,
    { provide: SMS_SENDER, useFactory: (c: ChannelRuntime) => c.sms, inject: [ChannelRuntime] },
    { provide: MAIL_SENDER, useFactory: (c: ChannelRuntime) => c.mail, inject: [ChannelRuntime] },
    { provide: APP_GUARD, useClass: AuthGuard },
    // Kimlik kontrolünden sonra: kullanıcıya bağlı kurallar için kimlik bilinir.
    { provide: APP_GUARD, useClass: RateLimitGuard },
    { provide: RATE_LIMITER, useFactory: () => rateLimiterFromEnv() },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
    ...PHASE54_PROVIDERS,
    ...POS_PROVIDERS,
    ...KAPANIS_EGITIM_PROVIDERS,
  ],
})
export class AppModule {}
