/**
 * Satış terminalinin API istemcisi. Kişi oturumu ve hesap başlığı yoktur:
 * cihaz anahtarı `Authorization: Bearer ipt_...`, personel oturumu
 * `X-Pos-Session` başlığıyla gider.
 */
import type { CorporateLookup } from './payment/CorporateCode';
import type { StockOutReason } from '../../lib/stockOutReasons';
import type { PrintKit } from './offline/localPrint';
import { APP_HEADERS, API_BASE } from '../../config';
import type { RequestList } from './approvals';
import { ApiError, createApi } from '../../api/client';
import type { ManualPromotion, SalePackage, StaffSession, TerminalHome, Ticket, TicketCommand, TicketResult } from '../../lib/pos';
import type { FloorView, TerminalSettings } from '../../lib/posFloor';
import type { ReceiptDetail, ReceiptPage } from '../../lib/posD1a';
import type { ApprovalAction, Approver, TerminalOps } from '../../lib/posTicketOps';
import type { CashDiffBody, OpenBody, OpStatus, ReplayOp, ReplayResult } from './offline/sync';
import type { HubAssignment } from './offline/hub/link';
import type { SyncReport } from './offline/syncLog';

export const POS_VERSION = 2;
export function validPrintRevision(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 150 && value.trim() === value;
}

export interface AttendanceQr { shift: string; pause: string | null; refreshMs: number }
export interface TerminalWork {
  timezone?: string;
  completed?: { id: string; title: string; dueAt: string | null; by: string | null; at: string }[];
  attendance?: { name: string; start: string; end: string | null; minutes: number; pause: number; resting: boolean }[];
  tasks: { id: string; title: string; dueAt?: string | null; photoRequired: boolean; noteRequired: boolean; checklist: unknown[] }[];
  present: number; onBreak: number; start: boolean;
}
export interface LoginQr { token: string; svg: string; expiresAt: string }

// İki menü de aynı terminalin fiyat desteğini günceller.
const TERMINAL_MENU = '/pos/menu/terminal?areaPrices=1&typePrices=1';

const NO_ACCOUNT = { account: false } as const;

export interface GiftEntry {
  id: string; kind: string; kindLabel: string; amount: number; balanceAfter: number;
  method: string | null; methodLabel: string | null; createdAt: string; reversed?: boolean;
}
export interface GiftView {
  /** Bu yüklemenin doğurduğu, henüz kullanılmamış hediye. */
  gift?: { name: string; code: string; expiresAt: string } | null;
  cashLimit?: { mode: 'WARN' | 'BLOCK'; limit: number; cashTotal: number; over: number };
  card: {
    id: string; number: string; groupName: string; balance: number; state: string;
    usable: boolean; validHere: boolean; smsRequired: boolean; phoneEnd: string | null;
    canLoad: boolean; canReverse: boolean; dailyAmount: number | null;
  };
  entries: GiftEntry[];
  duplicate?: boolean;
  entryId?: string;
}
export type GiftLoadStatus = { recorded: false } | {
  recorded: true; cardId: string; amount: number; method: string; reversed: boolean; gift?: GiftView['gift'];
};
export interface GiftLoad {
  clientRequestId: string; sessionId: string; amount: number; method: 'CASH' | 'CARD';
}

