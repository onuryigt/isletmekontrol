/**
 * Otomatik hesap filtresi (birinci kilit).
 *
 * Her sorguya o anki hesabın kimliği eklenir; hesap bilinmiyorsa sorgu
 * hiç çalışmaz. İkinci kilit PostgreSQL satır düzeyi güvenliğidir: bu
 * dosyada bir hata olsa bile veritabanı başka hesabın satırını vermez.
 *
 * Yazarken kod `accountId` alanını açıkça verir (tip güvenliği için); bu
 * filtre değerin oturumdaki hesapla aynı olduğunu doğrular, verilmemişse
 * ekler. İlişki nesnesi (`business: {connect}`) değil düz kimlik alanı
 * (`businessId`) kullanılır.
 */
import type { DbContext } from './request-context';

/** Hesaba ait modeller ve hesap kimliğini taşıyan alan. */
export const TENANT_MODELS: Readonly<Record<string, 'id' | 'accountId'>> = {
  Account: 'id',
  SupportAccessCode: 'accountId',
  Business: 'accountId',
  Branch: 'accountId',
  Role: 'accountId',
  RolePermission: 'accountId',
  Membership: 'accountId',
  MembershipUnit: 'accountId',
  Invitation: 'accountId',
  Shift: 'accountId',
  AttendanceRecord: 'accountId',
  Task: 'accountId',
  LeaveRequest: 'accountId',
  LeaveTypeSetting: 'accountId',
  LeavePolicy: 'accountId',
  WorkCondition: 'accountId',
  LeaveBalanceAdjustment: 'accountId',
  WeeklyOffDay: 'accountId',
  ShiftChangeRequest: 'accountId',
  Subscription: 'accountId',
  BillingProfile: 'accountId',
  BillingCard: 'accountId',
  Payment: 'accountId',
  Notification: 'accountId',
  PushDevice: 'accountId',
  MemberSession: 'accountId',
  MemberSecurity: 'accountId',
  MemberPhoneLink: 'accountId',
  MemberViewSession: 'accountId',
  AuditLog: 'accountId',
  SalesSource: 'accountId',
  SalesApiKey: 'accountId',
  SalesSourceEvent: 'accountId',
  PosAgent: 'accountId',
  ApiKey: 'accountId',
  ApiUsageDaily: 'accountId',
  ApiRequestLog: 'accountId',
  WebhookEndpoint: 'accountId',
  WebhookDelivery: 'accountId',
  PosExternalCode: 'accountId',
  ApiWriteRequest: 'accountId',
  KioskDevice: 'accountId',
  TaskRecurrence: 'accountId',
  TaskPhoto: 'accountId',
  TaskFile: 'accountId',
  TaskTemplate: 'accountId',
  TaskPoolItem: 'accountId',
  InspectionSection: 'accountId',
  InspectionQuestion: 'accountId',
  InspectionForm: 'accountId',
  InspectionSchedule: 'accountId',
  Inspection: 'accountId',
  InspectionAnswer: 'accountId',
  InspectionPhoto: 'accountId',
  InspectionAppeal: 'accountId',
  InspectionResponse: 'accountId',
  InspectionSignature: 'accountId',
  SalesImport: 'accountId',
  Sale: 'accountId',
  SaleItem: 'accountId',
  SalePayment: 'accountId',
  MemberPayRate: 'accountId',
  BranchSalesTarget: 'accountId',
  BranchSalesTargetResult: 'accountId',
  BranchSalesAlert: 'accountId',
  NotificationPreference: 'accountId',
  BranchQuietHours: 'accountId',
  NotificationOutbox: 'accountId',
  Invoice: 'accountId',
  BillingNotice: 'accountId',
  AccountOnboarding: 'accountId',
  AvailabilitySlot: 'accountId',
  ShiftHandover: 'accountId',
  ShiftHandoverItem: 'accountId',
  ShiftHandoverReceipt: 'accountId',
  OpenShift: 'accountId',
  OpenShiftApplication: 'accountId',
  ShiftTemplate: 'accountId',
  FixedShift: 'accountId',
  FixedShiftWeek: 'accountId',
  ShiftTemplateSlot: 'accountId',
  AccountModule: 'accountId',
  AccountFreeGrant: 'accountId',
  BreakType: 'accountId',
  AttendanceBreak: 'accountId',
  TimesheetSettings: 'accountId',
  BusinessHoliday: 'accountId',
  MemberRestDay: 'accountId',
  CountTemplate: 'accountId',
  CountTemplateItem: 'accountId',
  CountSession: 'accountId',
  CountEntry: 'accountId',
  BonusPlan: 'accountId',
  BonusPayout: 'accountId',
  StaffLedgerEntry: 'accountId',
  StaffLedgerDocument: 'accountId',
  BonusPointAdjustment: 'accountId',
  ProductCategory: 'accountId',
  PosMapping: 'accountId',
  PosDrawer: 'accountId',
  PosRevenueCenter: 'accountId',
  PosBranchItemOrder: 'accountId',
  PosBranchFavorite: 'accountId',
  PosClosedOperation: 'accountId',
  MemberExternalCode: 'accountId',
  PosDrawerSession: 'accountId',
  PosDrawerDay: 'accountId',
  PosAccountAllocation: 'accountId',
  PosCashLimit: 'accountId',
  PosCurrencyRate: 'accountId',
  PosPriceList: 'accountId',
  PosPriceListPrice: 'accountId',
  PosPriceListLink: 'accountId',
  PosCashLimitBreach: 'accountId',
  PosTillCashAlert: 'accountId',
  PosCashMovement: 'accountId',
  PosSpotCountDecision: 'accountId',
  PosDayClose: 'accountId',
  SaleAlertSettings: 'accountId',
  SaleReview: 'accountId',
  SaleAlertNotice: 'accountId',
  SaleRemovedItem: 'accountId',
  SaleVoidPayment: 'accountId',
  SalePriceChange: 'accountId',
  ProductReportGroup: 'accountId',
  ProductReportGroupItem: 'accountId',
  BreakEntitlementRule: 'accountId',
  Department: 'accountId',
  Station: 'accountId',
  QuickShift: 'accountId',
  StaffingRule: 'accountId',
  PlanningRule: 'accountId',
  BreakAllowance: 'accountId',
  AttendancePolicy: 'accountId',
  OvertimeRecord: 'accountId',
  AttendanceCorrection: 'accountId',
  OperationalRequest: 'accountId',
  AttendanceCodeLock: 'accountId',
  AckDocumentType: 'accountId',
  AckDocument: 'accountId',
  AckDocumentAudience: 'accountId',
  AckDocumentVersion: 'accountId',
  AckDocumentConfirmation: 'accountId',
  AckDocumentResponse: 'accountId',
  AckDocumentMark: 'accountId',
  ReminderPolicy: 'accountId',
  ScheduledNoticeLog: 'accountId',
  Announcement: 'accountId',
  AnnouncementRecipient: 'accountId',
  AnnouncementTemplate: 'accountId',
  MemberProfile: 'accountId',
  MemberRecord: 'accountId',
  PersonnelDocumentType: 'accountId',
  MemberDocument: 'accountId',
  MemberProfileChange: 'accountId',
  ExpenseCategory: 'accountId',
  Expense: 'accountId',
  RecurringCost: 'accountId',
  RecurringCostOccurrence: 'accountId',
  OtherPayment: 'accountId',
  ClosingPaymentLine: 'accountId',
  CashClosing: 'accountId',
  CashClosingLine: 'accountId',
  ManualRevenue: 'accountId',
  FinanceBranchSettings: 'accountId',
  CashClosingReminder: 'accountId',
  FinanceDocument: 'accountId',
  LedgerParty: 'accountId',
  LedgerTag: 'accountId',
  LedgerTagLink: 'accountId',
  VatGroup: 'accountId',
  LedgerInvoice: 'accountId',
  LedgerInvoiceLine: 'accountId',
  LedgerInvoiceExport: 'accountId',
  LedgerAllocation: 'accountId',
  // cari2 (B): cari ilişkileri.
  LedgerPaymentPlan: 'accountId',
  LedgerPaymentPlanInstallment: 'accountId',
  LedgerPaymentPromise: 'accountId',
  LedgerStatementRound: 'accountId',
  LedgerStatementLetter: 'accountId',
  LedgerInvoiceDispute: 'accountId',
  LedgerDisputeMessage: 'accountId',
  FinanceCaseFile: 'accountId',
  StockUnit: 'accountId',
  StockWarehouse: 'accountId',
  StockCategory: 'accountId',
  StockProduct: 'accountId',
  StockProductBarcode: 'accountId',
  StockLevel: 'accountId',
  StockMovement: 'accountId',
  StockDailyTotal: 'accountId',
  StockEntry: 'accountId',
  StockEntryLine: 'accountId',
  StockWasteReason: 'accountId',
  StockWaste: 'accountId',
  StockSettings: 'accountId',
  StockRecipe: 'accountId',
  StockRecipeGroup: 'accountId',
  StockRecipeOption: 'accountId',
  StockRecipeLine: 'accountId',
  StockRecipeCost: 'accountId',
  StockCostRecord: 'accountId',
  StockSaleSync: 'accountId',
  StockCount: 'accountId',
  StockCountLine: 'accountId',
  StockTransfer: 'accountId',
  StockTransferLine: 'accountId',
  StockRequestKey: 'accountId',
  StockLot: 'accountId',
  StockLotAllocation: 'accountId',
  StockRecall: 'accountId',
  // Kardo üstünlük turu: fiyat versiyonları, kendi yapay zekâ anahtarı, vardiya taslağı.
  PosPriceVersion: 'accountId',
  PosPriceVersionItem: 'accountId',
  PosMenuChange: 'accountId',
  PosItemProposal: 'accountId',
  AiOwnKey: 'accountId',
  ShiftDraft: 'accountId',
  AccountingPeriod: 'accountId',
  AccountingAccountMap: 'accountId',
  FixedAsset: 'accountId',
  FixedAssetAssignment: 'accountId',
  // Üretim (ikinci tur).
  StockRecipeCategory: 'accountId',
  StockRecipeVersion: 'accountId',
  ProductionLine: 'accountId',
  ProductionPlan: 'accountId',
  ProductionPlanItem: 'accountId',
  ProductionWorkOrder: 'accountId',
  StockCutting: 'accountId',
  StockCuttingLine: 'accountId',
  ProductionWorkOrderEvent: 'accountId',
  StockRecipeStep: 'accountId',
  ProductionWorkOrderStep: 'accountId',
  // Kardo üstünlük turu (sevkiyat): teslim farkı fotoğrafı ve ürün talepleri.
  StockTransferPhoto: 'accountId',
  StockProductRequest: 'accountId',
  StockProductRequestLine: 'accountId',
  StockProductRequestShipment: 'accountId',
  StockProductRequestRule: 'accountId',
  StockTransferPriceRule: 'accountId',
  StockProductList: 'accountId',
  StockProductListLine: 'accountId',
  // İkinci tur (stok2)
  StockRecallDocument: 'accountId',
  StockRecallCount: 'accountId',
  StockRecallLot: 'accountId',
  StockRecallTask: 'accountId',
  StockBranchLevel: 'accountId',
  // Satın alma (ikinci tur)
  PurchaseSettings: 'accountId',
  SupplierDeliverySchedule: 'accountId',
  PurchaseRequest: 'accountId',
  PurchaseRequestLine: 'accountId',
  PurchaseOrder: 'accountId',
  PurchaseOrderLine: 'accountId',
  PurchaseReceipt: 'accountId',
  PurchaseReceiptLine: 'accountId',
  PurchaseInvoiceMatch: 'accountId',
  PurchaseInvoiceStockGuard: 'accountId',
  PurchaseInvoiceLineLink: 'accountId',
  SupplierPrice: 'accountId',
  PurchaseOrderMail: 'accountId',
  // 53. aşama
  WeeklySummarySend: 'accountId',
  // 54. aşama: kişiye özel izin istisnası, destek talepleri, çalışma saatleri, İK karnesi ayarı.
  MemberPermissionOverride: 'accountId',
  SupportTicket: 'accountId',
  SupportMessage: 'accountId',
  SupportAttachment: 'accountId',
  HqConversation: 'accountId',
  HqMessage: 'accountId',
  HqMessageFile: 'accountId',
  ProductFeedback: 'accountId',
  BranchWorkingHours: 'accountId',
  HrScoreSettings: 'accountId',
  EInvoiceSettings: 'accountId',
  IncomingEInvoice: 'accountId',
  IncomingEInvoiceLine: 'accountId',
  InvoiceLineMatch: 'accountId',
  LoyaltyProgram: 'accountId',
  LoyaltyScope: 'accountId',
  LoyaltyTierSet: 'accountId',
  LoyaltyBranchProgram: 'accountId',
  LoyaltyBranchWallet: 'accountId',
  LoyaltyMember: 'accountId',
  LoyaltyTransaction: 'accountId',
  LoyaltyMemberPhone: 'accountId',
  LoyaltyRedeemCode: 'accountId',
  PosLoyaltyEmailConsent: 'accountId',
  LoyaltyAdjustRequest: 'accountId',
  LoyaltyFraudReview: 'accountId',
  // 51. aşama: rehber ilerlemesi ve sürüm notu okundu işareti (sürüm notunun kendisi platformundur).
  GuideProgress: 'accountId',
  ReleaseNoteRead: 'accountId',
  // 56. aşama: yapay zekâ asistanı, dış asistan bağlantısı, planlama sınırı, vardiya önerisi.
  AiSettings: 'accountId',
  AiCreditEntry: 'accountId',
  AiConversation: 'accountId',
  AiMessage: 'accountId',
  AiRun: 'accountId',
  AiConnection: 'accountId',
  AiConnectionCall: 'accountId',
  AiWriteAction: 'accountId',
  PlanningLimit: 'accountId',
  ShiftSuggestionRun: 'accountId',
  // POS-1: satış ekranı (docs/pos-1.md).
  PosTerminal: 'accountId',
  PosStaffPin: 'accountId',
  PosMenuCategory: 'accountId',
  PosMenuItem: 'accountId',
  PosMenuItemPrice: 'accountId',
  // POS-1b: ek barkod, ileri tarihli fiyat (docs/pos-1b.md).
  PosMenuItemBarcode: 'accountId',
  PosItemSuggestion: 'accountId',
  PosItemTag: 'accountId',
  PosMenuItemTag: 'accountId',
  PosItemField: 'accountId',
  PosMenuItemFieldValue: 'accountId',
  PosOptionPrice: 'accountId',
  PosMenuPriceSchedule: 'accountId',
  PosPriceBatch: 'accountId',
  PosPaymentMethod: 'accountId',
  PosTicket: 'accountId',
  PosTicketLine: 'accountId',
  PosTicketPayment: 'accountId',
  PosTicketEvent: 'accountId',
  PosTicketReview: 'accountId',
  // POS-2: seçenek, porsiyon, set menü, hazır not (docs/pos-2.md).
  PosOptionGroup: 'accountId',
  PosOption: 'accountId',
  PosMenuItemOptionGroup: 'accountId',
  PosSetMenuSlot: 'accountId',
  PosSetMenuSlotItem: 'accountId',
  PosSetMenuItemSlot: 'accountId',
  PosNotePreset: 'accountId',
  // POS-3: salon, masa, terminal profili, tükendi (docs/pos-3.md).
  PosArea: 'accountId',
  PosTable: 'accountId',
  PosSettings: 'accountId',
  PosTerminalProfile: 'accountId',
  PosStockOut: 'accountId',
  PosDailyLimit: 'accountId',
  // POS-4: adisyon işlemleri ve yerinde onay (docs/pos-4.md).
  PosReason: 'accountId',
  PosDiscount: 'accountId',
  PosOpsPolicy: 'accountId',
  PosRoleLimit: 'accountId',
  PosMemberLimit: 'accountId',
  PosApprovalRule: 'accountId',
  PosApproval: 'accountId',
  PosApprovalRequest: 'accountId',
  PosRemotePolicy: 'accountId',
  PosAccessGrant: 'accountId',
  PosPromotion: 'accountId',
  PosCouponBatch: 'accountId',
  PosCouponCode: 'accountId',
  PosCouponMiss: 'accountId',
  // POS-5
  PosRefund: 'accountId',
  PosAccountEntry: 'accountId',
  PosStaffPoints: 'accountId',
  PosStaffPointTx: 'accountId',
  PosStaffPointLog: 'accountId',
  PosStaffPurchase: 'accountId',
  PosBalanceRequest: 'accountId',
  PosMemberWallet: 'accountId',
  PosLoyaltyRejection: 'accountId',
  // POS-6: mutfak, istasyon, KDS, yazıcı, yazdırma kuyruğu, köprü, fiş şablonu (docs/pos-6.md).
  PosStation: 'accountId',
  PosPrinter: 'accountId',
  PosStationRoute: 'accountId',
  PosTicketCourse: 'accountId',
  PosKitchenOrder: 'accountId',
  PosKitchenItem: 'accountId',
  PosPrintJob: 'accountId',
  PosBridge: 'accountId',
  PosBranchHub: 'accountId',
  PosRelayedOp: 'accountId',
  PosStaffLogin: 'accountId',
  PosDeviceCommand: 'accountId',
  PosFiscalDevice: 'accountId',
  PosFiscalConfig: 'accountId',
  PosFiscalTicket: 'accountId',
  PosFiscalDocument: 'accountId',
  PosFiscalCloudKey: 'accountId',
  PosFiscalOrder: 'accountId',
  PosTaxGroup: 'accountId',
  PosTaxOffice: 'accountId',
  PosFiscalBuyer: 'accountId',
  PosReceiptTemplate: 'accountId',
  PosReceiptTemplateVersion: 'accountId',
  PosPrintSettings: 'accountId',
  PosBranchInfo: 'accountId',
  PosOrderBoard: 'accountId',
  PosSlide: 'accountId',
  PosCustomerDisplay: 'accountId',
  PosWaiterCall: 'accountId',
  PosCallButton: 'accountId',
  PosLabelPrint: 'accountId',
  // POS-7: paket, platform, kurye ve masa istekleri.
  PosDeliverySettings: 'accountId',
  PosChannelPrice: 'accountId',
  PosChannelCommission: 'accountId',
  PosChannelRequest: 'accountId',
  PosCustomer: 'accountId',
  PosReservation: 'accountId',
  PosReservationPage: 'accountId',
  PosReservationTable: 'accountId',
  PosReservationMail: 'accountId',
  PosReservationTicket: 'accountId',
  PosCustomerType: 'accountId',
  PosAddress: 'accountId',
  PosDeliveryZone: 'accountId',
  PosCourierShift: 'accountId',
  PosDelivery: 'accountId',
  PosExternalOrder: 'accountId',
  PosQrRequest: 'accountId',
  PosKioskMember: 'accountId',
  PosQrVisit: 'accountId',
  PosQrFeedback: 'accountId',
  // qr2: özel geri bildirim formları.
  PosQrFeedbackForm: 'accountId',
  PosQrFeedbackQuestion: 'accountId',
  PosQrFeedbackAnswer: 'accountId',
  PosComplaint: 'accountId',
  PosComplaintEvent: 'accountId',
  // qr2: şikâyet ayarları, şablonlar, ekler
  PosComplaintSettings: 'accountId',
  PosComplaintTemplate: 'accountId',
  PosComplaintAttachment: 'accountId',
  // qr2: QR menü görünümleri ve özel menü adresi
  PosQrMenuView: 'accountId',
  PosQrMenuVersion: 'accountId',
  PosSetup: 'accountId',
  PosSetupBatch: 'accountId',
  PosQrMenuSlug: 'accountId',
  PosPhoneAttempt: 'accountId',
  PosUnknownBarcode: 'accountId',
  PosServiceCall: 'accountId',
  PosCallerDevice: 'accountId',
  // POS-10a: çevrimdışı kuyruğun eşitleme raporları (docs/pos-cevrimdisi.md).
  PosSyncReport: 'accountId',
  PosCashDiff: 'accountId',
  // rapor3: kişinin rapor kısayolları ve şube royalty oranları.
  ReportShortcut: 'accountId',
  BranchRoyaltyRate: 'accountId',
  // Kapanış turu (k-ag): genel merkez ağ yönetimi.
  NetworkRegion: 'accountId',
  BranchFormat: 'accountId',
  BranchProfile: 'accountId',
  BranchStatusChange: 'accountId',
  StoreOpeningProject: 'accountId',
  StoreOpeningStep: 'accountId',
  BranchDocument: 'accountId',
  ProductLaunch: 'accountId',
  ProductLaunchBranch: 'accountId',
  NetworkTaskDispatch: 'accountId',
  // s-rapor: paket platformu hakedişleri (elle girilir).
  ChannelSettlement: 'accountId',
  // u-rapor-satis: satış raporu eşikleri ve ödeme kesinti oranları.
  SalesReportSettings: 'accountId',
  // rapor3: arka plan rapor dosyaları ve e-postayla rapor aboneliği.
  ReportFile: 'accountId',
  ReportSubscription: 'accountId',
  ReportDelivery: 'accountId',
  ReportDeliveryClaim: 'accountId',
  ReportDeliveryFile: 'accountId',
  // Kardo üstünlük turu 2 (banka): banka, çek/senet, vergi takvimi.
  BankAccount: 'accountId',
  BankStatementImport: 'accountId',
  BankStatementLine: 'accountId',
  KnownIban: 'accountId',
  Cheque: 'accountId',
  ChequeEvent: 'accountId',
  TaxCalendarEntry: 'accountId',
  // Anlaşmalı şirket / kurumsal yemek (cari hesap üstüne).
  CorporateCompany: 'accountId',
  CorporateEmployee: 'accountId',
  CorporateMealUsage: 'accountId',
  PosGiftCardGroup: 'accountId',
  PosItemPackage: 'accountId',
  PosPackageGrant: 'accountId',
  PosGiftCardBatch: 'accountId',
  PosGiftCard: 'accountId',
  PosGiftCardEntry: 'accountId',
  PosGiftCardCode: 'accountId',
  // Muhasebe programına aktarım (ayar, eşleme, günlük, adisyon başına kayıt).
  PosAccountingSettings: 'accountId',
  PosAccountingMapping: 'accountId',
  PosAccountingRun: 'accountId',
  PosAccountingTransfer: 'accountId',
  // Kapanış turu (k-fatura): toplu fatura okuma.
  InvoiceReadBatch: 'accountId',
  InvoiceReadItem: 'accountId',
  // Müşteri uygulaması (k-mobil).
  MobileContent: 'accountId',
  MobileMemberSession: 'accountId',
  MobileLoginCode: 'accountId',
  MobilePushKey: 'accountId',
  MobilePushSubscription: 'accountId',
  MobilePushCampaign: 'accountId',
  MobilePushDelivery: 'accountId',
  MobilePointGift: 'accountId',
  MobilePayment: 'accountId',
  MobileGiftProduct: 'accountId',
  MobileGiftRedemption: 'accountId',
  MobileRating: 'accountId',
  MobileMemberProfile: 'accountId',
  MobileAutoRule: 'accountId',
  MobileAutoSend: 'accountId',
  MobileOrder: 'accountId',
  MobileBranchInfo: 'accountId',
  MobileActivityDay: 'accountId',
  MobileContentViewDay: 'accountId',
  // Kapanış turu (k-egitim): eğitim modülü ve prim paylaşımı.
  TrainingCourse: 'accountId',
  TrainingLesson: 'accountId',
  TrainingAudience: 'accountId',
  TrainingQuestion: 'accountId',
  TrainingProgress: 'accountId',
  TrainingAttempt: 'accountId',
  TrainingCertificate: 'accountId',
  BonusShare: 'accountId',
  BonusShareLine: 'accountId',
  BonusShareTipDay: 'accountId',
  // k-merkez: merkez ofis carisi, ekstre onayı, ücret çizelgesi ve dönem faturası.
  FranchiseLedgerEntry: 'accountId',
  FranchiseStatementAck: 'accountId',
  FranchiseFeeItem: 'accountId',
  FranchiseFeeBill: 'accountId',
  FranchiseOfficeSettings: 'accountId',
  // Kapanış turu (k-egitim): yüz yüze oturum ve eğitim ihtiyacı.
  TrainingSession: 'accountId',
  TrainingSessionAttendee: 'accountId',
  TrainingNeed: 'accountId',
  // u-muhasebe: denetim eşikleri, KDV beyanname kilidi, vade hatırlatması.
  FinanceControlSettings: 'accountId',
  VatDeclarationLock: 'accountId',
  LedgerDueReminder: 'accountId',
  LedgerDueReminderSend: 'accountId',
  // Üstünlük turu (u-rapor-isletme): aylık ciro bütçesi.
  BranchRevenueBudget: 'accountId',
  // Üstünlük turu (u-personel): günlük anket yanıtı.
  InspectionSurveyResponse: 'accountId',
  InspectionSurveyTask: 'accountId',
  LedgerExpectedInvoice: 'accountId',
  ExpenseBudget: 'accountId',
  BranchLaborTarget: 'accountId',
  BranchWasteLimit: 'accountId',
  // Üstünlük turu (stok)
  SupplierScoreAlert: 'accountId',
  // u-merkez
  BranchHolidayPolicy: 'accountId',
  BranchSpecialDay: 'accountId',
  PosAgentFault: 'accountId',
  // k4-sadakat: üyeye doğum günü kutlaması kaydı.
  LoyaltyBirthdaySend: 'accountId',
  // k4-sadakat 6: mobil ödemede kısmi iade.
  MobilePaymentRefund: 'accountId',
  MobileFile: 'accountId',
};

