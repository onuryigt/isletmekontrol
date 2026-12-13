/**
 * Satış terminalinin API istemcisi. Kişi oturumu ve hesap başlığı yoktur:
 * cihaz anahtarı `Authorization: Bearer ipt_...`, personel oturumu
 * `X-Pos-Session` başlığıyla gider.
 */
import { ApiError, createApi } from '../../api/client';
import type { SalePackage, StaffSession, TerminalHome, Ticket, TicketCommand, TicketResult } from '../../lib/pos';

const NO_ACCOUNT = { account: false } as const;

export interface PosApiDeps {
  fetchImpl?: typeof fetch;
  getDeviceToken(): string | null;
  getSessionToken(): string | null;
}

export type CommandBody = TicketCommand & { clientOpId: string; version: number };

export function createPosApi(deps: PosApiDeps) {
  const api = createApi({ getToken: deps.getDeviceToken, getAccountId: () => null, fetchImpl: deps.fetchImpl });
  const staff = () => {
    const s = deps.getSessionToken();
    const headers: Record<string, string> = s ? { 'X-Pos-Session': s } : {};
    return { ...NO_ACCOUNT, headers };
  };
  return {
    pair: (code: string) => api.post<{ deviceToken: string; terminal: { id: string; name: string; branchName: string; businessName: string } }>('/pos/terminal/pair', { code }, NO_ACCOUNT),
    home: () => api.get<TerminalHome>('/pos/terminal', NO_ACCOUNT),
    login: (membershipId: string, pin: string) => api.post<StaffSession>('/pos/session', { membershipId, pin }, NO_ACCOUNT),
    checkSession: () => api.get<unknown>('/pos/session', staff()),
    menu: () => api.get<SalePackage>('/pos/menu/terminal', staff()),
    openTicket: (clientOpId: string) => api.post<TicketResult>('/pos/tickets', { clientOpId }, staff()),
    listTickets: (view: 'OPEN' | 'RECENT') => api.get<Ticket[]>(`/pos/tickets?view=${view}`, staff()),
    getTicket: (id: string) => api.get<Ticket>(`/pos/tickets/${encodeURIComponent(id)}`, staff()),
    command: (id: string, body: CommandBody) => api.post<TicketResult>(`/pos/tickets/${encodeURIComponent(id)}/commands`, body, staff()),
  };
}

export type PosApi = ReturnType<typeof createPosApi>;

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
  if (err.code === 'POS_SESSION_REQUIRED') return 'session';
  if (err.code === 'MODULE_DISABLED') return 'module';
  if (err.code === 'ACCOUNT_READ_ONLY' || err.code === 'ACCOUNT_SUSPENDED' || err.code === 'POS_BRANCH_CLOSED' || err.code === 'POS_NOT_ALLOWED') return 'blocked';
  return 'other';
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