export interface WasteBody {
  expectedCurrency?: string;
  clientOpId: string;
  items: (import('../../lib/pos').UnitSelection & { menuItemId: string; quantity: number; unitPrice?: number })[];
  reason?: string;
  reasonNote: string | null;
}
type MatchedTicket = { id: string; number: number; tableName: string | null; customerLabel: string | null; closedAt: string };
/** İade için aranan ürün. `picks`: seçilen seçenekler ve menü bileşenleri; `unitPrice`: elle yazılan fiyat. */
export interface RefundSearch { menuItemId: string; quantity: number; picks?: string[]; unitPrice?: number }
/** `amount`: `lines` iade edilirse dönecek tutar; hangi kalem olduğu belli değilse gelmez ve `lines` boştur. `blocked`: ürünün satıldığı ama iadesi yapılmış ya da süren adisyonlar. */
export interface ReceiptMatches {
  days: number;
  rows: (MatchedTicket & { total: number; amount?: number; paymentNames: string[]; currency?: string; lines: { lineId: string; quantity: number }[] })[];
  blocked: (MatchedTicket & { reason: 'REFUNDED' | 'PENDING'; at: string | null })[];
}
export interface LooseRefundBody extends WasteBody { methodId: string; amount: number; restock: boolean }
export interface LooseRefundReceipt { currency?: string | null; ticketId: string; number: number; refundId: string; amount: number; restock: boolean; duplicate: boolean; payments: { methodId: string; amount: number; status: string }[] }
type LooseStatus = OpStatus & { acceptsClose?: boolean; closed?: boolean; loose?: LooseRefundReceipt | WasteReceipt };
export interface WasteReceipt { currency?: string | null; ticketId: string; number: number; amount: number; count: number; undoUntil: string; duplicate: boolean }

export interface PosApiDeps {
  fetchImpl?: typeof fetch;
  getDeviceToken(): string | null;
  getSessionToken(): string | null;
}

export type CommandBody = TicketCommand & { clientOpId: string; version: number; offline?: true; clientAt?: string };