/** Hesap seçilmeden, yalnızca kişinin kendisi için okunabilen modeller. */
const USER_SCOPED_READ_MODELS = new Set(['Account', 'Membership']);

const READ_OPS = new Set([
  'findUnique',
  'findUniqueOrThrow',
  'findFirst',
  'findFirstOrThrow',
  'findMany',
  'count',
  'aggregate',
  'groupBy',
]);

const WHERE_OPS = new Set([
  ...READ_OPS,
  'update',
  'updateMany',
  'updateManyAndReturn',
  'delete',
  'deleteMany',
]);

export class TenantContextError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TenantContextError';
  }
}

type Args = Record<string, any> | undefined;

function scopedWhere(where: Args, field: string, accountId: string, model: string) {
  const w = { ...(where ?? {}) };
  if (w[field] !== undefined && w[field] !== accountId) {
    throw new TenantContextError(
      `${model}: sorgu başka bir hesabı hedefliyor (${field}).`,
    );
  }
  w[field] = accountId;
  return w;
}

function scopedData(data: Args, field: string, accountId: string, model: string) {
  const d = { ...(data ?? {}) };
  if (d[field] !== undefined && d[field] !== accountId) {
    throw new TenantContextError(
      `${model}: kayıt başka bir hesaba yazılmak isteniyor (${field}).`,
    );
  }
  d[field] = accountId;
  return d;
}

