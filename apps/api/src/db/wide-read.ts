import { Prisma } from '@prisma/client';

/**
 * Kalabalık okumanın ilişkilerini parça parça yükler.
 *
 * İlişkiler (hesap, kimlik) çiftiyle bağlıdır. Prisma ilişkiyi okurken her kayıt için
 * `(account_id = … AND id = …)` yazıp hepsini OR ile birleştirir; PostgreSQL 7 bin dolayında
 * çiftten sonra sorguyu "stack depth limit exceeded" diye reddeder. Yani 7 binden çok
 * adisyonu olan işletmede `include: { ticket }` isteyen rapor hiç açılmazdı.
 *
 * Zamanla büyüyen tablolarda önce aynı süzgeç ve sırayla yalnız kimlikler okunur, sonra
 * kayıtlar ve ilişkileri bu kimliklerle `CHUNK`'lık parçalarda. Sonuç ve sıra aynıdır.
 *
 * Prisma'nın `QUERY_BATCH_SIZE` ayarı kullanılmaz: aynı sınırı `id: { in: […] }` süzgecine de
 * uygular, `take` ve `findFirst` o zaman sessizce yanlış kayıt döndürür.
 */
export const CHUNK = 2_000;

/** Kayıt sayısı zamanla ya da katalogla büyüyen tablolar. Ötekilerde tek sorgu yeter; onlar testte sayılır (`wide-read.spec.ts`). */
export const GROWING = new Set([
  'PosTicket', 'PosTicketLine', 'PosTicketEvent', 'PosTicketPayment', 'PosDelivery', 'PosQrRequest', 'PosReservation', 'PosGiftCard',
  'PosMenuItem', 'PosOption', 'PosMenuItemOptionGroup', 'PosItemSuggestion',
  'Sale', 'SaleItem', 'SalePayment', 'LoyaltyMember', 'LoyaltyTransaction', 'LoyaltyBranchWallet',
  'LedgerInvoice', 'LedgerInvoiceLine', 'LedgerAllocation', 'LedgerParty', 'IncomingEInvoice', 'Expense', 'OtherPayment',
  'StockProduct', 'StockLevel', 'StockLot', 'StockMovement', 'StockEntry', 'StockEntryLine', 'StockWaste', 'StockCountLine',
  'StockRecipe', 'StockRecipeLine', 'StockTransfer', 'StockTransferLine', 'PurchaseOrder', 'PurchaseOrderLine', 'PurchaseReceipt', 'PurchaseReceiptLine',
  'Shift', 'AttendanceRecord', 'AttendanceBreak', 'Task', 'AnnouncementRecipient',
  'CashClosing', 'CashClosingLine', 'ClosingPaymentLine', 'ManualRevenue', 'PosDayClose', 'PosCashDiff', 'RecurringCostOccurrence', 'LedgerInvoiceExport', 'IncomingEInvoiceLine', 'InvoiceLineMatch', 'InvoiceReadItem', 'BankStatementLine', 'ChequeEvent', 'StaffLedgerEntry',
  'SaleRemovedItem', 'SaleVoidPayment', 'SalePriceChange', 'SaleReview', 'PosTicketReview', 'PosRefund', 'PosAccountEntry', 'PosServiceCall', 'PosExternalOrder', 'PosQrFeedback', 'PosQrVisit', 'PosCourierShift', 'PosCustomer', 'PosAddress', 'PosCouponCode', 'PosGiftCardEntry', 'PosGiftCardCode', 'PosPackageGrant', 'LoyaltyMemberPhone', 'LoyaltyAdjustRequest',
  'PosMenuItemPrice', 'PosMenuItemBarcode', 'PosMenuItemTag', 'PosMenuItemFieldValue', 'PosOptionPrice', 'PosPriceListPrice', 'PosChannelPrice',
  'StockLotAllocation', 'StockCostRecord', 'StockCount', 'CountSession', 'CountEntry', 'StockProductBarcode', 'StockRecipeOption', 'StockRecipeCost', 'StockBranchLevel', 'StockCutting', 'StockCuttingLine', 'ProductionPlanItem', 'ProductionWorkOrderEvent', 'PurchaseRequestLine', 'PurchaseInvoiceMatch', 'PurchaseInvoiceLineLink',
  'LeaveRequest', 'MemberDocument', 'MemberRecord', 'MemberPayRate', 'BonusPayout', 'ShiftHandover', 'ShiftHandoverItem', 'TaskPhoto', 'TaskFile', 'Inspection', 'InspectionAnswer', 'InspectionPhoto', 'AckDocumentConfirmation', 'AckDocumentResponse', 'Notification', 'ReportDelivery',
]);

type Args = Record<string, any>;

const relations = new Map<string, Set<string>>();
for (const m of Prisma.dmmf.datamodel.models) {
  if (GROWING.has(m.name) && m.fields.some((f) => f.name === 'id' && f.isId)) relations.set(m.name, new Set(m.fields.filter((f) => f.kind === 'object').map((f) => f.name)));
}

/** Bu okuma parçalara bölünmeli mi: ilişki istiyor ve kaç kayıt döneceği belli değil. */
export function isWide(model: string, args: Args | undefined): boolean {
  const own = relations.get(model), picked = args?.include ?? args?.select;
  if (!own || !picked || !Object.entries(picked).some(([k, v]) => v && own.has(k))) return false;
  if (typeof args!.take === 'number' && Math.abs(args!.take) <= CHUNK) return false;
  const id = args!.where?.id;
  return !(typeof id === 'string' || typeof id?.equals === 'string' || (Array.isArray(id?.in) && id.in.length <= CHUNK));
}

/** `read` verilen seçeneklerle okur; `scope` kimlik süzgecine hesabı ekler. */
export async function wideRead(args: Args, read: (args: Args) => Promise<any>, scope: (args: Args) => Args): Promise<any[]> {
  const { include, select, omit, ...rest } = args;
  const ids = ((await read({ ...rest, select: { id: true } })) as { id: string }[]).map((r) => r.id);
  const hideId = !!select && !select.id;
  const shape = select ? { select: { ...select, id: true } } : { include, ...(omit ? { omit } : {}) };
  const found = new Map<string, any>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    for (const row of await read(scope({ where: { id: { in: ids.slice(i, i + CHUNK) } }, ...shape }))) found.set(row.id, row);
  }
  return ids.flatMap((id) => {
    const row = found.get(id);
    if (!row) return [];
    if (hideId) delete row.id;
    return [row];
  });
}
