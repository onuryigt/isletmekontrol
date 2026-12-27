import { API_BASE, APP_VERSION } from '../config';
import { currentLanguage, t, tx } from '../i18n';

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
  400: tx('Bilgileri kontrol edin.'),
  401: tx('Oturumunuz sona erdi. Lütfen yeniden giriş yapın.'),
  403: tx('Bu işlem için yetkiniz yok.'),
  404: tx('Kayıt bulunamadı.'),
  409: tx('Bu kayıt başka bir kayıtla çakışıyor.'),
  413: tx('Dosya çok büyük.'),
  429: tx('Çok fazla deneme yapıldı. Biraz sonra tekrar deneyin.'),
  500: tx('Sistemde geçici bir sorun var. Biraz sonra tekrar deneyin.'),
  502: tx('Sistem şu an yanıt vermiyor. Biraz sonra tekrar deneyin.'),
  503: tx('Sistem şu an bakımda ya da yoğun. Biraz sonra tekrar deneyin.'),
  504: tx('Sistem zamanında yanıt vermedi. Biraz sonra tekrar deneyin.'),
};

/** class-validator alan adlarını Türkçe etiketlere çevirir (yalnızca bilinenler). */
const FIELD_LABELS: Record<string, string> = {
  email: 'E-posta',
  password: tx('Parola'),
  fullName: tx('Ad soyad'),
  phone: tx('Telefon'),
  businessName: tx('İşletme adı'),
  accountName: tx('Hesap adı'),
  branchName: tx('Şube adı'),
  name: tx('Ad'),
  title: tx('Başlık'),
  description: tx('Açıklama'),
  note: tx('Not'),
  token: tx('Bağlantı'),
  dueTime: tx('Saat'),
};

export function humanizeValidation(msg: string): string {
  const field = msg.split(' ')[0];
  const rawLabel = FIELD_LABELS[field];
  if (!rawLabel) return msg;
  const label = t(rawLabel);
  if (/must be an email/.test(msg)) return t('{label} geçerli bir e-posta adresi olmalı.', { label });
  if (/longer than or equal to (\d+)/.test(msg)) {
    return t('{label} en az {n} karakter olmalı.', { label, n: msg.match(/longer than or equal to (\d+)/)![1] });
  }
  if (/shorter than or equal to (\d+)/.test(msg)) {
    return t('{label} en fazla {n} karakter olmalı.', { label, n: msg.match(/shorter than or equal to (\d+)/)![1] });
  }
  if (/must match/.test(msg)) return t('{label} biçimi hatalı.', { label });
  return t('{label} geçersiz.', { label });
}

/**
 * `authed`: istek oturum anahtarıyla gitti mi. Oturumlu istekte 401 "oturum
 * düştü" demektir ve tek tip iletiyle gösterilir; oturumsuz istekte (giriş,
 * iki adımlı doğrulama) sunucunun iletisi kalır. Türkçe ileti "hatalı" içeriyorsa
 * eskisi gibi korunur; Türkçe dışı panelde sunucu çevrilmiş ileti döndüğünde de
 * giriş hatası "oturum düştü" iletisine dönüşmez.
 */
export async function toApiError(res: Response, opts: { authed?: boolean } = {}): Promise<ApiError> {
  const fallback = FALLBACK[res.status] ?? (res.status >= 500 ? FALLBACK[500] : undefined);
  let message = fallback ? t(fallback) : t('Bir sorun oluştu. Lütfen tekrar deneyin.');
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
  const keepServer401 = /hatalı/.test(message) || (opts.authed === false && currentLanguage() !== 'tr');
  if (res.status === 401 && message !== t(FALLBACK[401]) && !keepServer401) {
    message = t(FALLBACK[401]);
  }
  const trace = res.headers?.get?.('X-Diagnostic-Id');
  if (res.status >= 500 && trace && /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(trace)) {
    message += ' ' + t('Destek no. {no}', { no: trace.slice(0, 8).toUpperCase() });
  }
  return new ApiError(res.status, message, code, details);
}

export interface ApiOptions {
  getToken: () => string | null;
  getAccountId: () => string | null;
  /** 401 alındığında (oturum düştü) çağrılır. */
  onUnauthorized?: (error: ApiError, usedToken: string) => void;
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
  /**
   * Her isteğin ortak başlıkları (tek yer): oturum, hesap ve panelin etkin
   * dili (`Accept-Language`). Sunucu iletiyi bu dilde döndürür; istemci
   * sunucunun iletisini olduğu gibi gösterir.
   */
  function baseHeaders(extra: Record<string, string> | undefined, account: boolean): { headers: Record<string, string>; token: string | null } {
    const headers: Record<string, string> = { 'Accept-Language': currentLanguage(), ...(extra ?? {}) };
    // Sürüm etiketi ortadaki nokta ve yerel harfler içerir. HTTP başlığını ASCII ile sınırla.
    const version = APP_VERSION?.replace(/[^ -~]+/g, '-').trim().slice(0, 40);
    if (version) headers['X-App-Version'] = version;
    const token = opts.getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const accountId = account ? opts.getAccountId() : null;
    if (accountId) headers['X-Account-Id'] = accountId;
    return { headers, token };
  }

  async function request<T>(method: Method, path: string, body?: unknown, init?: RequestInitExtra): Promise<T> {
    const { headers, token } = baseHeaders({ Accept: 'application/json', ...(init?.headers ?? {}) }, init?.account !== false);
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
    }
    if (!res.ok) {
      const err = await toApiError(res, { authed: !!token });
      // Yönetici oturumunun (2FA) süresi dolması kişinin oturumunu kapatmaz.
      if (res.status === 401 && token && err.code !== 'PLATFORM_SESSION_REQUIRED') opts.onUnauthorized?.(err, token);
      throw err;
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /** Dosya indirir (CSV, JSON). Ad, sunucunun Content-Disposition başlığından alınır. */
  async function download(path: string, fallbackName: string, init?: RequestInitExtra & { postBody?: unknown }): Promise<{ blob: Blob; filename: string }> {
    const { headers, token } = baseHeaders(init?.headers, init?.account !== false);
    let res: Response;
    try {
      const body = init?.postBody;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, { method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body) });
    } catch {
      throw new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
    }
    if (!res.ok) {
      const err = await toApiError(res, { authed: !!token });
      if (res.status === 401 && token && err.code !== 'PLATFORM_SESSION_REQUIRED') opts.onUnauthorized?.(err, token);
      throw err;
    }
    return { blob: await res.blob(), filename: filenameFrom(res.headers.get('Content-Disposition')) ?? fallbackName };
  }

  /** Dosya yükler (`multipart/form-data`). Başlıkta Content-Type verilmez: tarayıcı sınırı kendisi koyar. */
  async function upload<T>(path: string, form: FormData): Promise<T> {
    const { headers, token } = baseHeaders({ Accept: 'application/json' }, true);
    let res: Response;
    try {
      res = await (opts.fetchImpl ?? fetch)(`${API_BASE}${path}`, { method: 'POST', headers, body: form });
    } catch {
      throw new ApiError(0, t('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edin.'));
    }
    if (!res.ok) {
      const err = await toApiError(res, { authed: !!token });
      if (res.status === 401 && token && err.code !== 'PLATFORM_SESSION_REQUIRED') opts.onUnauthorized?.(err, token);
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