/**
 * Verilen sorgu argümanlarını hesaba göre daraltır. Hesaba ait olmayan
 * modelleri olduğu gibi bırakır.
 */
export function applyTenantFilter(
  model: string | undefined,
  operation: string,
  args: Args,
  ctx: DbContext | undefined,
): Args {
  if (!model) return args;
  const field = TENANT_MODELS[model];
  if (!field) return args;

  const accountId = ctx?.accountId;
  if (!accountId) {
    if (READ_OPS.has(operation) && USER_SCOPED_READ_MODELS.has(model) && ctx?.userId) {
      // Satır düzeyi güvenlik burada yalnızca kişinin kendi üyeliklerini
      // ve üyesi olduğu hesapları döndürür.
      return args;
    }
    throw new TenantContextError(
      `${model}.${operation}: hesap seçilmeden çalıştırılamaz.`,
    );
  }

  const next: Record<string, any> = { ...(args ?? {}) };

  if (WHERE_OPS.has(operation)) {
    next.where = scopedWhere(next.where, field, accountId, model);
    return next;
  }

  switch (operation) {
    case 'create':
      next.data = scopedData(next.data, field, accountId, model);
      return next;
    case 'createMany':
    case 'createManyAndReturn': {
      const rows = Array.isArray(next.data) ? next.data : [next.data];
      next.data = rows.map((r: Args) => scopedData(r, field, accountId, model));
      return next;
    }
    case 'upsert':
      next.where = scopedWhere(next.where, field, accountId, model);
      next.create = scopedData(next.create, field, accountId, model);
      return next;
    default:
      throw new TenantContextError(`${model}.${operation}: desteklenmeyen işlem.`);
  }
}
