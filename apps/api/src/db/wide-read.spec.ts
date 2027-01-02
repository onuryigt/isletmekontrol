import { Prisma } from '@prisma/client';

import { CHUNK, GROWING, isWide, wideRead } from './wide-read';

/** Binlerce kayda çıkması beklenmeyen, hesap ve kimlik çiftiyle ilişkisi olan tablolar. */
const SMALL = `
  Branch RolePermission Membership MemberExternalCode MembershipUnit Invitation ShiftHandoverReceipt ShiftChangeRequest AvailabilitySlot OpenShift OpenShiftApplication
  ShiftTemplate ShiftTemplateSlot KioskDevice Department BreakType TaskRecurrence PushDevice SalesSource SalesApiKey SalesImport ProductReportGroupItem BranchSalesTarget
  BranchSalesTargetResult BranchRevenueBudget BranchSalesAlert NotificationPreference BranchQuietHours NotificationOutbox AccountFreeGrant TimesheetSettings
  BusinessHoliday MemberRestDay CountTemplate CountTemplateItem BonusPlan BonusPointAdjustment ProductCategory PosMapping SaleAlertSettings AckDocument
  AckDocumentAudience AckDocumentVersion AckDocumentMark MemberProfile MemberProfileChange ExpenseCategory ExpenseBudget RecurringCost FinanceBranchSettings
  CashClosingReminder LedgerTag LedgerTagLink VatGroup StockWarehouse StockCategory StockWasteReason ReminderPolicy InspectionQuestion InspectionSchedule InspectionAppeal
  InspectionResponse InspectionSignature StaffLedgerDocument WorkCondition LeaveBalanceAdjustment WeeklyOffDay StockRecipeGroup StockProductList StockProductListLine
  StockRequestKey SalesSourceEvent PosAgent WebhookDelivery ApiUsageDaily ApiRequestLog LoyaltyRedeemCode MemberSession MemberPhoneLink MemberViewSession PosTerminal
  PosMenuCategory PosItemField PosItemTag PosMenuPriceSchedule PosPaymentMethod PosSyncReport PosOptionGroup PosSetMenuSlot PosSetMenuSlotItem PosSetMenuItemSlot
  PosNotePreset PosArea PosTable PosSettings PosTerminalProfile PosStockOut PosReason PosDiscount PosOpsPolicy PosRoleLimit PosMemberLimit PosApprovalRule PosPromotion PosCouponBatch
  PosStation PosPrinter PosReceiptTemplate PosPrintSettings PosBranchInfo PosOrderBoard PosSlide PosDeliverySettings PosChannelCommission PosChannelRequest
  PosDeliveryZone PosKioskMember PosCallerDevice PosPhoneAttempt PosUnknownBarcode PosPriceListLink StockRecall LoyaltyFraudReview FixedAssetAssignment StockRecallDocument StockRecallCount
  StockRecallLot StockRecallTask PurchaseOrderMail ReportDeliveryClaim BankStatementImport LedgerPaymentPlanInstallment LedgerExpectedInvoice LedgerStatementLetter
  InspectionSurveyTask FixedShift FixedShiftWeek PosGiftCardGroup PosGiftCardBatch PosItemPackage
`.trim().split(/\s+/);

describe('isWide', () => {
  const include = { ticket: true };
  it('büyüyen tabloda ilişki isteyen sınırsız okuma bölünür', () => {
    expect(isWide('PosDelivery', { where: { branchId: 'b' }, include })).toBe(true);
    expect(isWide('PosDelivery', { select: { status: true, ticket: { select: { total: true } } } })).toBe(true);
    expect(isWide('PosDelivery', { include, take: CHUNK + 1 })).toBe(true);
    expect(isWide('PosDelivery', { include, where: { id: { in: Array(CHUNK + 1).fill('x') } } })).toBe(true);
  });
  it('ilişki istemeyen, sınırı belli ya da küçük tablodan okuma bölünmez', () => {
    expect(isWide('PosDelivery', { where: {} })).toBe(false);
    expect(isWide('PosDelivery', undefined)).toBe(false);
    expect(isWide('PosDelivery', { select: { status: true, ticket: false } })).toBe(false);
    expect(isWide('PosTicket', { include: { _count: true } })).toBe(false);
    expect(isWide('PosDelivery', { include, take: -50 })).toBe(false);
    expect(isWide('PosDelivery', { include, where: { id: 'x' } })).toBe(false);
    expect(isWide('PosDelivery', { include, where: { id: { in: ['x'] } } })).toBe(false);
    expect(isWide('Branch', { include: { business: true } })).toBe(false);
  });
});

it('ilişkili her tablo ya büyüyenler arasındadır ya da küçük diye yazılmıştır', () => {
  const related = Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'id' && f.isId) && m.fields.some((f) => f.kind === 'object' && (f.relationFromFields?.length ?? 0) > 1)).map((m) => m.name);
  // Yeni tablo: zamanla büyüyorsa `GROWING`'e, yoksa `SMALL`'a yazın. Yazılmayan büyük tablonun raporu 7 bin kayıtta açılmaz.
  expect(related.filter((m) => !GROWING.has(m) && !SMALL.includes(m))).toEqual([]);
  expect(SMALL.filter((m) => GROWING.has(m) || !related.includes(m))).toEqual([]);
  const models = new Set(Prisma.dmmf.datamodel.models.map((m) => m.name));
  expect([...GROWING].filter((m) => !models.has(m))).toEqual([]);
});

describe('wideRead', () => {
  const all = Array.from({ length: CHUNK * 2 + 5 }, (_, i) => ({ id: `k${i}`, n: i }));
  const read = jest.fn(async (args: any) => (args.where.id?.in ? all.filter((r) => args.where.id.in.includes(r.id)).reverse() : all).map((r) => ({ ...r })));
  beforeEach(() => read.mockClear());

  it('önce aynı süzgeç ve sırayla kimlikler, sonra parça parça kayıtlar; sıra korunur', async () => {
    const rows = await wideRead({ where: { a: 1 }, orderBy: { n: 'asc' }, take: 9_000, include: { ticket: true } }, read, (x) => ({ ...x, scoped: true }));
    expect(rows.map((r) => r.n)).toEqual(all.map((r) => r.n));
    expect(read.mock.calls[0][0]).toEqual({ where: { a: 1 }, orderBy: { n: 'asc' }, take: 9_000, select: { id: true } });
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[3][0]).toEqual({ where: { id: { in: all.slice(CHUNK * 2).map((r) => r.id) } }, include: { ticket: true }, scoped: true });
  });

  it('istenmeyen kimlik sonuca yazılmaz; arada silinen kayıt atlanır', async () => {
    read.mockImplementationOnce(async () => [{ id: 'k1', n: 0 }, { id: 'yok', n: 0 }]);
    expect(await wideRead({ where: {}, select: { n: true, ticket: true } }, read, (x) => x)).toEqual([{ n: 1 }]);
  });
});
