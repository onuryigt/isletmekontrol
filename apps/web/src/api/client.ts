import { API_BASE } from '../config';

/** API'nin döndürdüğü hata. `message` her zaman kullanıcıya gösterilebilir Türkçe metindir. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** API'nin verdiği makine kodu (ör. `BRANCH_LIMIT`, `ACCOUNT_READ_ONLY`). */
    readonly code?: string,
    /** Yanıt gövdesinin tamamı (ör. `SHIFT_CONFLICT` yanıtındaki `issues`); JSON değilse yok. */
    readonly details?: unknown,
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
  413: 'Dosya çok büyük.',
  429: 'Çok fazla deneme yapıldı. Biraz sonra tekrar deneyin.',
  500: 'Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.',
  502: 'Sistem şu an yanıt vermiyor. Biraz sonra tekrar deneyin.',
  503: 'Sistem şu an bakımda ya da yoğun. Biraz sonra tekrar deneyin.',
  504: 'Sistem zamanında yanıt vermedi. Biraz sonra tekrar deneyin.',
};

/** class-validator alan adlarını Türkçe etiketlere çevirir (yalnızca bilinenler). */
const FIELD_LABELS: Record<string, string> = {
  email: 'E-posta',
  password: 'Parola',
  fullName: 'Ad soyad',
  phone: 'Telefon',
  businessName: 'İşletme adı',
  accountName: 'Hesap adı',
  branchName: 'Şube adı',
  name: 'Ad',
  title: 'Başlık',
  description: 'Açıklama',
  note: 'Not',
  token: 'Bağlantı',
  dueTime: 'Saat',
};

export function humanizeValidation(msg: string): string {
  const field = msg.split(' ')[0];
  const label = FIELD_LABELS[field];
  if (!label) return msg;
  if (/must be an email/.test(msg)) return `${label} geçerli bir e-posta adresi olmalı.`;
  if (/longer than or equal to (\d+)/.test(msg)) {
    return `${label} en az ${msg.match(/longer than or equal to (\d+)/)![1]} karakter olmalı.`;
  }
  if (/shorter than or equal to (\d+)/.test(msg)) {
    return `${label} en fazla ${msg.match(/shorter than or equal to (\d+)/)![1]} karakter olmalı.`;
  }
  if (/must match/.test(msg)) return `${label} biçimi hatalı.`;
  return `${label} geçersiz.`;
}

export async function toApiError(res: Response): Promise<ApiError> {
  let message = FALLBACK[res.status] ?? (res.status >= 500 ? FALLBACK[500] : 'Bir sorun oluştu. Lütfen tekrar deneyin.');
  let code: string | undefined;
  let details: unknown;
  try {
    const body = await res.json();
    details = body;
    if (typeof body?.code === 'string') code = body.code;
    const raw = body?.message;
    if (res.status === 400 && Array.isArray(raw) && raw.length) {
      message = humanizeValidation(String(raw[0]));
    } else if (typeof raw === 'string' && raw && !/^(Forbidden|Unauthorized|Not Found|Bad Request|Conflict|Internal server error|Service Unavailable|Bad Gateway|Gateway Timeout)/i.test(raw)) {
      message = raw;
    }
  } catch {
    // Gövde JSON değil: varsayılan metin kalır.
  }
  if (res.status === 401 && message !== FALLBACK[401] && !/hatalı/.test(message)) {
    message = FALLBACK[401];
  }
  const trace = res.headers?.get?.('X-Diagnostic-Id');
  if (res.status >= 500 && trace && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(trace)) {
    message += ' Destek no. ' + trace.slice(0, 8).toUpperCase();
  }
  return new ApiError(res.status, message, code, details);
}

export interface ApiOptions {
  getToken: () => string | null;
  getAccountId: () => string | null;
  /** 401 alındığında (oturum düştü) çağrılır. */
  onUnauthorized?: () => void;
  fetchImpl?: typeof fetch;
}

/** `attachment; filename="rapor.csv"` başlığından dosya adını çıkarır. */
export function filenameFrom(header: string | null): string | null {
  if (!header) return null;
  const star = /filename\*=UTF-8''([^;]+)/i.exec(header);
  if (star) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* düz ada düş */
    }
  }
  const plain = /filename="?([^";]+)"?/i.exec(header);
  return plain ? plain[1].trim() : null;
}

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface RequestInitExtra {
  /** false: `X-Account-Id` gönderilmez (hesap seçmeyen uçlar). */
  account?: boolean;
  /** Ek başlıklar (ör. yönetici oturumu `X-Platform-Session`). */
  headers?: Record<string, string>;
}

export function createApi(opts: ApiOptions) {
  async function request<T>(method: Method, path: string, body?: unknown, init?: RequestInitExtra): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json', ...(init?.headers ?? {}) };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const accountId = init?.account === false ? null : opts.getAccountId();
    if (accountId) headers['X-Account-Id'] = accountId;
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }
    if (!res.ok) {
      const err = await toApiError(res);
      // Yönetici oturumunun (2FA) süresi dolması kişinin oturumunu kapatmaz.
      if (res.status === 401 && token && err.code !== 'PLATFORM_SESSION_REQUIRED') opts.onUnauthorized?.();
      throw err;
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Dosya indirir (CSV, JSON). Ad, sunucunun Content-Disposition başlığından alınır. */
  async function download(path: string, fallbackName: string, init?: RequestInitExtra & { postBody?: unknown }): Promise<{ blob: Blob; filename: string }> {
    const headers: Record<string, string> = { ...(init?.headers ?? {}) };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const accountId = init?.account === false ? null : opts.getAccountId();
    if (accountId) headers['X-Account-Id'] = accountId;
    let res: Response;
    try {
      const body = init?.postBody;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body) });
    } catch {
      throw new ApiError(0, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }
    if (!res.ok) {
      const err = await toApiError(res);
      if (res.status === 401 && token && err.code !== 'PLATFORM_SESSION_REQUIRED') opts.onUnauthorized?.();
      throw err;
    }
    return { blob: await res.blob(), filename: filenameFrom(res.headers.get('Content-Disposition')) ?? fallbackName };
  }

  /** Dosya yükler (`multipart/form-data`). Başlıkta Content-Type verilmez: tarayıcı sınırı kendisi koyar. */
  async function upload<T>(path: string, form: FormData): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const accountId = opts.getAccountId();
    if (accountId) headers['X-Account-Id'] = accountId;
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, { method: 'POST', headers, body: form });
    } catch {
      throw new ApiError(0, 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.');
    }
    if (!res.ok) {
      const err = await toApiError(res);
      if (res.status === 401 && token) opts.onUnauthorized?.();
      throw err;
    }
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  return {
    download,
    upload,
    get: <T>(path: string, init?: RequestInitExtra) => request<T>('GET', path, undefined, init),
    post: <T>(path: string, body?: unknown, init?: RequestInitExtra) => request<T>('POST', path, body ?? {}, init),
    put: <T>(path: string, body: unknown, init?: RequestInitExtra) => request<T>('PUT', path, body, init),
    patch: <T>(path: string, body: unknown, init?: RequestInitExtra) => request<T>('PATCH', path, body, init),
    delete: <T>(path: string, body?: unknown, init?: RequestInitExtra) => request<T>('DELETE', path, body, init),
  };
}

export type Api = ReturnType<typeof createApi>;
