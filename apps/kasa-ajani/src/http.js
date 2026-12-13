// Panele istek: zaman aşımı, ağ hatasında sınırlı yeniden deneme.

export class SendError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, retryable?: boolean, body?: unknown }} o
   */
  constructor(message, o = {}) {
    super(message);
    this.status = o.status ?? 0;
    this.code = o.code ?? (o.status ? `HTTP_${o.status}` : 'NETWORK');
    this.retryable = o.retryable ?? true;
    this.body = o.body;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * İstek gönderir. 2xx: gövdeyi döner. Diğer durumlar SendError fırlatır:
 * ağ hatası ve 5xx `retryable`, 4xx değil (429 hariç).
 */
export async function call(cfg, method, path, body, opts = {}) {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const attempts = opts.attempts ?? 3;
  const timeoutMs = opts.timeoutMs ?? 30_000;
  let last;
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(opts.backoffMs ?? Math.min(30_000, 1000 * 2 ** i));
    try {
      const res = await fetchImpl(`${cfg.sunucu}${path}`, {
        method,
        headers: { Authorization: `Bearer ${cfg.anahtar}`, 'Content-Type': 'application/json', 'User-Agent': 'kasa-ajani' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { message: text.slice(0, 300) };
      }
      if (res.ok) return data;
      const message = Array.isArray(data?.message) ? data.message.join('; ') : (data?.message ?? `Sunucu ${res.status} döndü.`);
      const retryable = res.status >= 500 || res.status === 429;
      last = new SendError(String(message), { status: res.status, code: data?.code ?? (res.status === 429 ? 'RATE_LIMIT' : res.status >= 500 ? 'SERVER_ERROR' : `HTTP_${res.status}`), retryable, body: data });
      if (!retryable) throw last;
    } catch (e) {
      if (e instanceof SendError && !e.retryable) throw e;
      last = e instanceof SendError ? e : new SendError(`Panele ulaşılamadı: ${e.message}`, { code: 'NETWORK' });
    }
  }
  throw last;
}