export function createPosApi(deps: PosApiDeps) {
  const api = createApi({
    getToken: deps.getDeviceToken, getAccountId: () => null,
    fetchImpl: async (input, init) => {
      const res = await (deps.fetchImpl ?? fetch)(input, init);
      if (res.status === 426) window.dispatchEvent(new Event('pos-update-required'));
      return res;
    },
  });
  const staff = () => {
    const s = deps.getSessionToken();
    const headers: Record<string, string> = s ? { 'X-Pos-Session': s } : {};
    headers['X-Pos-Version'] = String(POS_VERSION);
    return { ...NO_ACCOUNT, headers };
  };
  return {
    fiscal: {
      get: <T>(id: string) => api.get<T>('/pos/terminal/fiscal/' + id, staff()),
      post: <T>(path: string, body: unknown) => api.post<T>('/pos/terminal/fiscal/' + path, body, staff()),
    },
    reservationSeat: {
      read: (id: string) => api.get<import('./ReservationSeat').Booking>('/pos/terminal/reservations/' + encodeURIComponent(id), staff()),
      seat: (id: string, body: import('./ReservationSeat').SeatRequest) =>
        api.post<import('./ReservationSeat').Booking>('/pos/terminal/reservations/' + encodeURIComponent(id) + '/seat', body, staff()),
    },
    drawer: {
      get: <T>(path: string) => api.get<T>('/pos' + path, staff()),
      post: <T>(path: string, body: unknown) => api.post<T>('/pos' + path, body, staff()),
      async photo(id: string, file: File) {
        const form = new FormData();
        form.append('file', file);
        const res = await (deps.fetchImpl ?? fetch)(API_BASE + '/pos/drawer-expenses/' + id + '/photo', {
          method: 'POST', headers: { ...APP_HEADERS, ...staff().headers, Authorization: 'Bearer ' + deps.getDeviceToken() }, body: form,
        });
        if (!res.ok) throw new Error('Gider kaydedildi ancak fiş yüklenemedi. Düzenle ile yeniden deneyin.');
      },
    },
    kiosk: {
      // `lang`: misafirin kioskta seçtiği dil; sunucu iletisi cihazın değil onun dilinde döner.
      get: <T>(path: string, lang?: string) => api.get<T>('/pos/qr/kiosk' + path, lang ? { ...NO_ACCOUNT, headers: { 'Accept-Language': lang } } : NO_ACCOUNT),
      post: <T>(path: string, body: unknown, lang?: string) => api.post<T>('/pos/qr/kiosk' + path, body, lang ? { ...NO_ACCOUNT, headers: { 'Accept-Language': lang } } : NO_ACCOUNT),
    },
    delivery: {
      get: <T>(path: string) => api.get<T>('/pos/terminal/delivery' + path, staff()),
      post: <T>(path: string, body: unknown) => api.post<T>('/pos/terminal/delivery' + path, body, staff()),
      menu: (channel: string) => api.get<SalePackage>(TERMINAL_MENU + '&channel=' + encodeURIComponent(channel), staff()),
    },
    logout: () => api.post('/pos/terminal/logout', {}, staff()),
    qr: () => api.post<LoginQr>('/pos/terminal/qr', {}, NO_ACCOUNT),
    consume: (token: string) => api.post<StaffSession | { pending: true }>('/pos/terminal/qr/session', { token }, NO_ACCOUNT),
    attendanceQr: () => api.post<AttendanceQr>('/pos/terminal/attendance-qr', {}, NO_ACCOUNT),
    subscription: () => api.get<{ visible: boolean; missing?: boolean; due?: boolean; payment?: { totalKurus: number; currency: string; periodStart: string; periodEnd: string } | null }>('/pos/terminal/subscription', staff()),
    work: () => api.get<TerminalWork>('/pos/terminal/work', staff()),
    clockIn: () => api.post('/pos/terminal/clock-in', {}, staff()),
    complete: (id: string, note: string) => api.post('/pos/terminal/tasks/' + id + '/complete', { done: true, note }, staff()),
    photo: async (id: string, file: File) => {
      const form = new FormData();
      form.append('photo', file);
      const response = await (deps.fetchImpl ?? fetch)(API_BASE + '/pos/terminal/tasks/' + id + '/photos', {
        method: 'POST', headers: { ...APP_HEADERS, ...staff().headers, Authorization: 'Bearer ' + deps.getDeviceToken() }, body: form,
      });
      if (!response.ok) throw new Error('Fotoğraf yüklenemedi.');
    },
    discountStaff: async () => {
      const { staff: people } = await api.get<{ staff: { membershipId: string; name: string }[] }>('/pos/terminal/discount-staff', staff());
      return people.map(({ membershipId, name }) => ({ id: membershipId, name }));
    },
    approvals: () => api.get<RequestList>('/pos/terminal/approvals', staff()),
    requestApproval: (id: string, body: CommandBody) => api.post<{ id: string }>('/pos/terminal/approvals/ticket/' + id, body, staff()),
    withdraw: (id: string) => api.post('/pos/terminal/approvals/' + id + '/withdraw', {}, staff()),
    decide: (id: string, decision: string, note: string) => api.post('/pos/terminal/approvals/' + id + '/decision', { decision, note }, staff()),
    pinDecision: (id: string, approval: { membershipId: string; pin: string }) => api.post('/pos/terminal/approvals/' + id + '/pin', approval, staff()),
    deviceCode: () => api.post<{ code: string; proof: string; expiresAt: string }>('/pos/terminal/device-code', {}, NO_ACCOUNT),
    deviceTarget: (proof: string) => api.post<{ name: string; branchName: string; businessName: string }>('/pos/terminal/device-target', { proof }, NO_ACCOUNT),
    devicePair: (proof: string) => api.post<{ deviceToken: string }>('/pos/terminal/device-pair', { proof }, NO_ACCOUNT),
    startActivation: (code: string) => api.post<{ deviceToken: string; expiresAt: string }>('/pos/terminal/activation', { code }, NO_ACCOUNT),
    activationStatus: (deviceToken: string) => api.post<{ status: 'paired' | 'expired' | 'pending' }>('/pos/terminal/activation/status', { deviceToken }, NO_ACCOUNT),
    pair: (code: string) => api.post<{ deviceToken: string; terminal: { id: string; name: string; branchName: string; businessName: string } }>('/pos/terminal/pair', { code }, NO_ACCOUNT),
    home: (accountId?: string) => api.get<TerminalHome>('/pos/terminal', accountId
      ? { ...NO_ACCOUNT, headers: { 'X-Pos-Account-Id': accountId } } : NO_ACCOUNT),
    login: (membershipId: string, pin: string) => api.post<StaffSession>('/pos/session', { membershipId, pin }, NO_ACCOUNT),
    checkSession: () => api.get<unknown>('/pos/session', staff()),
    menu: () => api.get<SalePackage>(TERMINAL_MENU, staff()),
    openTicket: (clientOpId: string) => api.post<TicketResult>('/pos/tickets', { clientOpId }, staff()),
    countOpenTickets: () => api.get<{ count: number }>('/pos/tickets/count?view=OPEN', staff()),
    listTickets: (view: 'OPEN' | 'RECENT', page?: { q: string; sort: 'NEWEST' | 'OLDEST' | 'TOTAL_DESC' | 'TOTAL_ASC'; skip: number; named?: boolean }) => {
      const params = new URLSearchParams({ view });
      if (page) {
        if (page.q) params.set('q', page.q);
        if (view === 'OPEN' && page.named) params.set('named', 'true');
        params.set('sort', page.sort);
        params.set('skip', String(page.skip));
      }
      return api.get<Ticket[]>(`/pos/tickets?${params}`, staff());
    },
    addMember: (body: { name: string; phone: string; consent: true }) =>
      api.post<{ created: boolean; label: string }>('/pos/terminal/members', body, staff()),
    productPackages: (ticketId: string) => api.get<import('./ProductPackages').PackageList>(
      '/pos/terminal/packages?ticketId=' + encodeURIComponent(ticketId), staff()),
    getTicket: (id: string) => api.get<Ticket>(`/pos/tickets/${encodeURIComponent(id)}`, staff()),
    /** Adisyondaki müşterinin her zamankileri. */
    usual: (id: string) => api.get<import('./usualItems').Usual>(`/pos/tickets/${encodeURIComponent(id)}/usual`, staff()),
    /** Adisyondaki üyenin doğum günü bugün mü. */
    occasion: (id: string) => api.get<{ birthday: boolean }>(`/pos/tickets/${encodeURIComponent(id)}/occasion`, staff()),
    refundPreview: (id: string, body: { lines?: { lineId: string; quantity: number }[] }) => api.post<unknown>(`/pos/tickets/${encodeURIComponent(id)}/refund-preview`, body, staff()),
    command: (id: string, body: CommandBody) => api.post<TicketResult>(`/pos/tickets/${encodeURIComponent(id)}/commands`, body, staff()),
    /** k-mobil: uygulama hediyesinin teslim kodu (ürün ikram olarak eklenir). */
    mobileGift: (id: string, code: string) => api.post<{ productName: string; memberName: string; lineId: string; ticket: Ticket }>(`/pos/tickets/${encodeURIComponent(id)}/mobile-gift`, { code }, staff()),
    /** Kesikte kasanın kendi basabilmesi için yazıcılar, yönlendirme ve şablonlar. */
    printKit: () => api.get<PrintKit>('/pos/print/kit', staff()),
    // ---- POS-10a: çevrimdışı ----
    /** İstemci kimlikli açılış (`id`, `offline`, `clientAt`, `tempNumber`). */
    openTicketRaw: (body: OpenBody) => api.post<TicketResult>('/pos/tickets', body, staff()),
    /** Kuyruğun toplu yeniden oynatılması (en çok 100 işlem, sırayla). */
    replay: (ops: ReplayOp[]) => api.post<{ results: ReplayResult[] }>('/pos/replay', { ops }, staff()),
    // ---- Yerel merkez (terminal anahtarıyla; personel oturumu gerekmez) ----
    /** Şubenin ana kasası ve bu terminalin rolü. Yanıttaki anahtar yalnız kasa uygulamasına iletilir. */
    hub: () => api.get<HubAssignment>('/pos/hub', NO_ACCOUNT),
    /** Ana kasanın başka cihazlardan taşıdığı işlemler (`origin` imzalı). */
    hubReplay: (ops: ReplayOp[], sentAt: number) => api.post<{ results: ReplayResult[] }>('/pos/hub/replay', { ops, sentAt }, NO_ACCOUNT),
    /** Ana kasa: aktarılacak adisyonların yalnız sürümü ve durumu (kilit ekranında da; personel gerekmez). */
    hubTickets: (ids: string[]) => api.post<{ tickets: { id: string; version: number; status: string }[] }>('/pos/hub/tickets', { ids }, NO_ACCOUNT),
    /** Kesinti / deneme kipi sonrası eşitleme raporu. */
    syncReport: (report: SyncReport) => api.post<unknown>('/pos/terminal/sync-reports', report, staff()),
    // ---- POS-10b: çevrimdışı ödeme ----
    /** İşlem bu anahtarla sunucuda uygulandı mı (yanıtı kaybolan ödeme yeniden denenmeden önce sorulur). */
    abandonPayment: (clientOpId: string, body: { returnedOnDevice?: true; ticketId: string; startedByMembershipId: string; amount: number; approval?: { membershipId: string; pin: string } }) =>
      api.post<OpStatus>(`/pos/ops/${encodeURIComponent(clientOpId)}/abandon`, body, staff()),
    closeLooseOp: (clientOpId: string) => api.post<LooseStatus>(`/pos/ops/${encodeURIComponent(clientOpId)}/close`, undefined, staff()),
    opStatus: (clientOpId: string) => api.get<LooseStatus>(`/pos/ops/${encodeURIComponent(clientOpId)}`, staff()),
    /** Kuyruktaki nakit adisyona işlenemedi: kasa farkı. */
    cashDiff: (body: CashDiffBody) => api.post<unknown>('/pos/offline/cash-diffs', body, staff()),
    /** Kuyruk özeti (gün sonu uyarısı). */
    queueStatus: (body: { pending: number; payments: number; paymentTotal: number; oldestAt: string | null }) => api.post<unknown>('/pos/terminal/queue-status', body, staff()),
    /** POS-6: hatalı yazdırma işini yeniden dene. */
    retryPrintJob: async (id: string, expectedRevision: string) => {
      if (!validPrintRevision(expectedRevision)) throw new Error('Güncel baskı kaydı gerekli.');
      return api.post<{ id: string; status: string; errorCode?: string | null; retrying?: boolean }>(
        `/pos/print/jobs/${encodeURIComponent(id)}/retry`, { expectedRevision }, staff(),
      );
    },
    // ---- POS-3 ----
    settings: () => api.get<TerminalSettings>('/pos/terminal/settings', staff()),
    floor: () => api.get<FloorView>('/pos/floor', staff()),
    openTableTicket: (clientOpId: string, opts: OpenOptions) => api.post<TicketResult>('/pos/tickets', { clientOpId, ...opts }, staff()),
    lock: (id: string, takeover = false) => api.post<{ ticket: Ticket }>(`/pos/tickets/${encodeURIComponent(id)}/lock`, takeover ? { takeover: true } : {}, staff()),
    unlock: (id: string) => api.post<{ ticket: Ticket; released: boolean; hidden?: false } | { ticket: null; released: boolean; hidden: true }>(`/pos/tickets/${encodeURIComponent(id)}/unlock`, {}, staff()),
    cleanTable: (tableId: string) => api.post<{ ok: true }>(`/pos/tables/${encodeURIComponent(tableId)}/clean`, {}, staff()),
    stockOuts: () => api.get<StockOutRow[]>('/pos/stock-outs', staff()),
    setStockOut: (target: { menuItemId: string } | { optionId: string }, out: boolean, remaining?: number | null, reason?: StockOutReason | null) =>
      api.put<{ ok: true; out: boolean; name: string; remaining: number | null }>('/pos/stock-outs', { ...target, out, ...(remaining !== undefined ? { remaining } : {}), ...(reason !== undefined ? { reason } : {}) }, staff()),
    // ---- D1a ----
    /** Personel oturumunu sunucuda bitirir (verilen jetonla; o anki oturumdan bağımsız). */
    endSession: (sessionToken: string) => api.delete<{ ok: true; ended: boolean }>('/pos/session', undefined, { ...NO_ACCOUNT, headers: { 'X-Pos-Session': sessionToken } }),
    /** Ad seçmeden PIN'le giriş. */
    directLogin: (pin: string) => api.post<StaffSession>('/pos/session/pin', { pin }, NO_ACCOUNT),
    setDailyLimits: (id: string, limits: number[]) => api.put('/pos/daily-limits/' + encodeURIComponent(id), { limits }, staff()),
    receipts: (query: string) => api.get<ReceiptPage>(`/pos/receipts?${query}`, staff()),
    /** İade edilecek ürünlerin satıldığı adisyonlar (yalnız okur). */
    receiptMatch: (items: RefundSearch[]) =>
      api.get<ReceiptMatches>(`/pos/receipts/match?items=${items.map(i =>
        `${encodeURIComponent(i.menuItemId)}:${i.quantity}${i.picks?.length ? ':' + i.picks.map(encodeURIComponent).join('_') : ''}${i.unitPrice === undefined ? '' : '@' + i.unitPrice}`).join(',')}`, staff()),
    receipt: (id: string) => api.get<ReceiptDetail>(`/pos/receipts/${encodeURIComponent(id)}`, staff()),
    // ---- POS-4 ----
    /** Sebepler, indirim türleri, politika, onay kuralları ve kişinin yetki bayrakları. */
    looseRefund: (body: LooseRefundBody, approval?: { membershipId: string; pin: string }) =>
      api.post<LooseRefundReceipt>('/pos/loose-refunds', { ...body, approval }, staff()),
    waste: (body: WasteBody, approval?: { membershipId: string; pin: string }) =>
      api.post<WasteReceipt>('/pos/waste', { ...body, approval }, staff()),
    undoWaste: (ticketId: string, clientOpId: string) =>
      api.post<Pick<WasteReceipt, 'ticketId' | 'number' | 'count' | 'duplicate'>>('/pos/waste/' + encodeURIComponent(ticketId) + '/undo', { clientOpId }, staff()),
    ops: () => api.get<TerminalOps>('/pos/terminal/ops', staff()),
    /** İşlemi onaylayabilecek kişiler (PIN'i olan, POS_APPROVE ve işlemin yetkisi olan). */
    approvers: (action: ApprovalAction | 'PAYMENT_ABANDONED' | 'CHARGE_RECORD') => api.get<Approver[]>(`/pos/terminal/approvers?action=${encodeURIComponent(action)}`, staff()),
    // ---- POS-5: ödeme, cari, personel puanı ----
    checkPayment: (ticketId: string, paymentId: string) => api.post<TicketResult | Ticket>(`/pos/tickets/${encodeURIComponent(ticketId)}/payments/${encodeURIComponent(paymentId)}/check`, {}, staff()),
    cancelPayment: (ticketId: string, paymentId: string) => api.post<TicketResult | Ticket>(`/pos/tickets/${encodeURIComponent(ticketId)}/payments/${encodeURIComponent(paymentId)}/cancel`, {}, staff()),
    pendingPayments: () => api.get<unknown>('/pos/payments/pending', staff()),
    /** Anlaşmalı şirket çalışanı: kod gövdede (URL'de değil). */
    corporateLookup: (body: { code: string; ticketId?: string; amount?: number }) => api.post<CorporateLookup>('/pos/corporate/lookup', body, staff()),
    giftLookup: (number: string) => api.post<GiftView>('/pos/gift-cards/lookup', { number }, staff()),
    giftLoadStatus: (id: string) => api.get<GiftLoadStatus>('/pos/gift-cards/loads/' + encodeURIComponent(id), staff()),
    giftLoad: (id: string, body: GiftLoad) => api.post<GiftView>('/pos/gift-cards/' + encodeURIComponent(id) + '/load', body, staff()),
    giftReverse: (id: string, body: { sessionId: string; reason: string }) =>
      api.post<GiftView>('/pos/gift-cards/loads/' + encodeURIComponent(id) + '/reverse', body, staff()),
    giftCode: (id: string) => api.post<{ sent: boolean; expiresInSeconds: number }>(
      '/pos/gift-cards/' + encodeURIComponent(id) + '/code', {}, staff()),
    pickAccounts: (q: string) => api.get<unknown>(`/pos/accounts/pick?q=${encodeURIComponent(q)}`, staff()),
    accounts: (q: string, initial = '') => api.get<unknown>(`/pos/accounts?q=${encodeURIComponent(q)}${initial ? '&initial=' + encodeURIComponent(initial) : ''}`, staff()),
    account: (id: string) => api.get<unknown>(`/pos/accounts/${encodeURIComponent(id)}`, staff()),
    createAccount: (body: { name: string; surname: string; phone: string }) => api.post<unknown>('/pos/accounts', body, staff()),
    topUp: (id: string, amount: number) => api.post<{ id: string; qr: string; amount: number; status: string }>('/pos/accounts/' + encodeURIComponent(id) + '/top-up', { amount }, staff()),
    topUpStatus: (id: string) => api.get<{ status: string }>('/pos/balance-requests/' + encodeURIComponent(id), staff()),
    matchAccount: (id: string, body: { tickets?: string[] }) => api.post<{ matched: number }>(
      `/pos/accounts/${encodeURIComponent(id)}/match`, body, staff()),
    openAccountTickets: (id: string) => api.get<{
      items: { id: string; remaining: number; due: number; ticketNumber?: number | null; at?: string }[];
      totals: { balance: number; advance?: number; unmatched?: number; due?: number };
      truncated: boolean;
    }>(`/pos/accounts/${encodeURIComponent(id)}/open-tickets`, staff()),
    collectionResult: (id: string) => api.get<{ recorded: false } | { recorded: true; kind: 'COLLECTION'; partyId: string; net: number; amount?: number; discount?: number; reversed?: boolean }>(
      '/pos/accounts/requests/' + encodeURIComponent(id), staff()),
    reverseCollection: (id: string, entryId: string, body: { reason: string; sessionId: string }) =>
      api.post<{ account: { id: string }; entry: { id: string; reversed?: boolean; reversal?: { entryId?: string | null } }; duplicate?: boolean }>(
        `/pos/accounts/${encodeURIComponent(id)}/collections/${encodeURIComponent(entryId)}/reverse`, body, staff()),
    collect: (id: string, body: { amount: number; expectedBalance?: number; tickets?: { id: string; remaining: number; amount: number }[]; discount?: number; method: string; note?: string; clientRequestId?: string; sessionId?: string }) => api.post<unknown>(`/pos/accounts/${encodeURIComponent(id)}/collect`, body, staff()),
    loyaltyQuote: (ticketId: string) => api.get<unknown>(`/pos/tickets/${encodeURIComponent(ticketId)}/loyalty`, staff()),
    staffEligible: (ticketId: string) => api.get<unknown>(`/pos/staff-points/eligible?ticketId=${encodeURIComponent(ticketId)}`, staff()),
    staffPurchase: (ticketId: string, lines: { lineId: string; quantity?: number }[]) => api.post<unknown>(`/pos/tickets/${encodeURIComponent(ticketId)}/staff-purchase`, { lines }, staff()),
    staffPurchaseStatus: (id: string) => api.get<unknown>(`/pos/staff-purchases/${encodeURIComponent(id)}`, staff()),
    cancelStaffPurchase: (id: string) => api.delete<unknown>(`/pos/staff-purchases/${encodeURIComponent(id)}`, undefined, staff()),
    completeStaffPurchase: (id: string) => api.post<unknown>(`/pos/staff-purchases/${encodeURIComponent(id)}/complete`, {}, staff()),
    // ---- POS-4b ----
    /** Elle seçilebilen kampanyalar; `ticketId` ile her biri için uygulanır mı ve neden. */
    promotions: (ticketId?: string | null) => api.get<TerminalPromotions>(`/pos/terminal/promotions${ticketId ? `?ticketId=${encodeURIComponent(ticketId)}` : ''}`, staff()),
    /** Canlı akış için başlıklar (fetch akışı). */
    kitchenGet: <T>(path: string) => api.get<T>('/pos/' + path, staff()),
    kitchenPost: <T>(path: string, body?: unknown) => api.post<T>('/pos/' + path, body, staff()),
    streamFetch: deps.fetchImpl,
    streamHeaders: (): Record<string, string> => {
      const h: Record<string, string> = {};
      const t = deps.getDeviceToken();
      if (t) h.Authorization = `Bearer ${t}`;
      const s = deps.getSessionToken();
      if (s) h['X-Pos-Session'] = s;
      return h;
    },
  };
}

