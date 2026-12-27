import type { Api } from '../../api/client';
import { t } from '../../i18n';
import type { AiBalance, AiOverview } from '../../lib/ai';

export type DocumentLimits = NonNullable<AiOverview['fileQuestion']>['limits'];
type Offer = {
  approvalId: string | null;
  status: 'QUOTED' | 'BLOCKED';
  maxCredits: number;
  model: { key: string; label: string };
  expiresAt: string | null;
  expiresInSec: number | null;
  balance: AiBalance;
  me: AiOverview['me'];
  blocked: 'CREDITS' | 'USER_LIMIT' | null;
  message: string | null;
};

export type DocumentQuote = {
  id: string | null;
  until: number;
  model: string;
  maxCredits: number;
  available: number;
  personal: number | null;
  blocked: string | null;
};

export type DocumentStatus = {
  approvalId: string;
  status: 'QUOTED' | 'RUNNING' | 'DONE' | 'FAILED' | 'EXPIRED';
  maxCredits: number;
  credits: number;
  conversationId: string | null;
  expiresInSec: number;
};

const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const validId = (id: unknown): id is string =>
  typeof id === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id);

export function documentLimits(o: AiOverview) {
  const entry = o.fileQuestion;
  const d = entry?.limits;
  if (!o.features.assistant || !o.features.document || !o.providerAvailable || o.ownKey || entry?.enabled !== true
      || entry.reason !== null || !d || !globalThis.crypto?.subtle || !Array.isArray(d.types)
      || ![d.maxBytes, d.pdfMaxPages, d.imageMaxPixels, d.imageMinSide, d.questionMaxChars, d.approvalTtlSec].every(positive)) return null;
  const types = d.types.filter(type => ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(type));
  return types.length ? { ...d, types } : null;
}

export function questionLabel(limits: DocumentLimits) {
  if (!limits.types.includes('application/pdf')) return t('Fotoğraf hakkında sor');
  return limits.types.length === 1 ? t('PDF hakkında sor') : t('PDF veya fotoğraf hakkında sor');
}

// The browser's MIME and filename are hints only. The server validates the full file.
export function contentType(data: ArrayBuffer) {
  const bytes = new Uint8Array(data, 0, Math.min(data.byteLength, 12));
  const starts = (...prefix: number[]) => prefix.every((b, i) => b === bytes[i]);
  if (starts(255, 216, 255)) return 'image/jpeg';
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png';
  const header = String.fromCharCode(...bytes);
  if (header.startsWith('RIFF') && header.slice(8) === 'WEBP') return 'image/webp';
  if (header.startsWith('%PDF-')) return 'application/pdf';
  return null;
}

export async function prepareQuestion(api: Api, file: File, text: string, conversationId: string | null,
    model: string, limits: DocumentLimits, active: () => boolean): Promise<DocumentQuote> {
  const data = await file.arrayBuffer();
  const mimeType = contentType(data);
  if (!mimeType || !limits.types.includes(mimeType)) throw new TypeError();
  const hash = await crypto.subtle.digest('SHA-256', data);
  const sha256 = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
  if (!active()) throw new Error();
  const start = Date.now();
  const q = await api.post<Offer>('/ai/file-questions', {
    sha256, size: file.size, mimeType, text, ...(conversationId ? { conversationId } : {}), model,
  });
  const available = q.balance?.balance;
  if (!positive(q.maxCredits) || !Number.isSafeInteger(available) || available < 0
      || !q.me || !Number.isSafeInteger(q.me.used) || q.me.used < 0
      || (q.me.limit !== null && (!Number.isSafeInteger(q.me.limit) || q.me.limit < 0))
      || !q.model?.key || q.model.key === 'auto' || (model !== 'auto' && q.model.key !== model)
      || typeof q.model.label !== 'string' || !q.model.label.trim()) throw new Error();
  const personal = q.me.limit === null ? null : Math.max(0, q.me.limit - q.me.used);
  const base = { available, personal, model: q.model.label, maxCredits: q.maxCredits };
  if (q.status === 'BLOCKED' || Math.min(available, personal ?? available) < q.maxCredits) {
    return { ...base, id: null, until: 0, blocked: q.message || t('Bu işlem için yeterli krediniz yok.') };
  }
  const ttl = q.expiresInSec;
  if (q.status !== 'QUOTED' || q.blocked !== null || !validId(q.approvalId)
      || !ttl || !positive(ttl) || ttl > limits.approvalTtlSec || start + ttl * 1000 <= Date.now()
      || !q.expiresAt || !Number.isFinite(Date.parse(q.expiresAt))) throw new Error();
  return { ...base, id: q.approvalId, until: start + ttl * 1000, blocked: null };
}

const path = (id: string) => '/ai/file-questions/' + encodeURIComponent(id);
export async function sendQuestion(api: Api, file: File, text: string, conversationId: string | null, id: string, maxCredits: number) {
  const form = new FormData();
  form.append('text', text);
  form.append('approvedCredits', String(maxCredits));
  if (conversationId) form.append('conversationId', conversationId);
  const fileName = file.name.split(/[\\/]/).pop()?.trim().slice(0, 120);
  if (fileName) form.append('fileName', fileName);
  form.append('file', file);
  return api.upload<DocumentStatus>(path(id) + '/run', form);
}

export async function readStatus(api: Api, id: string) {
  return api.get<DocumentStatus>(path(id));
}

export function verifyStatus(result: DocumentStatus, id: string, maxCredits?: number) {
  if (result?.approvalId !== id || !positive(result.maxCredits) || (maxCredits !== undefined && result.maxCredits !== maxCredits)
      || !Number.isSafeInteger(result.credits) || result.credits < 0 || result.credits > result.maxCredits
      || (result.status !== 'DONE' && result.credits !== 0)
      || (result.conversationId !== null && !validId(result.conversationId))
      || !Number.isSafeInteger(result.expiresInSec) || result.expiresInSec < 0
      || !['DONE', 'QUOTED', 'RUNNING', 'FAILED', 'EXPIRED'].includes(result.status)) throw new Error();
}

export function pendingApproval(key: string) {
  try {
    const id = sessionStorage.getItem(key);
    return validId(id) ? id : null;
  } catch { return null; }
}
