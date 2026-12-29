/**
 * API istemcisi. Web'deki (apps/web/src/api/client.ts) ile aynı davranır:
 * jeton `Authorization`, seçili hesap `X-Account-Id` başlığıyla gider; hata
 * mesajları kullanıcıya gösterilebilir Türkçe metindir.
 */
import { API_BASE, APP_VERSION } from '../config';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
    /** Sunucu "şu kadar saniye sonra yeniden dene" dediyse (ör. SMS kodu yeniden gönderme). */
    readonly retryAfterSec?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const FALLBACK: Record<number, string> = {
  400: 'Bilgileri kontrol edin.',
  401: 'Oturumunuz sona erdi. Lütfen yeniden giriş yapın.',
  403: 'Bu işlem için yetkiniz yok.',
  404: 'Kayıt bulunamadı.',
  409: 'Bu kayıt başka bir kayıtla çakışıyor.',
  429: 'Çok fazla deneme yapıldı. Biraz sonra tekrar deneyin.',
};

const FIELD_LABELS: Record<string, string> = {
  email: 'E-posta',
  password: 'Parola',
  note: 'Not',
  token: 'Bildirim adresi',
  phone: 'Cep telefonu',
  phoneCode: 'SMS kodu',
};

export function humanizeValidation(msg: string): string {
  const field = msg.split(' ')[0];
  const label = FIELD_LABELS[field];
  if (!label) return msg;
  if (/must be an email/.test(msg)) return `${label} geçerli bir e-posta adresi olmalı.`;
  if (/longer than or equal to (\d+)/.test(msg)) return `${label} en az ${msg.match(/longer than or equal to (\d+)/)![1]} karakter olmalı.`;
  if (/shorter than or equal to (\d+)/.test(msg)) return `${label} en fazla ${msg.match(/shorter than or equal to (\d+)/)![1]} karakter olmalı.`;
  return `${label} geçersiz.`;
}

export async function toApiError(res: Response): Promise<ApiError> {
  let message = FALLBACK[res.status] ?? 'Bir sorun oluştu. Lütfen tekrar deneyin.';
  let code: string | undefined;
  let retryAfterSec: number | undefined;
  try {
    const body = await res.json();
    if (typeof body?.code === 'string') code = body.code;
    if (typeof body?.retryAfterSec === 'number' && body.retryAfterSec > 0) retryAfterSec = Math.ceil(body.retryAfterSec);
    const raw = body?.message;
    if (res.status === 400 && Array.isArray(raw) && raw.length) {
      message = humanizeValidation(String(raw[0]));
    } else if (typeof raw === 'string' && raw && !/^(Forbidden|Unauthorized|Not Found|Bad Request|Conflict)/.test(raw)) {
      message = raw;
    }
  } catch {
    // Gövde JSON değil: varsayılan metin kalır.
  }
  if (res.status === 401 && message !== FALLBACK[401] && !/hatalı/.test(message)) message = FALLBACK[401];
  return new ApiError(res.status, message, code, retryAfterSec);
}

export interface ApiOptions {
  getToken: () => string | null;
  getAccountId: () => string | null;
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
  baseUrl?: string;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export function createApi(opts: ApiOptions) {
  const base = opts.baseUrl ?? API_BASE;
  function authHeaders(init?: { account?: boolean; accountId?: string }): Record<string, string> {
    const headers: Record<string, string> = APP_VERSION ? { 'X-App-Version': APP_VERSION } : {};
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const accountId = init?.account === false ? null : (init?.accountId ?? opts.getAccountId());
    if (accountId) headers['X-Account-Id'] = accountId;
    return headers;
  }

  async function request<T>(method: Method, path: string, body?: unknown, init?: { account?: boolean; accountId?: string }): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders(init) };
    const token = opts.getToken();
    const form = typeof FormData !== 'undefined' && body instanceof FormData;
    // FormData'da Content-Type'ı (sınır bilgisiyle) fetch kendisi koyar.
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${base}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }
    if (!res.ok) {
      const err = await toApiError(res);
      if (res.status === 401 && token) opts.onUnauthorized?.();
      throw err;
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    get: <T>(path: string, init?: { account?: boolean }) => request<T>('GET', path, undefined, init),
    post: <T>(path: string, body?: unknown, init?: { account?: boolean; accountId?: string }) => request<T>('POST', path, body ?? {}, init),
    put: <T>(path: string, body: unknown, init?: { account?: boolean }) => request<T>('PUT', path, body, init),
    patch: <T>(path: string, body: unknown, init?: { account?: boolean }) => request<T>('PATCH', path, body, init),
    /** Gövdeli silme (ör. gerekçe isteyen kayıt silme). */
    del: <T>(path: string, init?: { account?: boolean }, body?: unknown) => request<T>('DELETE', path, body, init),
    /** Dosya yükleme (multipart). */
    upload: <T>(path: string, form: FormData, init?: { account?: boolean }) => request<T>('POST', path, form, init),
    /** Yetki isteyen bir dosyayı <Image> ile göstermek için adres ve başlıklar. */
    imageSource: (path: string) => ({ uri: `${base}${path}`, headers: authHeaders() }),
  };
}

export type Api = ReturnType<typeof createApi>;