export interface TerminalPromotions {
  promotions: ManualPromotion[];
  customerRights?: {
    id: string;
    name: string;
    personal: boolean;
    applyMode: string;
    endsAt: string | null;
    limit: number | null;
    limitDays: number | null;
    used: number | null;
    /** Müşteri ve kampanya sınırlarından geriye kalan en küçük değer. */
    left: number | null;
  }[];
}

export type PosApi = ReturnType<typeof createPosApi>;

export interface OpenOptions {
  tableId?: string;
  /** Masa planda boştu; o arada dolduysa ikinci adisyon açılmaz. */
  expectEmpty?: true;
  guestCount?: number; guests?: import('../../lib/pos').GuestMix;
  customerName?: string;
}

export interface StockOutRow {
  id: string;
  menuItemId: string | null;
  optionId: string | null;
  name: string;
  /** P1: kapatma sebebi (boş: sebepsiz). */
  reason?: StockOutReason | null;
  setByName: string;
  createdAt: string;
}

/** Ekranın bir hataya vereceği karşılık. */
export type PosErrorKind =
  | 'unpaired' // cihaz anahtarı geçersiz: eşlemeye dön
  | 'session' // personel oturumu düştü: PIN ekranı
  | 'module' // modül kapalı: tam ekran durum
  | 'blocked' // hesap salt okunur, şube kapalı, yetki yok
  | 'network' // sunucuya ulaşılamadı
  | 'other';

