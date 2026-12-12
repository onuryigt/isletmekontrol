import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { SessionProvider } from '../src/lib/session';

export interface Call {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

type Handler = (call: Call) => { status?: number; body?: unknown } | undefined;

/** Yol + yönteme göre yanıt veren sahte fetch; yapılan çağrıları kaydeder. */
export function fakeFetch(routes: Record<string, Handler | object>) {
  const calls: Call[] = [];
  const impl = jest.fn(async (url: string, init?: RequestInit) => {
    const u = new URL(url);
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = u.pathname + u.search;
    const call: Call = {
      method,
      path,
      body: init?.body instanceof FormData ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined,
      headers: (init?.headers ?? {}) as Record<string, string>,
    };
    calls.push(call);
    const key = Object.keys(routes).find((k) => k === `${method} ${path}` || k === `${method} ${u.pathname}`);
    const route = key ? routes[key] : undefined;
    const res = typeof route === 'function' ? (route as Handler)(call) : key ? { body: route } : { status: 404, body: { message: 'Not Found' } };
    const status = res?.status ?? 200;
    const text = res?.body === undefined ? '' : JSON.stringify(res.body);
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => JSON.parse(text || 'null'),
      text: async () => text,
    } as unknown as Response;
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

export async function seedSession(token = 'tok', accountId = 'acc-1') {
  const store = require('expo-secure-store');
  await store.setItemAsync('ik.token', token);
  await store.setItemAsync('ik.account', accountId);
}

export function renderWithSession(ui: ReactElement, fetchImpl: typeof fetch) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity } } });
  return render(
    <QueryClientProvider client={qc}>
      <SessionProvider fetchImpl={fetchImpl}>{ui}</SessionProvider>
    </QueryClientProvider>,
  );
}

export const account = { id: 'acc-1', name: 'Deneme Kafe', status: 'ACTIVE', statusReason: null, trialEndsAt: null, role: { id: 'r1', name: 'Personel', isOwner: false } };
export const user = { id: 'u1', email: 'ayse@example.com', fullName: 'Ayşe Yılmaz', phone: null };
export const me = { user, accounts: [account] };

export function access(permissions: Record<string, string>) {
  return {
    account: { id: 'acc-1', name: 'Deneme Kafe', status: 'ACTIVE', statusReason: null, trialEndsAt: null },
    role: { id: 'r1', name: 'Personel', isOwner: false },
    membershipId: 'm1',
    permissions,
    units: { businessIds: [], branchIds: [] },
  };
}
