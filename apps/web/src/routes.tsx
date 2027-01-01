import { Alert, Box, Button, Stack } from '@mui/material';
import { lazy, type ReactNode, Suspense, useEffect, useRef } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';

import { CameraEntry } from './components/CameraEntry';
import { errorText, Loading, PageHeader } from './components/common';
import { HQ_PERMS } from './lib/iletisim';
import { FixedColorMode } from './lib/colorMode';
import { MODULE_LABEL, moduleBlocking, moduleOn, type ModuleKey, MODULES_PATH } from './lib/modules';
import { FRANCHISE_ONLY, modelAllows } from './lib/businessModel';
import type { BusinessModel } from './api/types';
import { CLOSING_READERS, FINANCE_READERS, OTHER_PAYMENT_READERS } from './lib/finance';
import { DEFINITION_READERS, LEDGER_READERS } from './lib/ledger';
import { TREASURY_READERS } from './lib/treasury';
import { EBELGE_READERS, LINE_MATCH_READERS } from './lib/ebelge';
import { REMINDER_SETTINGS_READERS } from './lib/notices';
import { STOCK_ALL, STOCK_ENTRY_READERS, STOCK_WASTE_READERS } from './lib/stock';
import { PRODUCTION_READERS } from './lib/production';
import { INSPECTION_ANY, INSPECTION_REPORT } from './lib/inspections';
import { COUNT_READERS, RECIPE_READERS, SALE_DEDUCTION_READERS, TRANSFER_READERS } from './lib/stock2';
import { REQUEST_READERS } from './lib/stockRequests';
import { can, canAny, homePath, isManager, isOwner, MOBILE_APP_PERMS, PermissionKey } from './lib/permissions';
import { useAccess, useSession, VIEW_ENDED_PATH } from './lib/session';
import { StaffLanguage } from './components/shell/StaffLanguage';
import { roofShortcut } from './lib/roofShortcuts';
import { TanitimSayfasi } from './lib/tanitimSitesi';
import { adminPath, customerSiteUrl, isStaffSite, moduleTarget, returnTarget, LEGACY_ADMIN_BASE, STAFF_ADMIN_BASE, staffAdminUrl } from './lib/staffSite';
import { AcceptInvitePage } from './pages/auth/AcceptInvitePage';
import { PhoneLinkPage } from './pages/auth/PhoneLinkPage';
import { ViewEndedPage } from './pages/auth/ViewEndedPage';
import { AccountPickerPage } from './pages/auth/AccountPickerPage';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage';
import { LoginPage } from './pages/auth/LoginPage';
import { PlatformOnlyCheck } from './pages/platform/PlatformOnlyCheck';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage';
import { SignupPage } from './pages/auth/SignupPage';
import { VerifyEmailPage } from './pages/auth/VerifyEmailPage';
import { LegalPage } from './pages/legal/LegalPage';
import { PRIVACY_NOTICE, TERMS } from './pages/legal/texts';
import { deliveryRoutes } from './pages/pos/routes';
import { posAppRoute, posPanelRoutes } from './pages/pos/routes';
import { pos6AppRoutes, pos6PanelRoutes } from './pages/pos/pos6Routes';
import { LandingPage, sitePaths } from './pages/site/LandingPage';
import { PricingPage } from './pages/site/PricingPage';
import { t } from './i18n';

