import type { DocumentLimits, DocumentStatus } from '../components/assistant/documentRequest';

/** Belge sorusu testlerinin ortak örnekleri: dosya, sınırlar, ücretsiz kontrol ve durum yanıtları. */
export const APPROVAL = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const APPROVAL_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const CONVERSATION = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

export const PDF = [...'%PDF-1.7 örnek'].map(c => c.charCodeAt(0) & 255);
export const PNG = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13];
export const JPEG = [255, 216, 255, 224, 0, 16];

/** jsdom dosyası baytlarını okutmaz; tarayıcı sözleşmesini tamamla. */
export function documentFile(bytes: number[], name: string, type = '') {
  const data = Uint8Array.from(bytes);
  const file = new File([data], name, { type });
  Object.defineProperty(file, 'arrayBuffer', { value: async () => data.slice().buffer });
  Object.defineProperty(file, 'slice', {
    configurable: true,
    value: (from: number, to: number) => ({ arrayBuffer: async () => data.slice(from, to).buffer }),
  });
  return file;
}

export const documentLimit = (extra: Partial<DocumentLimits> = {}): DocumentLimits => ({
  types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], maxBytes: 8_388_608, pdfMaxPages: 5,
  imageMaxPixels: 50_000_000, imageMinSide: 32, questionMaxChars: 2000, approvalTtlSec: 600, ...extra,
});

export const documentOffer = (extra: Record<string, unknown> = {}) => ({
  approvalId: APPROVAL, status: 'QUOTED', maxCredits: 119, model: { key: 'dengeli', label: 'Dengeli Model' },
  expiresAt: new Date(Date.now() + 600_000).toISOString(), expiresInSec: 600,
  balance: { period: '2026-12', balance: 400, monthly: { granted: 500, used: 100, remaining: 400 }, extra: 0, low: false, exhausted: false },
  me: { used: 0, limit: null }, blocked: null, message: null, ...extra,
});

export const documentStatus = (status: DocumentStatus['status'], extra: Partial<DocumentStatus> = {}): DocumentStatus => ({
  approvalId: APPROVAL, status, maxCredits: 119, credits: status === 'DONE' ? 42 : 0,
  conversationId: status === 'DONE' ? CONVERSATION : null,
  expiresInSec: status === 'QUOTED' || status === 'RUNNING' ? 300 : 0, ...extra,
});