export function classifyPosError(err: unknown): PosErrorKind {
  if (!(err instanceof ApiError)) return err instanceof TypeError ? 'network' : 'other';
  if (err.status === 0) return 'network';
  if (err.code === 'POS_TERMINAL_NOT_PAIRED') return 'unpaired';
  // POS-10a: cihazdaki çevrimdışı PIN kaydının hataları (kayıt yok, süresi doldu) oturum düşmesi değildir.
  if (err.code === 'POS_SESSION_REQUIRED' || (err.status === 401 && err.code !== 'POS_PIN_INVALID' && err.code !== 'POS_QR_EXPIRED' && !err.code?.startsWith('POS_OFFLINE_'))) return 'session';
  if (err.code === 'MODULE_DISABLED') return 'module';
  if (err.code === 'ACCOUNT_READ_ONLY' || err.code === 'ACCOUNT_SUSPENDED' || err.code === 'POS_BRANCH_CLOSED' || err.code === 'POS_NOT_ALLOWED') return 'blocked';
  return 'other';
}

/** Yalnız okuma için. Geçit bir yazma isteğini sunucuya iletmiş olabilir. */
export function canReadSnapshot(err: unknown): boolean {
  if (classifyPosError(err) === 'network') return true;
  return err instanceof ApiError && (err.status === 502 || err.status === 503 || err.status === 504) &&
    (!err.code || ['BAD_GATEWAY', 'SERVICE_UNAVAILABLE', 'GATEWAY_TIMEOUT'].includes(err.code));
}

/** Aynı `clientOpId` ile yeniden denenebilir mi (sunucuya ulaşılamadı ya da geçici sunucu hatası). */
export function isRetryable(err: unknown): boolean {
  if (err instanceof ApiError) return err.status === 0 || err.status >= 500;
  return err instanceof TypeError;
}

/** 409 yanıtındaki güncel adisyon. */
export function conflictTicket(err: unknown): Ticket | null {
  if (!(err instanceof ApiError) || err.status !== 409) return null;
  const t = (err.details as { ticket?: Ticket } | undefined)?.ticket;
  return t && typeof t === 'object' && typeof t.id === 'string' ? t : null;
}

/** RFC 4122 v4 UUID; `crypto.randomUUID` yoksa `getRandomValues`, o da yoksa Math.random. */
export function newOpId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