// Panel ve personel ekranları ayrı dosyalarda yüklenir: tanıtım sayfası ve giriş hızlı açılsın.
const ApprovalsPage = lazy(() => import('./pages/panel/ApprovalsPage').then((m) => ({ default: m.ApprovalsPage })));
const AttendanceRulesPage = lazy(() => import('./pages/panel/AttendanceRulesPage').then((m) => ({ default: m.AttendanceRulesPage })));
const OvertimePage = lazy(() => import('./pages/panel/OvertimePage').then((m) => ({ default: m.OvertimePage })));
const AttendancePanelPage = lazy(() => import('./pages/panel/AttendancePanelPage').then((m) => ({ default: m.AttendancePanelPage })));
const KiosksPage = lazy(() => import('./pages/panel/KiosksPage').then((m) => ({ default: m.KiosksPage })));
const KioskPage = lazy(() => import('./pages/kiosk/KioskPage').then((m) => ({ default: m.KioskPage })));
const ConfirmTerminalPage = lazy(() => import('./pages/pos/TerminalQr').then(m => ({ default: m.ConfirmTerminalPage })));
const QrScanPage = lazy(() => import('./pages/staff/QrScanPage').then((m) => ({ default: m.QrScanPage })));
const BillingPage = lazy(() => import('./pages/panel/BillingPage').then((m) => ({ default: m.BillingPage })));
const NetworkPage = lazy(() => import('./pages/panel/network/NetworkPage').then((m) => ({ default: m.NetworkPage })));
const BranchesPage = lazy(() => import('./pages/panel/BranchesPage').then((m) => ({ default: m.BranchesPage })));
const BusinessesPage = lazy(() => import('./pages/panel/BusinessesPage').then((m) => ({ default: m.BusinessesPage })));
const LeavesPanelPage = lazy(() => import('./pages/panel/LeavesPanelPage').then((m) => ({ default: m.LeavesPanelPage })));
const AiPage = lazy(() => import('./pages/panel/ai/AiPage').then((m) => ({ default: m.AiPage })));
const OAuthConsentPage = lazy(() => import('./pages/panel/ai/OAuthConsentPage').then((m) => ({ default: m.OAuthConsentPage })));
const MarketPage = lazy(() => import('./pages/panel/market/MarketPage'));
const FranchisePage = lazy(() => import('./pages/panel/market/FranchisePage'));
const FranchiseRequestsPage = lazy(() => import('./pages/panel/FranchiseRequestsPage').then(m => ({ default: m.FranchiseRequestsPage })));
const OpenApiPage = lazy(() => import('./pages/panel/OpenApiPage').then(m => ({ default: m.OpenApiPage })));
const ModulesPage = lazy(() => import('./pages/panel/ModulesPage').then((m) => ({ default: m.ModulesPage })));
const OverviewPage = lazy(() => import('./pages/panel/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const PanelLayout = lazy(() => import('./pages/panel/PanelLayout').then((m) => ({ default: m.PanelLayout })));
const AccessRequestButton = lazy(() => import('./pages/panel/access/NoAccess').then((m) => ({ default: m.AccessRequestButton })));
const PersonDetailPage = lazy(() => import('./pages/panel/person/PersonDetailPage').then((m) => ({ default: m.PersonDetailPage })));
const PersonnelDocumentsPage = lazy(() => import('./pages/panel/PersonnelDocumentsPage').then((m) => ({ default: m.PersonnelDocumentsPage })));
const MyFilePage = lazy(() => import('./pages/staff/MyFilePage').then((m) => ({ default: m.MyFilePage })));
const WeeklySummaryPage = lazy(() => import('./pages/staff/WeeklySummaryPage').then((m) => ({ default: m.WeeklySummaryPage })));
const MyProfilePage = lazy(() => import('./pages/staff/MyProfilePage').then((m) => ({ default: m.MyProfilePage })));
const PeoplePage = lazy(() => import('./pages/panel/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const ReportsPage = lazy(() => import('./pages/panel/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const CountsPage = lazy(() => import('./pages/panel/CountsPage').then((m) => ({ default: m.CountsPage })));
const AckDocumentsPage = lazy(() => import('./pages/panel/AckDocumentsPage').then((m) => ({ default: m.AckDocumentsPage })));
const AckDocumentDetailPage = lazy(() => import('./pages/panel/AckDocumentDetailPage').then((m) => ({ default: m.AckDocumentDetailPage })));
const WorkingHoursPage = lazy(() => import('./pages/panel/WorkingHoursPage').then((m) => ({ default: m.WorkingHoursPage })));
const PlanningSettingsPage = lazy(() => import('./pages/panel/PlanningSettingsPage').then((m) => ({ default: m.PlanningSettingsPage })));
const ShiftListPrintPage = lazy(() => import('./pages/panel/ShiftListPrintPage').then((m) => ({ default: m.ShiftListPrintPage })));
const AckRecordPrintPage = lazy(() => import('./pages/panel/AckRecordPrintPage').then((m) => ({ default: m.AckRecordPrintPage })));
const AnnouncementsPage = lazy(() => import('./pages/panel/AnnouncementsPage').then((m) => ({ default: m.AnnouncementsPage })));
const LateTodayPage = lazy(() => import('./pages/panel/LateTodayPage').then((m) => ({ default: m.LateTodayPage })));
const ReminderSettingsPage = lazy(() => import('./pages/panel/ReminderSettingsPage').then((m) => ({ default: m.ReminderSettingsPage })));
const MyAnnouncementsPage = lazy(() => import('./pages/staff/MyAnnouncementsPage').then((m) => ({ default: m.MyAnnouncementsPage })));
const MyAnnouncementPage = lazy(() => import('./pages/staff/MyAnnouncementsPage').then((m) => ({ default: m.MyAnnouncementPage })));
const MyDocumentsPage = lazy(() => import('./pages/staff/MyDocumentsPage').then((m) => ({ default: m.MyDocumentsPage })));
const MyDocumentPage = lazy(() => import('./pages/staff/MyDocumentsPage').then((m) => ({ default: m.MyDocumentPage })));
const BonusPage = lazy(() => import('./pages/panel/BonusPage').then((m) => ({ default: m.BonusPage })));
const MyBonusPage = lazy(() => import('./pages/staff/MyBonusPage').then((m) => ({ default: m.MyBonusPage })));
// u-personel: personelin günlük anketi.
const MySurveyPage = lazy(() => import('./pages/staff/MySurveyPage').then((m) => ({ default: m.MySurveyPage })));
const MyCountPage = lazy(() => import('./pages/staff/MyCountPage').then((m) => ({ default: m.MyCountPage })));
const TimesheetPage = lazy(() => import('./pages/panel/TimesheetPage').then((m) => ({ default: m.TimesheetPage })));
const RolesPage = lazy(() => import('./pages/panel/RolesPage').then((m) => ({ default: m.RolesPage })));
const SalesPage = lazy(() => import('./pages/panel/SalesPage').then((m) => ({ default: m.SalesPage })));
const ReceiptsPage = lazy(() => import('./pages/panel/ReceiptsPage').then((m) => ({ default: m.ReceiptsPage })));
const StaffPaymentsPage = lazy(() => import('./pages/panel/staffPayments/StaffPaymentsPage').then((m) => ({ default: m.StaffPaymentsPage })));
const PayEstimatePage = lazy(() => import('./pages/panel/staffPayments/PayEstimatePage').then((m) => ({ default: m.PayEstimatePage })));
const LaborCostPage = lazy(() => import('./pages/panel/LaborCostPage').then((m) => ({ default: m.LaborCostPage })));
const ApiAccessPage = lazy(() => import('./pages/panel/ApiAccessPage').then((m) => ({ default: m.ApiAccessPage })));
const PosHubPage = lazy(() => import('./pages/panel/PosHubPage').then((m) => ({ default: m.PosHubPage })));
const SalesReportsHub = lazy(() => import('./pages/panel/sales-reports/SalesReportsHub').then((m) => ({ default: m.SalesReportsHub })));
const SalesReportPage = lazy(() => import('./pages/panel/sales-reports/SalesReportPage').then((m) => ({ default: m.SalesReportPage })));
// rapor3: arka plan rapor dosyaları ve e-posta abonelikleri.
const ReportDeliveryPage = lazy(() => import('./pages/panel/report-delivery/ReportDeliveryPage').then((m) => ({ default: m.ReportDeliveryPage })));
const ReceivedReportsPage = lazy(() => import('./pages/panel/report-delivery/DeliveryFiles').then((m) => ({ default: m.ReceivedReportsPage })));
const ReportGroupsPage = lazy(() => import('./pages/panel/sales-reports/ReportGroupsPage').then((m) => ({ default: m.ReportGroupsPage })));
const DayRulePage = lazy(() => import('./pages/panel/sales-reports/DayRulePage').then((m) => ({ default: m.DayRulePage })));
const SalesSourcesPage = lazy(() => import('./pages/panel/SalesSourcesPage').then((m) => ({ default: m.SalesSourcesPage })));
const ShiftRequestsPage = lazy(() => import('./pages/panel/ShiftRequestsPage').then((m) => ({ default: m.ShiftRequestsPage })));
const ShiftRequestPage = lazy(() => import('./pages/staff/ShiftRequestPage').then((m) => ({ default: m.ShiftRequestPage })));
const ShiftPlanPage = lazy(() => import('./pages/panel/ShiftPlanPage').then((m) => ({ default: m.ShiftPlanPage })));
const TasksPanelPage = lazy(() => import('./pages/panel/TasksPanelPage').then((m) => ({ default: m.TasksPanelPage })));
const TaskCalendarPage = lazy(() => import('./pages/panel/TaskCalendarPage').then((m) => ({ default: m.TaskCalendarPage })));
const TaskDayPage = lazy(() => import('./pages/panel/TaskDayPage').then((m) => ({ default: m.TaskDayPage })));
const TaskReportPage = lazy(() => import('./pages/panel/TaskReportPage').then((m) => ({ default: m.TaskReportPage })));
const TaskSingleReportPage = lazy(() => import('./pages/panel/TaskSingleReportPage').then((m) => ({ default: m.TaskSingleReportPage })));
const TaskLibraryPage = lazy(() => import('./pages/panel/TaskLibraryPage').then((m) => ({ default: m.TaskLibraryPage })));
const MyDataPage = lazy(() => import('./pages/privacy/PrivacyPage').then((m) => ({ default: m.MyDataPage })));
const PrivacyPage = lazy(() => import('./pages/privacy/PrivacyPage').then((m) => ({ default: m.PrivacyPage })));
const MyAttendancePage = lazy(() => import('./pages/staff/MyAttendancePage').then((m) => ({ default: m.MyAttendancePage })));
const MyLeavePage = lazy(() => import('./pages/staff/MyLeavePage').then((m) => ({ default: m.MyLeavePage })));
const MyShiftsPage = lazy(() => import('./pages/staff/MyShiftsPage').then((m) => ({ default: m.MyShiftsPage })));
const MyAvailabilityPage = lazy(() => import('./pages/staff/MyAvailabilityPage').then((m) => ({ default: m.MyAvailabilityPage })));
const OpenShiftsPage = lazy(() => import('./pages/staff/OpenShiftsPage').then((m) => ({ default: m.OpenShiftsPage })));
const ShiftTemplatesPage = lazy(() => import('./pages/panel/ShiftTemplatesPage').then((m) => ({ default: m.ShiftTemplatesPage })));
const OpenShiftsPanelPage = lazy(() => import('./pages/panel/OpenShiftsPanelPage').then((m) => ({ default: m.OpenShiftsPanelPage })));
const MyHandoverPage = lazy(() => import('./pages/staff/HandoverPages').then((m) => ({ default: m.MyHandoverPage })));
const HandoverPanelPage = lazy(() => import('./pages/staff/HandoverPages').then((m) => ({ default: m.HandoverPanelPage })));
const MyTasksPage = lazy(() => import('./pages/staff/MyTasksPage').then((m) => ({ default: m.MyTasksPage })));
const PlatformAccountPage = lazy(() => import('./pages/platform/PlatformAccountPage').then((m) => ({ default: m.PlatformAccountPage })));
const PlatformGate = lazy(() => import('./pages/platform/PlatformGate').then((m) => ({ default: m.PlatformGate })));
const PlatformLayout = lazy(() => import('./pages/platform/PlatformLayout').then((m) => ({ default: m.PlatformLayout })));
const platformPage = <K extends 'PlatformOverviewPage' | 'PlatformAccountsPage' | 'PlatformPaymentsPage' | 'PlatformInvoicesPage' | 'PlatformNoticesPage'>(name: K) =>
  lazy(() => import('./pages/platform/PlatformPages').then((m) => ({ default: m[name] })));
const PlatformOverviewPage = platformPage('PlatformOverviewPage');
const PlatformAccountsPage = platformPage('PlatformAccountsPage');
const PlatformPaymentsPage = platformPage('PlatformPaymentsPage');
const PlatformInvoicesPage = platformPage('PlatformInvoicesPage');
const PlatformNoticesPage = platformPage('PlatformNoticesPage');
const PlatformAuditPage = lazy(() => import('./pages/platform/PlatformAuditPage').then((m) => ({ default: m.PlatformAuditPage })));
// 51. aşama: durum akışı, rehberler, yenilikler, yardım ve panel içi "sayfa bulunamadı".
const ActivityPage = lazy(() => import('./pages/panel/pano/ActivityPage').then((m) => ({ default: m.ActivityPage })));
const GuidesPage = lazy(() => import('./pages/panel/help/GuidesPage').then((m) => ({ default: m.GuidesPage })));
const HelpPage = lazy(() => import('./pages/panel/help/HelpPage').then((m) => ({ default: m.HelpPage })));
const DownloadsPage = lazy(() => import('./pages/panel/DownloadsPage').then((m) => ({ default: m.DownloadsPage })));
const PlatformDownloadsPage = lazy(() => import('./pages/platform/DownloadsAdminPage').then((m) => ({ default: m.PlatformDownloadsPage })));
const ReleaseNotesPage = lazy(() => import('./pages/panel/help/ReleaseNotesPage').then((m) => ({ default: m.ReleaseNotesPage })));
const ReleaseNoteDetailPage = lazy(() => import('./pages/panel/help/ReleaseNotesPage').then((m) => ({ default: m.ReleaseNoteDetailPage })));
const PanelNotFound = lazy(() => import('./components/shell/PanelNotFound').then((m) => ({ default: m.PanelNotFound })));
const PlatformAiPage = lazy(() => import('./pages/platform/PlatformAiPage').then((m) => ({ default: m.PlatformAiPage })));
const PlatformMarketPage = lazy(() => import('./pages/platform/PlatformMarketPage').then((m) => ({ default: m.PlatformMarketPage })));
const PlatformSettingsPage = lazy(() => import('./pages/platform/PlatformSettingsPage').then((m) => ({ default: m.PlatformSettingsPage })));
const PlatformChannelsPage = lazy(() => import('./pages/platform/PlatformChannelsPage').then((m) => ({ default: m.PlatformChannelsPage })));
const PlatformDiagnosticsPage = lazy(() => import('./pages/platform/PlatformDiagnosticsPage').then((m) => ({ default: m.PlatformDiagnosticsPage })));
const PlatformStaffPage = lazy(() => import('./pages/platform/PlatformStaffPage').then((m) => ({ default: m.PlatformStaffPage })));
const PlatformUpdatesPage = lazy(() => import('./pages/platform/PlatformUpdatesPage'));
const PlatformReleaseNotesPage = lazy(() => import('./pages/platform/ReleaseNotesAdminPage').then((m) => ({ default: m.PlatformReleaseNotesPage })));
const MutabakatAnswerPage = lazy(() => import('./pages/public/MutabakatAnswerPage').then((m) => ({ default: m.MutabakatAnswerPage })));
const RezervasyonPage = lazy(() => import('./pages/public/RezervasyonPage').then((m) => ({ default: m.RezervasyonPage })));
const SiraPage = lazy(() => import('./pages/public/SiraPage').then((m) => ({ default: m.SiraPage })));
const OnSiparisPage = lazy(() => import('./pages/public/OnSiparisPage').then((m) => ({ default: m.OnSiparisPage })));
const RezervasyonIstekPage = lazy(() => import('./pages/public/RezervasyonPage').then((m) => ({ default: m.RezervasyonIstekPage })));
const ItirazAnswerPage = lazy(() => import('./pages/public/ItirazAnswerPage').then((m) => ({ default: m.ItirazAnswerPage })));
const InvoiceBatchPage = lazy(() => import('./pages/panel/finance/InvoiceBatchPage').then((m) => ({ default: m.InvoiceBatchPage })));
const ViewHandoffPage = lazy(() => import('./pages/platform/ViewHandoffPage').then((m) => ({ default: m.ViewHandoffPage })));
const CashClosingPage = lazy(() => import('./pages/panel/finance/CashClosingPage').then((m) => ({ default: m.CashClosingPage })));
const ExpensesPage = lazy(() => import('./pages/panel/finance/ExpensesPage').then((m) => ({ default: m.ExpensesPage })));
const RecurringCostsPage = lazy(() => import('./pages/panel/finance/RecurringCostsPage').then((m) => ({ default: m.RecurringCostsPage })));
const RecurringCostDetailPage = lazy(() => import('./pages/panel/finance/RecurringCostDetailPage').then((m) => ({ default: m.RecurringCostDetailPage })));
const OtherPaymentsPage = lazy(() => import('./pages/panel/finance/OtherPaymentsPage').then((m) => ({ default: m.OtherPaymentsPage })));
const ManualRevenuePage = lazy(() => import('./pages/panel/finance/ManualRevenuePage').then((m) => ({ default: m.ManualRevenuePage })));
const FinanceReportsPage = lazy(() => import('./pages/panel/finance/FinanceReportsPage').then((m) => ({ default: m.FinanceReportsPage })));
const PartiesPage = lazy(() => import('./pages/panel/finance/PartiesPage').then((m) => ({ default: m.PartiesPage })));
const PartyDetailPage = lazy(() => import('./pages/panel/finance/PartyDetailPage').then((m) => ({ default: m.PartyDetailPage })));
const MutabakatPage = lazy(() => import('./pages/panel/finance/MutabakatPage').then((m) => ({ default: m.MutabakatPage })));
const InvoicesPage = lazy(() => import('./pages/panel/finance/InvoicesPage').then((m) => ({ default: m.InvoicesPage })));
const InvoiceFormPage = lazy(() => import('./pages/panel/finance/InvoiceFormPage').then((m) => ({ default: m.InvoiceFormPage })));
const EInvoicePage = lazy(() => import('./pages/panel/finance/EInvoicePage').then((m) => ({ default: m.EInvoicePage })));
const LineMatchesPage = lazy(() => import('./pages/panel/finance/LineMatchesPage').then((m) => ({ default: m.LineMatchesPage })));
const LoyaltyMembersPage = lazy(() => import('./pages/panel/loyalty/LoyaltyMembersPage').then((m) => ({ default: m.LoyaltyMembersPage })));
const PosLoyaltyProgramPage = lazy(() => import('./pages/panel/pos/PosLoyaltyProgramPage').then((m) => ({ default: m.PosLoyaltyProgramPage })));
const LoyaltyIntroPage = lazy(() => import('./pages/panel/loyalty/LoyaltyIntroPage').then((m) => ({ default: m.LoyaltyIntroPage })));
const LoyaltyProgramPage = lazy(() => import('./pages/panel/loyalty/LoyaltyProgramPage').then((m) => ({ default: m.LoyaltyProgramPage })));
const LoyaltyTransactionsPage = lazy(() => import('./pages/panel/loyalty/LoyaltyReportPages').then((m) => ({ default: m.LoyaltyTransactionsPage })));
const LoyaltyReportPage = lazy(() => import('./pages/panel/loyalty/LoyaltyReportPages').then((m) => ({ default: m.LoyaltyReportPage })));
const MobileAppPage = lazy(() => import('./pages/panel/loyalty/MobileAppPage').then((m) => ({ default: m.MobileAppPage })));
const LoyaltyStaffPage = lazy(() => import('./pages/staff/LoyaltyStaffPage').then((m) => ({ default: m.LoyaltyStaffPage })));
// POS-5: ödeme raporları, personel puanı (panel) ve personel telefonundaki "Puanım".
const ItemProposalsPage = lazy(() => import('./pages/panel/pos/proposals/ItemProposalsPage').then((m) => ({ default: m.ItemProposalsPage })));
const RevenueCentersPage = lazy(() => import('./pages/panel/pos/centers/RevenueCentersPage').then((m) => ({ default: m.RevenueCentersPage })));
const DeliveryPlatformsPage = lazy(() => import('./pages/panel/pos/platforms/DeliveryPlatformsPage').then((m) => ({ default: m.DeliveryPlatformsPage })));
const PosCashLimitsPage = lazy(() => import('./pages/panel/pos/cash/PosCashLimitsPage').then((m) => ({ default: m.PosCashLimitsPage })));
const PosPaymentReportsPage = lazy(() => import('./pages/panel/pos/PosPaymentReportsPage').then((m) => ({ default: m.PosPaymentReportsPage })));
const PosStaffPointsPage = lazy(() => import('./pages/panel/pos/PosStaffPointsPage').then((m) => ({ default: m.PosStaffPointsPage })));
const PosStaffWalletsPage = lazy(() => import('./pages/panel/pos/PosStaffWalletsPage').then((m) => ({ default: m.PosStaffWalletsPage })));
const MyStaffPointsPage = lazy(() => import('./pages/staff/MyStaffPointsPage').then((m) => ({ default: m.MyStaffPointsPage })));
const MyStaffPurchasePage = lazy(() => import('./pages/staff/MyStaffPurchasePage').then((m) => ({ default: m.MyStaffPurchasePage })));
const InvoiceLinesPage = lazy(() => import('./pages/panel/finance/InvoiceLinesPage').then((m) => ({ default: m.InvoiceLinesPage })));
const LedgerTagsPage = lazy(() => import('./pages/panel/finance/LedgerTagsPage').then((m) => ({ default: m.LedgerTagsPage })));
const CorporatePage = lazy(() => import('./pages/panel/finance/CorporatePage').then((m) => ({ default: m.CorporatePage })));
const GiftCardsPage = lazy(() => import('./pages/panel/finance/GiftCardsPage').then((m) => ({ default: m.GiftCardsPage })));
const VatReportsPage = lazy(() => import('./pages/panel/finance/VatReportsPage').then((m) => ({ default: m.VatReportsPage })));
const AccountingClosePage = lazy(() => import('./pages/panel/accounting/AccountingClosePage').then((m) => ({ default: m.AccountingClosePage })));
const FranchiseOfficePage = lazy(() => import('./pages/panel/franchise/FranchiseOfficePage').then((m) => ({ default: m.FranchiseOfficePage })));
const FranchiseDailyPage = lazy(() => import('./pages/panel/franchise/FranchiseDailyPage').then((m) => ({ default: m.FranchiseDailyPage })));
const FinanceSettingsPage = lazy(() => import('./pages/panel/finance/FinanceSettingsPage').then((m) => ({ default: m.FinanceSettingsPage })));
// Banka, çek-senet, hazine ve vergi takvimi.
const BankAccountsPage = lazy(() => import('./pages/panel/finance/BankAccountsPage').then((m) => ({ default: m.BankAccountsPage })));
const ChequesPage = lazy(() => import('./pages/panel/finance/ChequesPage').then((m) => ({ default: m.ChequesPage })));
const TreasuryPage = lazy(() => import('./pages/panel/finance/TreasuryPage').then((m) => ({ default: m.TreasuryPage })));
const TaxCalendarPage = lazy(() => import('./pages/panel/finance/TaxCalendarPage').then((m) => ({ default: m.TaxCalendarPage })));
const StockOverviewPage = lazy(() => import('./pages/panel/stock/OverviewPage').then((m) => ({ default: m.StockOverviewPage })));
const StockProductsPage = lazy(() => import('./pages/panel/stock/ProductsPage').then((m) => ({ default: m.StockProductsPage })));
const StockProductDetailPage = lazy(() => import('./pages/panel/stock/ProductDetailPage').then((m) => ({ default: m.StockProductDetailPage })));
const StockEntriesPage = lazy(() => import('./pages/panel/stock/EntriesPage').then((m) => ({ default: m.StockEntriesPage })));
const StockLevelsPage = lazy(() => import('./pages/panel/stock/LevelsPage').then((m) => ({ default: m.StockLevelsPage })));
const StockMovementsPage = lazy(() => import('./pages/panel/stock/MovementsPage').then((m) => ({ default: m.StockMovementsPage })));
const StockWastesPage = lazy(() => import('./pages/panel/stock/WastesPage').then((m) => ({ default: m.StockWastesPage })));
const StockRecipesPage = lazy(() => import('./pages/panel/stock/RecipesPage').then((m) => ({ default: m.StockRecipesPage })));
const StockCostsPage = lazy(() => import('./pages/panel/stock/CostsPage').then((m) => ({ default: m.StockCostsPage })));
const StockSaleDeductionPage = lazy(() => import('./pages/panel/stock/SaleDeductionPage').then((m) => ({ default: m.StockSaleDeductionPage })));
const StockCountsPage = lazy(() => import('./pages/panel/stock/CountsPage').then((m) => ({ default: m.StockCountsPage })));
const StockCountDetailPage = lazy(() => import('./pages/panel/stock/CountsPage').then((m) => ({ default: m.StockCountDetailPage })));
const StockCountCheckPage = lazy(() => import('./pages/panel/stock/CountsPage').then((m) => ({ default: m.StockCountCheckPage })));
const StockTransfersPage = lazy(() => import('./pages/panel/stock/TransfersPage').then((m) => ({ default: m.StockTransfersPage })));
const StockProductRequestsPage = lazy(() => import('./pages/panel/stock/ProductRequestsPage'));
const StockConsumptionPage = lazy(() => import('./pages/panel/stock/ConsumptionPage').then((m) => ({ default: m.StockConsumptionPage })));
const StockLotsPage = lazy(() => import('./pages/panel/stock/LotsPage'));
const StockReportsPage = lazy(() => import('./pages/panel/stock/StockReportsPage'));
const ProductionPage = lazy(() => import('./pages/panel/production/ProductionPage'));
const StockSettingsPage = lazy(() => import('./pages/panel/stock/SettingsPage').then((m) => ({ default: m.StockSettingsPage })));
const PurchasingPage = lazy(() => import('./pages/panel/purchasing/PurchasingPage'));
const InspectionsPage = lazy(() => import('./pages/panel/inspections/InspectionsPage').then((m) => ({ default: m.InspectionsPage })));
const InspectionDetailPage = lazy(() => import('./pages/panel/inspections/InspectionDetailPage').then((m) => ({ default: m.InspectionDetailPage })));
const InspectionPrintPage = lazy(() => import('./pages/panel/inspections/InspectionPrintPage').then((m) => ({ default: m.InspectionPrintPage })));
const InspectionQuestionsPage = lazy(() => import('./pages/panel/inspections/QuestionBankPage').then((m) => ({ default: m.QuestionBankPage })));
const InspectionFormsPage = lazy(() => import('./pages/panel/inspections/FormsPage').then((m) => ({ default: m.FormsPage })));
const InspectionPlanPage = lazy(() => import('./pages/panel/inspections/PlanPage').then((m) => ({ default: m.PlanPage })));
const InspectionReportPage = lazy(() => import('./pages/panel/inspections/ReportPage').then((m) => ({ default: m.ReportPage })));
const MyInspectionsPage = lazy(() => import('./pages/staff/MyInspectionsPage').then((m) => ({ default: m.MyInspectionsPage })));
const MyInspectionPage = lazy(() => import('./pages/staff/MyInspectionsPage').then((m) => ({ default: m.MyInspectionPage })));
const AccountPage = lazy(() => import('./pages/panel/account/AccountPage').then((m) => ({ default: m.AccountPage })));
const EmailChangeConfirmPage = lazy(() => import('./pages/auth/EmailChangeConfirmPage').then((m) => ({ default: m.EmailChangeConfirmPage })));
const MyAccountPage = lazy(() => import('./pages/staff/MyAccountPage').then((m) => ({ default: m.MyAccountPage })));
const MyHrScorePage = lazy(() => import('./pages/staff/MyHrScorePage').then((m) => ({ default: m.MyHrScorePage })));
const SettingsHubPage = lazy(() => import('./pages/panel/settings/SettingsHubPage').then((m) => ({ default: m.SettingsHubPage })));
const AuditTrailPage = lazy(() => import('./pages/panel/AuditTrailPage').then((m) => ({ default: m.AuditTrailPage })));
const NotificationsPage = lazy(() => import('./pages/panel/notifications/NotificationsPage').then((m) => ({ default: m.NotificationsPage })));
const SupportPage = lazy(() => import('./pages/panel/support/SupportPage').then((m) => ({ default: m.SupportPage })));
const SupportTicketPage = lazy(() => import('./pages/panel/support/SupportTicketPage').then((m) => ({ default: m.SupportTicketPage })));
const HrScorePage = lazy(() => import('./pages/panel/HrScorePage').then((m) => ({ default: m.HrScorePage })));
const PlatformSupportPage = lazy(() => import('./pages/platform/PlatformSupportPage').then((m) => ({ default: m.PlatformSupportPage })));
const PlatformSupportTicketPage = lazy(() => import('./pages/platform/PlatformSupportPage').then((m) => ({ default: m.PlatformSupportTicketPage })));
const PlatformFeedbackPage = lazy(() => import('./pages/platform/PlatformFeedbackPage').then((m) => ({ default: m.PlatformFeedbackPage })));
const HqMessagesPage = lazy(() => import('./pages/panel/iletisim/HqMessagesPage').then((m) => ({ default: m.HqMessagesPage })));
const HqConversationPage = lazy(() => import('./pages/panel/iletisim/HqConversationPage').then((m) => ({ default: m.HqConversationPage })));
const FeedbackPage = lazy(() => import('./pages/panel/iletisim/FeedbackPage').then((m) => ({ default: m.FeedbackPage })));
const StaffHome = lazy(() => import('./pages/staff/StaffHome').then((m) => ({ default: m.StaffHome })));
// Kapanış turu (k-egitim): eğitim modülü ve prim paylaşımı.
const TrainingPage = lazy(() => import('./pages/panel/TrainingPage').then((m) => ({ default: m.TrainingPage })));
const TrainingCoursePage = lazy(() => import('./pages/panel/TrainingCoursePage').then((m) => ({ default: m.TrainingCoursePage })));
const MyTrainingPage = lazy(() => import('./pages/staff/MyTrainingPage').then((m) => ({ default: m.MyTrainingPage })));
const MyTrainingCoursePage = lazy(() => import('./pages/staff/MyTrainingPage').then((m) => ({ default: m.MyTrainingCoursePage })));
const BonusSharePage = lazy(() => import('./pages/panel/BonusSharePage').then((m) => ({ default: m.BonusSharePage })));

function RequireAuth({ children }: { children: ReactNode }) {
  const { token, loading, user, setInteractive } = useSession();
  useEffect(() => {
    setInteractive(true);
    return () => setInteractive(false);
  }, [setInteractive]);
  const location = useLocation();
  // Sayfa açıldıktan sonra biten oturum çıkıştır: sonraki kişi önceki kişinin sayfasına düşmesin.
  const opened = useRef(false);
  if (token && !loading && user) opened.current = true;
  if (!token) {
    const known = moduleTarget(location.pathname + location.search);
    return <Navigate to="/giris" replace state={{ from: known ?? (opened.current && returnTarget(location.pathname) ? null : location.pathname) }} />;
  }
  if (loading) return <Loading />;
  return <>{children}</>;
}

/** Hesap seçilmiş ve o hesaptaki yetki yüklenmiş olmalı. */
function RequireAccount({ children, manager }: { children: ReactNode; manager?: boolean }) {
  const { accountId, selectAccount, locked } = useSession();
  const loc = useLocation();
  const access = useAccess();
  // Hesabı olmayan işletmesiz platform yöneticisi müşteri panelinde bilgi ekranı görür.
  if (!accountId) return <PlatformOnlyCheck><Navigate to="/hesaplar" replace state={{ from: moduleTarget(loc.pathname + loc.search) }} /></PlatformOnlyCheck>;
  if (access.isPending) return <Loading />;
  if (access.isError && (!locked || !access.data)) {
    return (
      <Box sx={{ p: 3, maxWidth: 480, mx: 'auto' }}>
        <Alert severity="error" sx={{ mb: 2 }}>
          {errorText(access.error)}
        </Alert>
        <Button variant="contained" onClick={() => selectAccount(null)}>
          {t('Başka hesap seç')}
        </Button>
      </Box>
    );
  }
  if (manager && !isManager(access.data)) return <Navigate to="/m" replace />;
  return <CameraEntry>{children}</CameraEntry>;
}

/** roofpos.com'da yeni sitenin de karşılığı olan sayfalar (apps/site). */
const TANITIM_YOLLARI = ['/', '/fiyatlar', '/ek-moduller', TERMS.path, PRIVACY_NOTICE.path, ...sitePaths];

/** Ziyaretçiye tanıtım sayfası; oturum açmış kullanıcıya kendi ana ekranı. */
function Root() {
  const { token } = useSession();
  if (!token) return window.location.hostname === 'app.roofpos.com' ? <Navigate to="/giris" replace /> : <TanitimSayfasi yollar={TANITIM_YOLLARI}><LandingPage /></TanitimSayfasi>;
  return (
    <RequireAuth>
      <Home />
    </RequireAuth>
  );
}

function Home() {
  const { accountId } = useSession();
  const access = useAccess();
  // İşletmesiz platform yöneticisi doğrudan yönetim paneline gider.
  if (!accountId) return <PlatformOnlyCheck redirect><Navigate to="/hesaplar" replace /></PlatformOnlyCheck>;
  if (access.isPending) return <Loading />;
  if (access.isError) return <Navigate to="/hesaplar" replace />;
  return <Navigate to={homePath(access.data)} replace />;
}

/** Personel ekranı: oturum ve seçili hesap gerekir. */
function Staff({ children }: { children: ReactNode }) {
  const { pathname, search, hash, state } = useLocation();
  // Personel kısayolu /m/ ile sınırlı. Eski /m bağlantısı ve geri dönüşler de bu kapsamda kalsın.
  const staffHome = pathname === '/m' && roofShortcut(window.location.hostname, pathname) === 'staff';
  return (
    <RequireAuth>
      <RequireAccount>
        {staffHome ? <Navigate to={{ pathname: '/m/', search, hash }} state={state} replace /> : <StaffLanguage>{children}</StaffLanguage>}
      </RequireAccount>
    </RequireAuth>
  );
}

/** Abonelik gibi yalnızca hesap sahibinin göreceği sayfalar. */
function OwnerOnly({ children }: { children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!access.data) return <Navigate to="/panel" replace />;
  if (!isOwner(access.data)) return <Denied need={{ permissions: [], ownerOnly: true }} />;
  return <>{children}</>;
}

// Bildirim başka bir hesaba aitse önce hesap seçimi. Dosya ve abonelik
// verileri ancak seçilen hesabın satış yetkisi doğrulandıktan sonra yüklenir.
function ReportDeliveryRoute() {
  const [params, setParams] = useSearchParams();
  const { accountId, accounts, selectAccount, view } = useSession();
  const requested = params.get('hesap');
  // Yanlış hesabın dosyalarını gösterme. Hesabı yalnız açık kullanıcı seçimiyle değiştir.
  if (params.get('sekme') !== 'abonelikler' && params.has('dosya') && params.has('hesap') && requested !== accountId) {
    const target = !view && accounts.find(a => a.id === requested && a.status !== 'SUSPENDED');
    return (
      <Stack spacing={2} alignItems="flex-start">
        <Alert severity="info">{target
          ? t('Bu rapor {hesap} hesabına ait. Dosyayı görmek için o hesaba geçin.', { hesap: target.name })
          : t('Bu hesaptan bildirimdeki dosyaya erişilemiyor.')}</Alert>
        {target && <Button variant="contained" onClick={() => selectAccount(target.id)}>{t('{hesap} hesabına geç', { hesap: target.name })}</Button>}
        <Button onClick={() => setParams({}, { replace: true })}>{t('Bu hesabın raporlarını göster')}</Button>
      </Stack>
    );
  }
  return (
    <RequirePermission permission="SALES_VIEW">
      <ReportDeliveryPage />
    </RequirePermission>
  );
}

/**
 * Yetkisi olmayan menüde görmez; bağlantıyla gelirse panele döner. İzin
 * kapalı bir modüle bağlıysa (ör. satış ve kasa) "modül kapalı" anlatılır.
 */
function RequirePermission({ permission, needsModule, children }: { permission: PermissionKey; needsModule?: ModuleKey; children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  const module = needsModule && !moduleOn(access.data, needsModule) ? needsModule : moduleBlocking(access.data, permission);
  if (module) return <ModuleOff label={t(MODULE_LABEL[module])} canManage={can(access.data, 'ACCOUNT_MANAGE')} need={{ permissions: [permission], module }} />;
  if (!can(access.data, permission)) return <Denied need={{ permissions: [permission], module: needsModule ?? null }} />;
  return <>{children}</>;
}

/**
 * İzinlerden biri yeter (ör. kasa kapanışını giren ya da onaylayan). İzinler
 * kapalı bir modüle bağlıysa "modül kapalı" anlatılır.
 */
function RequireAnyPermission({ anyOf, children }: { anyOf: readonly PermissionKey[]; children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (canAny(access.data, anyOf)) return <>{children}</>;
  const module = moduleBlocking(access.data, anyOf[0]);
  if (module) return <ModuleOff label={t(MODULE_LABEL[module])} canManage={can(access.data, 'ACCOUNT_MANAGE')} need={{ permissions: [...anyOf], module }} />;
  return <Denied need={{ permissions: [...anyOf] }} />;
}

/**
 * Yetkisiz sayfadan panele dönüş; hangi sayfanın neden açılmadığı adres
 * durumunda taşınır. Panel bunu "Bu sayfayı neden göremiyorum?" kutusu
 * olarak gösterir ve hesap sahibinden erişim istemeyi sunar (üstünlük
 * turu, kabuk 80). Adres yine /panel olur: eski bağlantı davranışı aynı.
 */
function Denied({ need }: { need: { permissions: string[]; module?: string | null; ownerOnly?: boolean } }) {
  const location = useLocation();
  return <Navigate to="/panel" replace state={{ denied: { from: location.pathname, need } }} />;
}

function ModuleOff({ label, canManage, need }: { label: string; canManage: boolean; need?: { permissions: string[]; module?: string | null } }) {
  return (
    <Box sx={{ maxWidth: 560 }}>
      <PageHeader title={label} />
      <Alert
        severity="info"
        action={canManage && <Button color="inherit" size="small" component={Link} to={MODULES_PATH}>{t('Modüller')}</Button>}
      >
        {t('{modul} modülü bu hesapta kapalı.', { modul: label })}{' '}
        {canManage ? t('Ayarlar > Modüller sayfasından açabilirsiniz.') : t('Açılması için hesap sahibiyle görüşün.')}
        {!canManage && need && <Suspense fallback={null}><AccessRequestButton need={need} /></Suspense>}
      </Alert>
    </Box>
  );
}

/**
 * İşletme türüne bağlı sayfa (ör. franchise ekranları). Türü uymayan hesap
 * menüde görmez; adresle gelirse yetkisiz sayfa gibi panele döner.
 */
function RequireModel({ models, children }: { models: readonly BusinessModel[]; children: ReactNode }) {
  const access = useAccess();
  if (access.isPending) return <Loading />;
  if (!modelAllows(access.data, models)) return <Navigate to="/panel" replace />;
  return <>{children}</>;
}

/** Görüntüleme sekmesinde yönetici paneli açılmaz (jeton yalnızca o hesabı salt okunur gösterir). */
function NotInView({ children }: { children: ReactNode }) {
  const { view } = useSession();
  if (view) return <Navigate to="/panel" replace />;
  return <>{children}</>;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const { token, accounts, loading } = useSession();
  const location = useLocation();
  // Oturum değişikliği, giriş formundaki yönlendirmeden önce işlenebilir.
  const target = returnTarget(location.state?.from);
  if (target && loading && !isStaffSite()) return <Loading />;
  if (token && !isStaffSite() && target && accounts.length) {
    return <Navigate to={accounts.length === 1 ? target : '/hesaplar'} state={{ from: target }} replace />;
  }
  if (token) return <Navigate to={isStaffSite() ? adminPath() : location.state?.from === adminPath() ? adminPath() : '/'} replace />;
  return <>{children}</>;
}

/**
 * Yönetim paneli yolları. Müşteri adresinde `/yonetim`, personel adresinde
 * `/panel` altında (lib/staffSite). Yetki her iki adreste de aynı kapıdan
 * (PlatformGate: sunucuda platform rolü + iki adımlı doğrulama) geçer.
 */
function adminRoutes(base: string, legacy = false) {
  return (
    <Route
      path={base}
      element={
        <RequireAuth>
          <NotInView>
            {/* Personel adresi ayarlıysa müşteri adresindeki eski yol oraya gider. */}
            <AdminElsewhere enabled={legacy}>
              <PlatformGate>
                <PlatformLayout />
              </PlatformGate>
            </AdminElsewhere>
          </NotInView>
        </RequireAuth>
      }
    >
        <Route index element={<PlatformOverviewPage />} />
        <Route path="hesaplar" element={<PlatformAccountsPage />} />
        <Route path="hesaplar/:id" element={<PlatformAccountPage />} />
        <Route path="odemeler" element={<PlatformPaymentsPage />} />
        <Route path="faturalar" element={<PlatformInvoicesPage />} />
        <Route path="epostalar" element={<PlatformNoticesPage />} />
        <Route path="market" element={<PlatformMarketPage />} />
        <Route path="ayarlar" element={<PlatformSettingsPage />} />
        <Route path="iletisim" element={<PlatformChannelsPage />} />
        <Route path="tanilama" element={<PlatformDiagnosticsPage />} />
        <Route path="kayit" element={<PlatformAuditPage />} />
        <Route path="destek" element={<PlatformSupportPage />} />
        <Route path="destek/:id" element={<PlatformSupportTicketPage />} />
        <Route path="oneriler" element={<PlatformFeedbackPage />} />
        <Route path="yenilikler" element={<PlatformReleaseNotesPage />} />
        <Route path="indirmeler" element={<PlatformDownloadsPage />} />
        <Route path="yapay-zeka" element={<PlatformAiPage />} />
        <Route path="ekip" element={<PlatformStaffPage />} />
        <Route path="guncellemeler" element={<PlatformUpdatesPage />} />
    </Route>
  );
}

/** Testlerde değiştirilir: başka alan adına tam sayfa geçiş. */
export const siteNavigation = { go: (url: string) => window.location.replace(url) };

/** Müşteri adresinde `/yonetim...` → personel adresinde `/panel...` (ayarlıysa). */
function AdminElsewhere({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const location = useLocation();
  const target = enabled ? staffAdminUrl(location.pathname, location.search, location.hash) : null;
  useEffect(() => {
    if (target) siteNavigation.go(target);
  }, [target]);
  if (target) return <Loading label={t('Yönetim paneline yönlendiriliyor')} />;
  return <>{children}</>;
}

/** Personel adresinde eski `/yonetim...` bağlantıları `/panel...` olur. */
function LegacyAdminRedirect() {
  const location = useLocation();
  const rest = location.pathname.slice(LEGACY_ADMIN_BASE.length);
  return <Navigate to={STAFF_ADMIN_BASE + (rest.startsWith('/') ? rest : '') + location.search + location.hash} replace />;
}

/** Personel adresinde müşteri yolları açılmaz: ne olduğu anlatılır, döngü yok. */
function StaffSiteOnly() {
  const location = useLocation();
  const customer = customerSiteUrl(location.pathname + location.search);
  return (
    <Box sx={{ p: 3, maxWidth: 520, mx: 'auto', mt: { xs: 2, sm: 8 } }}>
      <Alert severity="info" sx={{ mb: 2 }}>
        {t('Bu adres yalnız platform ekibi içindir; yönetim paneli burada açılır. İşletme paneli, kayıt ve satış ekranı müşteri adresindedir.')}
      </Alert>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="contained" component={Link} to={STAFF_ADMIN_BASE}>
          {t('Yönetim paneline git')}
        </Button>
        {customer && (
          <Button component="a" href={customer}>
            {t('Müşteri adresine git')}
          </Button>
        )}
      </Box>
    </Box>
  );
}

/**
 * Personel adresi (platform ekibi): yalnız giriş, parola işlemleri, yasal
 * metinler, görüntüleme aktarımı ve `/panel` altında yönetim paneli.
 */
function StaffSiteRoutes() {
  return (
    <Routes>
      <Route path="/giris" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/sifremi-unuttum" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
      <Route path="/sifre-yenile" element={<ResetPasswordPage />} />
      <Route path="/eposta-dogrula" element={<VerifyEmailPage />} />
      <Route path="/eposta-degistir" element={<EmailChangeConfirmPage />} />
      <Route path={TERMS.path} element={<LegalPage doc={TERMS} />} />
      <Route path={PRIVACY_NOTICE.path} element={<LegalPage doc={PRIVACY_NOTICE} />} />
      <Route path="/goruntule" element={<ViewHandoffPage />} />
      {adminRoutes(STAFF_ADMIN_BASE)}
      <Route path={LEGACY_ADMIN_BASE + '/*'} element={<LegacyAdminRedirect />} />
      <Route path="/" element={<Navigate to={STAFF_ADMIN_BASE} replace />} />
      <Route path="*" element={<StaffSiteOnly />} />
    </Routes>
  );
}

export function AppRoutes() {
  const { view } = useSession();
  // Personel adresi: yönetim paneli `/panel`. Görüntüleme sekmesi (destek ekibinin
  // salt okunur müşteri görünümü) bu adreste de müşteri ekranlarını kullanır.
  if (isStaffSite() && !view) {
    return (
      <Suspense fallback={<Loading />}>
        <StaffSiteRoutes />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={<Loading />}>
      <Routes>
        {sitePaths.map(path => <Route key={path} path={path} element={<TanitimSayfasi yollar={TANITIM_YOLLARI}><LandingPage key={path} page={path} /></TanitimSayfasi>} />)}
        <Route path="/ek-moduller" element={<TanitimSayfasi yollar={TANITIM_YOLLARI}><PricingPage modulesOnly /></TanitimSayfasi>} />
        <Route path="/fiyatlar" element={<TanitimSayfasi yollar={TANITIM_YOLLARI}><PricingPage /></TanitimSayfasi>} />
        <Route path="/giris" element={<GuestOnly><LoginPage /></GuestOnly>} />
        <Route path="/kayit" element={<GuestOnly><SignupPage /></GuestOnly>} />
        <Route path="/sifremi-unuttum" element={<GuestOnly><ForgotPasswordPage /></GuestOnly>} />
        <Route path="/sifre-yenile" element={<ResetPasswordPage />} />
        <Route path="/davet" element={<AcceptInvitePage />} />
        <Route path="/m/baglan" element={<PhoneLinkPage />} />
        <Route path={VIEW_ENDED_PATH} element={<ViewEndedPage />} />
        <Route path="/mutabakat/:token" element={<MutabakatAnswerPage />} />
        <Route path="/itiraz/:token" element={<ItirazAnswerPage />} />
        <Route path="/rezervasyon/istek/:reference" element={<RezervasyonIstekPage />} />
        <Route path="/rezervasyon/istek/:reference/yemek" element={<OnSiparisPage />} />
        <Route path="/rezervasyon/sira/:token" element={<SiraPage />} />
        <Route path="/rezervasyon/:token" element={<RezervasyonPage />} />
        <Route path="/eposta-dogrula" element={<VerifyEmailPage />} />
        <Route path="/eposta-degistir" element={<EmailChangeConfirmPage />} />
        <Route path={TERMS.path} element={<TanitimSayfasi yollar={TANITIM_YOLLARI}><LegalPage doc={TERMS} /></TanitimSayfasi>} />
        <Route path={PRIVACY_NOTICE.path} element={<TanitimSayfasi yollar={TANITIM_YOLLARI}><LegalPage doc={PRIVACY_NOTICE} /></TanitimSayfasi>} />
        <Route path="/hesaplar" element={<RequireAuth><PlatformOnlyCheck><AccountPickerPage /></PlatformOnlyCheck></RequireAuth>} />
        <Route path="/baglan/yapay-zeka" element={<OAuthConsentPage />} />
        <Route
          path="/panel"
          element={
            <RequireAuth>
              <RequireAccount manager>
                <PanelLayout />
              </RequireAccount>
            </RequireAuth>
          }
        >
          <Route index element={<OverviewPage />} />
          <Route path="isletmeler" element={<BusinessesPage />} />
          <Route path="subeler" element={<BranchesPage />} />
          <Route path="sube-agi" element={<RequirePermission permission="BRANCH_VIEW"><NetworkPage /></RequirePermission>} />
          <Route path="kisiler" element={<PeoplePage />} />
          <Route path="kisiler/:id" element={<RequirePermission permission="MEMBER_VIEW"><PersonDetailPage /></RequirePermission>} />
          <Route path="belgeler" element={<RequirePermission permission="PERSONNEL_VIEW"><PersonnelDocumentsPage /></RequirePermission>} />
          <Route path="roller" element={<RolesPage />} />
          <Route path="vardiya" element={<ShiftPlanPage />} />
          <Route path="vardiya-talepleri" element={<RequirePermission permission="SHIFT_MANAGE"><ShiftRequestsPage /></RequirePermission>} />
          <Route path="vardiya-sablonlari" element={<RequirePermission permission="SHIFT_MANAGE"><ShiftTemplatesPage /></RequirePermission>} />
          <Route path="acik-vardiyalar" element={<RequirePermission permission="SHIFT_MANAGE"><OpenShiftsPanelPage /></RequirePermission>} />
          <Route path="giris-cikis" element={<AttendancePanelPage />} />
          <Route path="mesai" element={<Navigate to="/panel/giris-cikis" replace />} />
          <Route path="onaylar" element={<RequireAnyPermission anyOf={['LEAVE_APPROVE', 'SHIFT_MANAGE', 'ATTENDANCE_MANAGE']}><ApprovalsPage /></RequireAnyPermission>} />
          <Route path="fazla-mesai" element={<RequirePermission permission="ATTENDANCE_MANAGE"><OvertimePage /></RequirePermission>} />
          <Route path="mesai-kurallari" element={<RequirePermission permission="ATTENDANCE_MANAGE"><AttendanceRulesPage /></RequirePermission>} />
          <Route path="giris-cikis/kiosk" element={<RequirePermission permission="ATTENDANCE_MANAGE"><KiosksPage /></RequirePermission>} />
          <Route path="gorevler" element={<TasksPanelPage />} />
          <Route path="gorevler/bugun" element={<RequirePermission permission="TASK_MANAGE"><TaskDayPage /></RequirePermission>} />
          <Route path="gorevler/takvim" element={<RequirePermission permission="TASK_MANAGE"><TaskCalendarPage /></RequirePermission>} />
          <Route path="gorevler/rapor" element={<RequirePermission permission="TASK_MANAGE"><TaskReportPage /></RequirePermission>} />
          <Route path="gorevler/rapor/gorev" element={<RequirePermission permission="TASK_MANAGE"><TaskSingleReportPage /></RequirePermission>} />
          <Route path="gorevler/sablonlar" element={<RequirePermission permission="TASK_MANAGE"><TaskLibraryPage /></RequirePermission>} />
          <Route path="izinler" element={<LeavesPanelPage />} />
          <Route path="vardiya-devri" element={<RequirePermission permission="TASK_VIEW"><HandoverPanelPage /></RequirePermission>} />
          <Route path="planlama-ayarlari" element={<RequirePermission permission="SHIFT_MANAGE"><PlanningSettingsPage /></RequirePermission>} />
          <Route path="calisma-saatleri" element={<RequirePermission permission="REPORT_VIEW"><WorkingHoursPage /></RequirePermission>} />
          <Route path="puantaj" element={<RequirePermission permission="REPORT_VIEW"><TimesheetPage /></RequirePermission>} />
          <Route path="sayim" element={<RequirePermission permission="COUNT_MANAGE"><CountsPage /></RequirePermission>} />
          <Route path="belge-onaylari" element={<RequireAnyPermission anyOf={['DOC_ACK_MANAGE', 'DOC_ACK_VIEW']}><AckDocumentsPage /></RequireAnyPermission>} />
          <Route path="belge-onaylari/:id" element={<RequireAnyPermission anyOf={['DOC_ACK_MANAGE', 'DOC_ACK_VIEW']}><AckDocumentDetailPage /></RequireAnyPermission>} />
          <Route path="duyurular" element={<RequirePermission permission="ANNOUNCEMENT_MANAGE"><AnnouncementsPage /></RequirePermission>} />
          <Route path="gec-kalanlar" element={<RequirePermission permission="ATTENDANCE_VIEW"><LateTodayPage /></RequirePermission>} />
          <Route path="hatirlatmalar" element={<RequireAnyPermission anyOf={REMINDER_SETTINGS_READERS}><ReminderSettingsPage /></RequireAnyPermission>} />
          <Route path="prim" element={<RequirePermission permission="BONUS_MANAGE"><BonusPage /></RequirePermission>} />
          <Route path="prim-paylasimi" element={<RequirePermission permission="BONUS_MANAGE"><BonusSharePage /></RequirePermission>} />
          <Route path="egitim" element={<RequireAnyPermission anyOf={['PERSONNEL_MANAGE', 'PERSONNEL_VIEW']}><TrainingPage /></RequireAnyPermission>} />
          <Route path="egitim/:id" element={<RequireAnyPermission anyOf={['PERSONNEL_MANAGE', 'PERSONNEL_VIEW']}><TrainingCoursePage /></RequireAnyPermission>} />
          <Route path="raporlar" element={<RequirePermission permission="REPORT_VIEW"><ReportsPage /></RequirePermission>} />
          <Route path="raporlar/dosyalar" element={<ReportDeliveryRoute />} />
          <Route path="raporlar/gelen" element={<ReceivedReportsPage />} />
          <Route path="raporlar/franchise-gunluk" element={<RequirePermission permission="SALES_VIEW"><FranchiseDailyPage /></RequirePermission>} />
          <Route path="satislar" element={<RequirePermission permission="SALES_VIEW"><SalesPage /></RequirePermission>} />
          <Route path="fisler" element={<RequirePermission permission="SALES_VIEW"><ReceiptsPage /></RequirePermission>} />
          <Route path="satis-raporlari" element={<RequirePermission permission="SALES_VIEW"><SalesReportsHub /></RequirePermission>} />
          <Route path="satis-raporlari/gruplar" element={<RequirePermission permission="SALES_VIEW"><ReportGroupsPage /></RequirePermission>} />
          <Route path="satis-raporlari/is-gunu" element={<RequirePermission permission="SALES_VIEW"><DayRulePage /></RequirePermission>} />
          <Route path="satis-raporlari/:slug" element={<RequirePermission permission="SALES_VIEW"><SalesReportPage /></RequirePermission>} />
          <Route path="personel-maliyeti" element={<RequirePermission permission="PAYROLL_VIEW"><LaborCostPage /></RequirePermission>} />
          <Route path="personel-odemeleri" element={<RequirePermission permission="PAYROLL_VIEW"><StaffPaymentsPage /></RequirePermission>} />
          <Route path="tahmini-maas" element={<RequirePermission permission="PAYROLL_VIEW"><PayEstimatePage /></RequirePermission>} />
          <Route path="satis-kaynaklari" element={<RequirePermission permission="SALES_MANAGE"><SalesSourcesPage /></RequirePermission>} />
          <Route path="kasa-merkezi" element={<RequirePermission permission="POS_HUB_MANAGE"><PosHubPage /></RequirePermission>} />
          <Route path="finans/kasa-kapanisi" element={<RequireAnyPermission anyOf={CLOSING_READERS}><CashClosingPage /></RequireAnyPermission>} />
          <Route path="finans/giderler" element={<RequireAnyPermission anyOf={FINANCE_READERS}><ExpensesPage /></RequireAnyPermission>} />
          <Route path="finans/sabit-maliyetler" element={<RequireAnyPermission anyOf={FINANCE_READERS}><RecurringCostsPage /></RequireAnyPermission>} />
          <Route path="finans/sabit-maliyetler/:id" element={<RequireAnyPermission anyOf={FINANCE_READERS}><RecurringCostDetailPage /></RequireAnyPermission>} />
          <Route path="finans/diger-odemeler" element={<RequireAnyPermission anyOf={OTHER_PAYMENT_READERS}><OtherPaymentsPage /></RequireAnyPermission>} />
          <Route path="finans/elle-ciro" element={<RequireAnyPermission anyOf={FINANCE_READERS}><ManualRevenuePage /></RequireAnyPermission>} />
          <Route path="finans/raporlar" element={<RequirePermission permission="FINANCE_VIEW"><FinanceReportsPage /></RequirePermission>} />
          <Route path="finans/ayarlar" element={<RequireAnyPermission anyOf={FINANCE_READERS}><FinanceSettingsPage /></RequireAnyPermission>} />
          <Route path="finans/faturalar" element={<RequireAnyPermission anyOf={LEDGER_READERS}><InvoicesPage /></RequireAnyPermission>} />
          <Route path="finans/faturalar/yeni" element={<RequirePermission permission="INVOICE_CREATE"><InvoiceFormPage /></RequirePermission>} />
          <Route path="finans/faturalar/:id/duzenle" element={<RequireAnyPermission anyOf={LEDGER_READERS}><InvoiceFormPage /></RequireAnyPermission>} />
          <Route path="finans/e-belge" element={<RequireAnyPermission anyOf={EBELGE_READERS}><EInvoicePage /></RequireAnyPermission>} />
          <Route path="finans/toplu-fatura-okuma" element={<RequireAnyPermission anyOf={EBELGE_READERS}><InvoiceBatchPage /></RequireAnyPermission>} />
          <Route path="finans/fatura-eslesmeleri" element={<RequireAnyPermission anyOf={LINE_MATCH_READERS}><LineMatchesPage /></RequireAnyPermission>} />
          <Route path="sadakat/uyeler" element={<RequirePermission permission="LOYALTY_MANAGE"><LoyaltyMembersPage /></RequirePermission>} />
          <Route path="sadakat/kasa" element={<RequirePermission permission="LOYALTY_MANAGE"><PosLoyaltyProgramPage /></RequirePermission>} />
          <Route path="sadakat/tanitim" element={<RequirePermission permission="ACCOUNT_MANAGE"><LoyaltyIntroPage /></RequirePermission>} />
          <Route path="sadakat/program" element={<RequirePermission permission="LOYALTY_MANAGE"><LoyaltyProgramPage /></RequirePermission>} />
          <Route path="sadakat/hareketler" element={<RequirePermission permission="LOYALTY_MANAGE"><LoyaltyTransactionsPage /></RequirePermission>} />
          <Route path="sadakat/rapor" element={<RequirePermission permission="LOYALTY_MANAGE"><LoyaltyReportPage /></RequirePermission>} />
          <Route path="sadakat/mobil-uygulama" element={<RequireAnyPermission anyOf={MOBILE_APP_PERMS}><MobileAppPage /></RequireAnyPermission>} />
          {posPanelRoutes(RequirePermission)}
          <Route path="satis-ekrani/odeme-raporlari" element={<RequirePermission permission="SALES_VIEW" needsModule="POS"><PosPaymentReportsPage /></RequirePermission>} />
          <Route path="satis-ekrani/urun-onerileri" element={<RequirePermission permission="POS_MANAGE"><ItemProposalsPage /></RequirePermission>} />
          <Route path="satis-ekrani/gelir-merkezleri" element={<RequirePermission permission="POS_MANAGE"><RevenueCentersPage /></RequirePermission>} />
          <Route path="satis-ekrani/platformlar" element={<RequirePermission permission="POS_MANAGE"><DeliveryPlatformsPage /></RequirePermission>} />
          <Route path="satis-ekrani/nakit-siniri" element={<RequireAnyPermission anyOf={['POS_MANAGE', 'POS_REPORTS_VIEW']}><PosCashLimitsPage /></RequireAnyPermission>} />
          <Route path="satis-ekrani/personel-puanlari" element={<RequirePermission permission="POS_MANAGE"><PosStaffPointsPage /></RequirePermission>} />
          <Route path="satis-ekrani/personel-indirimleri" element={<RequirePermission permission="POS_MANAGE"><PosStaffWalletsPage /></RequirePermission>} />
          {pos6PanelRoutes(RequirePermission)}
          <Route path="finans/tedarikciler" element={<RequireAnyPermission anyOf={LEDGER_READERS}><PartiesPage key="s" role="SUPPLIER" /></RequireAnyPermission>} />
          <Route path="finans/musteri-isletmeler" element={<RequireAnyPermission anyOf={LEDGER_READERS}><PartiesPage key="c" role="CUSTOMER" /></RequireAnyPermission>} />
          <Route path="finans/cariler" element={<Navigate to="/panel/finans/tedarikciler" replace />} />
          <Route path="finans/cariler/:id" element={<RequireAnyPermission anyOf={LEDGER_READERS}><PartyDetailPage /></RequireAnyPermission>} />
          <Route path="finans/mutabakat" element={<RequireAnyPermission anyOf={LEDGER_READERS}><MutabakatPage /></RequireAnyPermission>} />
          <Route path="finans/fatura-kalemleri" element={<RequireAnyPermission anyOf={LEDGER_READERS}><InvoiceLinesPage /></RequireAnyPermission>} />
          <Route path="finans/kdv-raporlari" element={<RequireAnyPermission anyOf={DEFINITION_READERS}><VatReportsPage /></RequireAnyPermission>} />
          <Route path="finans/etiketler" element={<RequireAnyPermission anyOf={DEFINITION_READERS}><LedgerTagsPage /></RequireAnyPermission>} />
          <Route path="finans/muhasebe-kapanisi" element={<RequireAnyPermission anyOf={FINANCE_READERS}><AccountingClosePage /></RequireAnyPermission>} />
          <Route path="finans/merkez-ofis" element={<RequirePermission permission="FINANCE_VIEW" needsModule="FINANCE"><FranchiseOfficePage /></RequirePermission>} />
          <Route path="finans/banka" element={<RequireAnyPermission anyOf={TREASURY_READERS}><BankAccountsPage /></RequireAnyPermission>} />
          <Route path="finans/cekler" element={<RequireAnyPermission anyOf={TREASURY_READERS}><ChequesPage /></RequireAnyPermission>} />
          <Route path="finans/hazine" element={<RequireAnyPermission anyOf={TREASURY_READERS}><TreasuryPage /></RequireAnyPermission>} />
          <Route path="finans/vergi-takvimi" element={<RequireAnyPermission anyOf={TREASURY_READERS}><TaxCalendarPage /></RequireAnyPermission>} />
          <Route path="finans/anlasmali-sirketler" element={<RequireAnyPermission anyOf={LEDGER_READERS}><CorporatePage /></RequireAnyPermission>} />
          <Route path="finans/hediye-kartlari" element={<RequireAnyPermission anyOf={LEDGER_READERS}><GiftCardsPage /></RequireAnyPermission>} />
          <Route path="stok/genel" element={<RequirePermission permission="STOCK_VIEW"><StockOverviewPage /></RequirePermission>} />
          <Route path="stok/durum" element={<RequirePermission permission="STOCK_VIEW"><StockLevelsPage /></RequirePermission>} />
          <Route path="stok/giris" element={<RequireAnyPermission anyOf={STOCK_ENTRY_READERS}><StockEntriesPage /></RequireAnyPermission>} />
          <Route path="stok/zayi" element={<RequireAnyPermission anyOf={STOCK_WASTE_READERS}><StockWastesPage /></RequireAnyPermission>} />
          <Route path="stok/urunler" element={<RequirePermission permission="STOCK_VIEW"><StockProductsPage /></RequirePermission>} />
          <Route path="stok/urunler/:id" element={<RequirePermission permission="STOCK_VIEW"><StockProductDetailPage /></RequirePermission>} />
          <Route path="stok/hareketler" element={<RequirePermission permission="STOCK_VIEW"><StockMovementsPage /></RequirePermission>} />
          <Route path="stok/receteler" element={<RequireAnyPermission anyOf={RECIPE_READERS}><StockRecipesPage /></RequireAnyPermission>} />
          <Route path="stok/maliyet" element={<RequireAnyPermission anyOf={RECIPE_READERS}><StockCostsPage /></RequireAnyPermission>} />
          <Route path="stok/satis-dusumu" element={<RequireAnyPermission anyOf={SALE_DEDUCTION_READERS}><StockSaleDeductionPage /></RequireAnyPermission>} />
          <Route path="stok/sayim" element={<RequireAnyPermission anyOf={COUNT_READERS}><StockCountsPage /></RequireAnyPermission>} />
          <Route path="stok/sayim/kontrol" element={<RequireAnyPermission anyOf={COUNT_READERS}><StockCountCheckPage /></RequireAnyPermission>} />
          <Route path="stok/sayim/:id" element={<RequireAnyPermission anyOf={COUNT_READERS}><StockCountDetailPage /></RequireAnyPermission>} />
          <Route path="stok/transfer" element={<RequireAnyPermission anyOf={TRANSFER_READERS}><StockTransfersPage /></RequireAnyPermission>} />
          <Route path="stok/urun-talepleri" element={<RequireAnyPermission anyOf={REQUEST_READERS}><StockProductRequestsPage /></RequireAnyPermission>} />
          <Route path="stok/tuketim" element={<RequirePermission permission="STOCK_VIEW"><StockConsumptionPage /></RequirePermission>} />
          <Route path="stok/partiler" element={<RequirePermission permission="STOCK_VIEW"><StockLotsPage /></RequirePermission>} />
          <Route path="stok/raporlar" element={<RequirePermission permission="STOCK_VIEW"><StockReportsPage /></RequirePermission>} />
          <Route path="stok/uretim" element={<RequireAnyPermission anyOf={PRODUCTION_READERS}><ProductionPage /></RequireAnyPermission>} />
          <Route path="stok/tanimlar" element={<RequireAnyPermission anyOf={STOCK_ALL}><StockSettingsPage /></RequireAnyPermission>} />
          <Route path="stok/satin-alma" element={<RequireAnyPermission anyOf={['STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_MANAGE']}><PurchasingPage /></RequireAnyPermission>} />
          <Route path="denetimler" element={<RequireAnyPermission anyOf={INSPECTION_ANY}><InspectionsPage /></RequireAnyPermission>} />
          <Route path="denetimler/rapor" element={<RequireAnyPermission anyOf={INSPECTION_REPORT}><InspectionReportPage /></RequireAnyPermission>} />
          <Route path="denetimler/plan" element={<RequireAnyPermission anyOf={INSPECTION_ANY}><InspectionPlanPage /></RequireAnyPermission>} />
          <Route path="denetimler/formlar" element={<RequireAnyPermission anyOf={INSPECTION_ANY}><InspectionFormsPage /></RequireAnyPermission>} />
          <Route path="denetimler/sorular" element={<RequireAnyPermission anyOf={INSPECTION_ANY}><InspectionQuestionsPage /></RequireAnyPermission>} />
          <Route path="denetimler/:id" element={<RequireAnyPermission anyOf={INSPECTION_ANY}><InspectionDetailPage /></RequireAnyPermission>} />
          <Route path="ayarlar" element={<SettingsHubPage />} />
          <Route path="ayarlar/api" element={<RequirePermission permission="API_MANAGE"><ApiAccessPage /></RequirePermission>} />
          <Route path="market" element={<RequirePermission permission="ACCOUNT_MANAGE"><MarketPage /></RequirePermission>} />
          <Route path="market/franchise" element={<RequireModel models={FRANCHISE_ONLY}><RequirePermission permission="ACCOUNT_MANAGE"><FranchisePage /></RequirePermission></RequireModel>} />
          <Route path="market/talepler" element={<RequireModel models={FRANCHISE_ONLY}><RequireAnyPermission anyOf={['ACCOUNT_MANAGE', 'POS_MANAGE']}><FranchiseRequestsPage /></RequireAnyPermission></RequireModel>} />
          <Route path="market/api" element={<RequirePermission permission="ACCOUNT_MANAGE"><RequirePermission permission="API_MANAGE" needsModule="API_ACCESS"><OpenApiPage /></RequirePermission></RequirePermission>} />
          <Route path="ayarlar/moduller" element={<RequirePermission permission="ACCOUNT_MANAGE"><ModulesPage /></RequirePermission>} />
          <Route path="yapay-zeka" element={<RequirePermission permission="AI_USE"><AiPage /></RequirePermission>} />
          <Route path="hesabim" element={<AccountPage />} />
          <Route path="islem-gecmisi" element={<RequirePermission permission="AUDIT_VIEW"><AuditTrailPage /></RequirePermission>} />
          <Route path="bildirimler" element={<NotificationsPage />} />
          <Route path="destek" element={<RequirePermission permission="SUPPORT_CREATE"><SupportPage /></RequirePermission>} />
          <Route path="destek/:id" element={<RequirePermission permission="SUPPORT_CREATE"><SupportTicketPage /></RequirePermission>} />
          <Route path="sube-yazismalari" element={<RequireAnyPermission anyOf={HQ_PERMS}><HqMessagesPage /></RequireAnyPermission>} />
          <Route path="sube-yazismalari/:id" element={<RequireAnyPermission anyOf={HQ_PERMS}><HqConversationPage /></RequireAnyPermission>} />
          <Route path="oneriler" element={<FeedbackPage />} />
          <Route path="ik-karnesi" element={<RequirePermission permission="REPORT_VIEW"><HrScorePage /></RequirePermission>} />
          <Route path="gizlilik" element={<PrivacyPage />} />
          <Route path="abonelik" element={<OwnerOnly><BillingPage /></OwnerOnly>} />
          <Route path="akis" element={<ActivityPage />} />
          <Route path="rehberler" element={<GuidesPage />} />
          <Route path="indirme" element={<DownloadsPage />} />
          <Route path="yenilikler" element={<ReleaseNotesPage />} />
          <Route path="yenilikler/:slug" element={<ReleaseNoteDetailPage />} />
          <Route path="yardim" element={<HelpPage />} />
          <Route path="*" element={<PanelNotFound />} />
        </Route>
        {adminRoutes(LEGACY_ADMIN_BASE, true)}
        <Route path="/goruntule" element={<ViewHandoffPage />} />
        <Route path="/m" element={<Staff><StaffHome /></Staff>} />
        <Route path="/m/giris-cikis" element={<Staff><MyAttendancePage /></Staff>} />
        <Route path="/m/pos-giris" element={<Staff><ConfirmTerminalPage /></Staff>} />
        <Route path="/m/qr" element={<Staff><QrScanPage /></Staff>} />
        {posAppRoute}
        {pos6AppRoutes}
        {deliveryRoutes}
        <Route
          path="/kiosk"
          element={
            // Kiosk ekranı paylaşılan tablettir: QR her zaman açık zeminde okunur.
            <FixedColorMode mode="light">
              <KioskPage />
            </FixedColorMode>
          }
        />
        <Route path="/m/vardiya" element={<Staff><MyShiftsPage /></Staff>} />
        <Route path="/m/vardiya/talep" element={<Staff><ShiftRequestPage /></Staff>} />
        <Route path="/m/musaitlik" element={<Staff><MyAvailabilityPage /></Staff>} />
        <Route path="/m/acik-vardiyalar" element={<Staff><OpenShiftsPage /></Staff>} />
        <Route path="/m/devir" element={<Staff><MyHandoverPage /></Staff>} />
        <Route path="/m/gorevler" element={<Staff><MyTasksPage /></Staff>} />
        <Route path="/m/izin" element={<Staff><MyLeavePage /></Staff>} />
        <Route path="/m/sayim" element={<Staff><MyCountPage /></Staff>} />
        <Route path="/m/prim" element={<Staff><MyBonusPage /></Staff>} />
        <Route path="/m/anket" element={<Staff><MySurveyPage /></Staff>} />
        <Route path="/m/egitim" element={<Staff><MyTrainingPage /></Staff>} />
        <Route path="/m/egitim/:id" element={<Staff><MyTrainingCoursePage /></Staff>} />
        <Route path="/m/belgelerim" element={<Staff><MyDocumentsPage /></Staff>} />
        <Route path="/m/belgelerim/:id" element={<Staff><MyDocumentPage /></Staff>} />
        <Route path="/m/duyurular" element={<Staff><MyAnnouncementsPage /></Staff>} />
        <Route path="/m/duyurular/:id" element={<Staff><MyAnnouncementPage /></Staff>} />
        <Route
          path="/belge-onay-kaydi/:id/:membershipId"
          element={
            // Yazdırılabilir onay kaydı: kâğıda açık zeminde çıkar.
            <FixedColorMode mode="light">
              <Staff>
                <RequireAnyPermission anyOf={['DOC_ACK_VIEW']}>
                  <AckRecordPrintPage />
                </RequireAnyPermission>
              </Staff>
            </FixedColorMode>
          }
        />
        <Route
          path="/vardiya-listesi/yazdir"
          element={
            // Yazdırılabilir vardiya listesi: kâğıda açık zeminde çıkar.
            <FixedColorMode mode="light">
              <Staff>
                <RequireAnyPermission anyOf={['SHIFT_VIEW']}>
                  <ShiftListPrintPage />
                </RequireAnyPermission>
              </Staff>
            </FixedColorMode>
          }
        />
        <Route path="/m/denetimler" element={<Staff><MyInspectionsPage /></Staff>} />
        <Route path="/m/sadakat" element={<Staff><LoyaltyStaffPage /></Staff>} />
        <Route path="/m/puanim" element={<Staff><MyStaffPointsPage /></Staff>} />
        <Route path="/m/puanim/onay/:token" element={<Staff><MyStaffPurchasePage /></Staff>} />
        <Route path="/m/denetimler/:id" element={<Staff><MyInspectionPage /></Staff>} />
        <Route
          path="/denetim-raporu/:id"
          element={
            // Yazdırılabilir denetim raporu: kâğıda açık zeminde çıkar.
            <FixedColorMode mode="light">
              <Staff>
                <RequireAnyPermission anyOf={INSPECTION_ANY}>
                  <InspectionPrintPage />
                </RequireAnyPermission>
              </Staff>
            </FixedColorMode>
          }
        />
        <Route path="/m/dosyam" element={<Staff><MyFilePage /></Staff>} />
        <Route path="/m/haftalik-ozet" element={<Staff><WeeklySummaryPage /></Staff>} />
        <Route path="/m/profil" element={<Staff><MyProfilePage /></Staff>} />
        <Route path="/m/verilerim" element={<Staff><MyDataPage /></Staff>} />
        <Route path="/m/hesabim" element={<Staff><MyAccountPage /></Staff>} />
        <Route path="/m/karnem" element={<Staff><MyHrScorePage /></Staff>} />
        <Route path="/" element={<Root />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
