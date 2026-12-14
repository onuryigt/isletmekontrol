/** API'ye doğrudan HTTP (tohumlama ve sunucu durumunu okumak için). */
import { randomUUID } from 'node:crypto';

import { API_URL } from './config.mjs';

export class HttpError extends Error {
  constructor(method, path, status, body) {
    super(`${method} ${path} -> ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
    this.status = status;
    this.body = body;
  }
}

export async function call(method, path, { token, accountId, device, session, body, expect } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (device) headers.Authorization = `Bearer ${device}`;
  if (accountId) headers['X-Account-Id'] = accountId;
  if (session) headers['X-Pos-Session'] = session;
  const res = await fetch(`${API_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* düz metin */
  }
  const ok = expect ? (Array.isArray(expect) ? expect.includes(res.status) : res.status === expect) : res.ok;
  if (!ok) throw new HttpError(method, path, res.status, data);
  return data;
}

/** Hesap sahibi adına (panel uçları). */
export function ownerApi(owner) {
  const o = { token: owner.token, accountId: owner.accountId };
  return {
    get: (p, opts = {}) => call('GET', p, { ...o, ...opts }),
    post: (p, body, opts = {}) => call('POST', p, { ...o, body, ...opts }),
    put: (p, body, opts = {}) => call('PUT', p, { ...o, body, ...opts }),
    patch: (p, body, opts = {}) => call('PATCH', p, { ...o, body, ...opts }),
    delete: (p, opts = {}) => call('DELETE', p, { ...o, ...opts }),
  };
}

/** Terminal adına (cihaz anahtarı + isteğe bağlı personel oturumu). */
export function terminalApi(device, session) {
  const o = { device, session };
  return {
    get: (p, opts = {}) => call('GET', p, { ...o, ...opts }),
    post: (p, body, opts = {}) => call('POST', p, { ...o, body, ...opts }),
    login: async (membershipId, pin) => (await call('POST', '/pos/session', { device, body: { membershipId, pin } })).sessionToken,
    /** POS-8: nakit işlemden önce şubenin kasası açık olmalı (açıksa dokunmaz). */
    async ensureDrawer() {
      const state = await call('GET', '/pos/drawers', o);
      if (state && state.id && !state.session && !state.closed) {
        try {
          await call('POST', `/pos/drawers/${state.id}/open`, { ...o, body: { opening: 0 } });
        } catch (e) {
          if (!/ALREADY_OPEN/.test(String(e?.message ?? e))) throw e;
        }
      }
    },
    /** Komut: sürüm verilmezse güncel sürüm okunur. */
    async cmd(ticketId, body) {
      const version = body.version ?? (await call('GET', `/pos/tickets/${ticketId}`, o)).version;
      return call('POST', `/pos/tickets/${ticketId}/commands`, { ...o, body: { clientOpId: randomUUID(), version, ...body } });
    },
  };
}

export async function waitForHttp(url, { timeoutMs = 120_000, intervalMs = 500, isAlive } = {}) {
  const until = Date.now() + timeoutMs;
  let last;
  while (Date.now() < until) {
    if (isAlive && !isAlive()) throw new Error(`${url} beklenirken süreç kapandı`);
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (r.ok) return;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`${url} ${timeoutMs / 1000} sn içinde açılmadı (${last})`);
}
