import type { Api } from '../../api/client';
import type { AiEffort, AiOverview, AskResponse } from '../../lib/ai';

export type DocumentChoice = { model?: string; effort?: AiEffort };
export type DocumentLimits = { maxBytes: number; maxPages: number; maxTextLength: number; accept: string };
export type DocumentQuote = { id: string; maxCredits: number; available: number; recipient: string; until: number };
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const formats = new Map([
  ['application/pdf', /\.pdf$/i], ['image/jpeg', /\.jpe?g$/i],
  ['image/png', /\.png$/i], ['image/webp', /\.webp$/i],
]);

export function documentLimits(o: AiOverview): DocumentLimits | null {
  const d = o.documentQuestions;
  if (!o.features.assistant || !o.features.document || !o.providerAvailable || o.ownKey || d?.protocol !== 'credit-consent-v1' || d.enabled !== true
      || !positive(d.maxBytes) || !positive(d.maxPages) || !positive(d.maxTextLength)
      || !Array.isArray(d.mimeTypes) || !globalThis.crypto?.subtle) return null;
  const accept = d.mimeTypes.filter(type => formats.has(type)).join(',');
  return accept ? { maxBytes: d.maxBytes, maxPages: d.maxPages, maxTextLength: d.maxTextLength, accept } : null;
}

export function validFile(file: File, limits: DocumentLimits) {
  return file.size > 0 && file.size <= limits.maxBytes && limits.accept.split(',').some(
    type => (!file.type || file.type === type) && formats.get(type)?.test(file.name));
}

async function fingerprint(data: ArrayBuffer) {
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function prepareQuestion(api: Api, file: File, text: string, conversationId: string | null, choice: DocumentChoice, active: () => boolean): Promise<DocumentQuote> {
  const fileHash = await fingerprint(await file.arrayBuffer());
  const textHash = await fingerprint(new TextEncoder().encode(text).buffer);
  if (!active()) throw new Error();
  const q = await api.post<Omit<DocumentQuote, 'until'> & { expiresAt: string }>('/ai/document-quote', {
    fileHash, textHash, size: file.size, type: file.type, ...choice, ...(conversationId ? { conversationId } : {}),
  });
  const until = typeof q.expiresAt === 'string' ? Date.parse(q.expiresAt) : NaN;
  if (!positive(q.maxCredits) || !Number.isSafeInteger(q.available) || q.available < 0 ||
      typeof q.id !== 'string' || !q.id.trim() || typeof q.recipient !== 'string' || !q.recipient.trim() ||
      !Number.isFinite(until) || until <= Date.now()) throw new Error();
  return { ...q, until };
}

export async function sendQuestion(api: Api, file: File, text: string, conversationId: string | null, quote: DocumentQuote) {
  const form = new FormData();
  form.append('quoteId', quote.id);
  form.append('consent', 'true');
  form.append('maxCredits', String(quote.maxCredits));
  form.append('text', text);
  if (conversationId) form.append('conversationId', conversationId);
  form.append('file', file);
  const answer = await api.upload<AskResponse>('/ai/document-ask', form);
  if (!answer?.conversation?.id || (conversationId && answer.conversation.id !== conversationId)
      || !Array.isArray(answer.messages) || !answer.messages.length
      || !Number.isSafeInteger(answer.credits) || answer.credits < 0 || answer.credits > quote.maxCredits) throw new Error();
  return answer;
}
