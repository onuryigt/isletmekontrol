/** Sipariş postasının durumu: veritabanından ve gönderim servisinden bağımsız kurallar. */
import { MailProviderError } from '../mail/providers';

export type OrderMailStatus = 'SENDING' | 'SENT' | 'FAILED' | 'UNKNOWN';
/** REJECTED: servis kabul etmedi. UNREACHABLE: servise bağlanılamadı. NO_ANSWER: yanıt gelmedi, posta gitmiş olabilir. PREPARE: belge hazırlanamadı. */
export type OrderMailError = 'REJECTED' | 'UNREACHABLE' | 'NO_ANSWER' | 'PREPARE';

/** Gönderim bu sürede biter; bitmezse sonuç belirsiz sayılır. */
export const SEND_TIMEOUT_MS = 60_000;
/** Bu kadar süredir "gönderiliyor" duran kayıt, yarıda kalmış gönderimdir (sunucu kapanmış olabilir). */
export const STALE_SENDING_MS = 10 * 60_000;

export function mailStatus(m: { status: string; createdAt: Date }, now = new Date()): OrderMailStatus {
  return m.status === 'SENDING' && now.getTime() - m.createdAt.getTime() > STALE_SENDING_MS ? 'UNKNOWN' : (m.status as OrderMailStatus);
}

const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EDNS', 'EHOSTUNREACH', 'ENETUNREACH']);
/** SMTP kitaplığı bağlanma hatasının kodunu kendi koduyla değiştirir; hangi adımda kaldığı burada yazar. */
const CONNECT_STEPS = new Set(['connect', 'getaddrinfo']);
const REFUSED = new Set(['EAUTH', 'EENVELOPE', 'EMESSAGE']);

/** Hatanın anlamı. Postanın gitmediği kesin değilse NO_ANSWER: kendiliğinden yeniden gönderilmez. */
export function classifyMailError(e: unknown): OrderMailError {
  if (e instanceof MailProviderError) return e.status < 500 ? 'REJECTED' : 'NO_ANSWER';
  const err = e as { code?: unknown; responseCode?: unknown; syscall?: unknown; cause?: { code?: unknown } } | null;
  const codes = [err?.code, err?.cause?.code].filter((c): c is string => typeof c === 'string');
  if (codes.some((c) => REFUSED.has(c)) || typeof err?.responseCode === 'number') return 'REJECTED';
  if (codes.some((c) => NOT_CONNECTED.has(c)) || CONNECT_STEPS.has(err?.syscall as string)) return 'UNREACHABLE';
  return 'NO_ANSWER';
}

/** Süresi dolan gönderim beklenmez; sonradan gelen hatası da yakalanmış olur. */
export async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Gönderim süresi doldu')), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}
