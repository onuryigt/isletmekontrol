/**
 * Testler için sahte API: "METHOD /yol" anahtarlarıyla yanıt verir.
 * Bilinmeyen istek 404 döner ve `calls` listesinde görünür.
 */
import type { MyAccess, Scope } from '../api/types';

export interface FakeRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: any;
}
export type Reply = { status: number; body?: unknown };
export type Route = unknown | ((req: FakeRequest) => Reply | unknown);

export function reply(status: number, body?: unknown): Reply {
  return { status, body };
}

function isReply(v: unknown): v is Reply {
  return !!v && typeof v === 'object' && 'status' in v && typeof (v as Reply).status === 'number' && Object.keys(v).every((k) => k === 'status' || k === 'body');
}

export function fakeApi(routes: Record<string, Route>) {
  const calls: FakeRequest[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://test.local');
    const path = url.pathname.replace(/^\/api/, '');
    const method = (init?.method ?? 'GET').toUpperCase();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const req: FakeRequest = { method, path, query: url.searchParams, headers, body: init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(req);
    const route = routes[`${method} ${path}`];
    let out: Reply;
    if (route === undefined) out = reply(404, { message: 'Not Found' });
    else {
      // Yol işlevi söz (Promise) dönebilir: yanıt gelene kadar "yükleniyor" durumunu sınamak için.
      const value = await (typeof route === 'function' ? (route as (r: FakeRequest) => unknown)(req) : route);
      // Canlı akış (SSE) gibi JSON olmayan yanıtlar olduğu gibi döner.
      if (value instanceof Response) return value;
      out = isReply(value) ? value : reply(200, value);
    }
    return new Response(out.body === undefined ? null : JSON.stringify(out.body), {
      status: out.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  return { fetchImpl, calls, find: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path) };
}

// ---- Örnek veriler ----

export const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111';
export const BUSINESS_ID = '22222222-2222-4222-8222-222222222222';
export const BRANCH_ID = '33333333-3333-4333-8333-333333333333';
export const OWNER_ROLE = '44444444-4444-4444-8444-444444444444';
export const STAFF_ROLE = '55555555-5555-4555-8555-555555555555';

export const user = { id: 'u1', email: 'ayse@ornek.com', fullName: 'Ayşe Yılmaz', phone: null };

export const ALL_PERMISSIONS = [
  'ACCOUNT_MANAGE', 'ROLE_VIEW', 'ROLE_MANAGE', 'BUSINESS_VIEW', 'BUSINESS_CREATE', 'BUSINESS_UPDATE',
  'BRANCH_VIEW', 'BRANCH_CREATE', 'BRANCH_UPDATE', 'MEMBER_VIEW', 'MEMBER_MANAGE', 'SHIFT_VIEW', 'SHIFT_MANAGE',
  'ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE', 'LEAVE_REQUEST', 'LEAVE_APPROVE', 'LEAVE_MANAGE', 'TASK_VIEW', 'TASK_MANAGE', 'REPORT_VIEW',
  'SALES_VIEW', 'SALES_MANAGE', 'PAYROLL_VIEW', 'PAYROLL_MANAGE', 'COUNT_SUBMIT', 'COUNT_MANAGE', 'BONUS_SELF', 'BONUS_MANAGE',
  'PERSONNEL_VIEW', 'PERSONNEL_MANAGE', 'PERSONNEL_SENSITIVE',
];

const account = { id: ACCOUNT_ID, name: 'Yılmaz Gıda', status: 'TRIAL' as const, trialEndsAt: new Date(Date.now() + 10 * 86_400_000).toISOString() };

export function ownerAccess(): MyAccess {
  return {
    account,
    role: { id: OWNER_ROLE, name: 'Hesap Sahibi', isOwner: true },
    membershipId: 'm-owner',
    permissions: Object.fromEntries(ALL_PERMISSIONS.map((k) => [k, k === 'ATTENDANCE_SELF' || k === 'LEAVE_REQUEST' || k === 'COUNT_SUBMIT' || k === 'BONUS_SELF' ? 'OWN' : 'ACCOUNT'])) as Record<string, Scope>,
    units: { businessIds: [], branchIds: [] },
  };
}

export function staffAccess(): MyAccess {
  return {
    account,
    role: { id: STAFF_ROLE, name: 'Personel', isOwner: false },
    membershipId: 'm-staff',
    permissions: { BUSINESS_VIEW: 'BRANCH', BRANCH_VIEW: 'BRANCH', SHIFT_VIEW: 'OWN', ATTENDANCE_SELF: 'OWN', ATTENDANCE_VIEW: 'OWN', LEAVE_REQUEST: 'OWN', TASK_VIEW: 'OWN' },
    units: { businessIds: [], branchIds: [BRANCH_ID] },
  };
}

export function accountSummary(access: MyAccess) {
  return { ...access.account, role: access.role };
}

export const business = {
  id: BUSINESS_ID, name: 'Yılmaz Kafe', legalName: null, taxNumber: null, taxOffice: null, sector: 'Kafe', timezone: 'Europe/Istanbul', currency: 'TRY', createdAt: '2026-12-01T00:00:00Z',
};
export const branch = {
  id: BRANCH_ID, businessId: BUSINESS_ID, name: 'Kadıköy', address: null, latitude: null, longitude: null, geofenceRadiusM: 100, timezone: null, createdAt: '2026-12-01T00:00:00Z',
};

/** Oturumu açık, hesabı seçili bir kullanıcı için temel yollar. */
export function signedInRoutes(access: MyAccess): Record<string, Route> {
  return {
    'GET /me': { user, accounts: [accountSummary(access)] },
    'GET /me/access': access,
    'GET /businesses': [business],
    'GET /branches': [branch],
    'GET /members': [],
    'GET /invitations': [],
    'GET /roles': [],
    'GET /permissions': [],
    'GET /notifications/unread-count': { unread: 0 },
  };
}

/** Birden çok para birimi içeren kapsama sunucunun verdiği yanıt (rapor ve dosyalarda aynı gövde). */
export const mixedCurrency = (...currencies: string[]) =>
  reply(409, {
    statusCode: 409,
    code: 'MIXED_CURRENCY',
    message: `Seçilen kapsamda birden çok para birimi var (${currencies.join(', ')}). Tek para birimli bir işletme, şube ya da tarih aralığı seçin.`,
    currencies,
  });

/** Test açana kadar bekleyen yanıt: istek sürerken ekranda ne kaldığını sınamak için. */
export function gate(value: unknown) {
  let open!: () => void;
  const wait = new Promise<unknown>((resolve) => { open = () => resolve(value); });
  return { open, route: () => wait };
}
