import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createApi } from '../../api/client';
import type { AiOverview } from '../../lib/ai';
import { fakeApi } from '../../test/fakeApi';
import {
  APPROVAL, APPROVAL_2, CONVERSATION, JPEG, PDF, PNG, documentFile, documentLimit, documentOffer, documentStatus,
} from '../../test/documentFixtures';
import {
  contentType, documentLimits, pendingApproval, prepareQuestion, questionLabel, sendQuestion, verifyStatus,
} from './documentRequest';

const CHECK = 'POST /ai/file-questions';
const overview = (extra: Partial<AiOverview> = {}, entry: Partial<NonNullable<AiOverview['fileQuestion']>> = {}) => ({
  features: { assistant: true, freeText: true, document: true, invoiceRead: true, shiftExplain: false, connections: false },
  providerAvailable: true, ownKey: null,
  fileQuestion: { enabled: true, reason: null, message: null, limits: documentLimit(), ...entry }, ...extra,
}) as unknown as AiOverview;

function server(answer: unknown) {
  const fake = fakeApi({ [CHECK]: answer });
  const api = createApi({ getToken: () => 'token', getAccountId: () => 'hesap', fetchImpl: fake.fetchImpl });
  const check = (o: { file?: File; text?: string; conversation?: string | null; model?: string; active?: boolean } = {}) =>
    prepareQuestion(api, o.file ?? documentFile(PDF, 'sozlesme.pdf'), o.text ?? 'Özetle', o.conversation ?? null,
      o.model ?? 'auto', documentLimit(), () => o.active ?? true);
  return { api, calls: fake.calls, check };
}

afterEach(() => {
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('belge türü ve açılma koşulları', () => {
  it('türü ada değil ilk baytlara göre bulur, tanımadığı içeriği reddeder', () => {
    const type = (bytes: number[] | string) => contentType(Uint8Array.from(
      typeof bytes === 'string' ? [...bytes].map(c => c.charCodeAt(0)) : bytes).buffer);
    expect([type(PDF), type(PNG), type(JPEG), type('RIFF0000WEBPVP8 ')])
      .toEqual(['application/pdf', 'image/png', 'image/jpeg', 'image/webp']);
    for (const bad of ['', '<html><body>', 'RIFF0000WAVEfmt ', '\0\0\0\x18ftypheic', 'PK\x03\x04', PNG.slice(0, 7), JPEG.slice(0, 2)]) {
      expect(type(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('yalnız sunucu açıkça izin verdiğinde ve bütün koşullar sağlandığında açılır', () => {
    expect(documentLimits(overview())).toEqual(documentLimit());
    const { features } = overview();
    const closed: Record<string, AiOverview> = {
      'eski sunucu': overview({ fileQuestion: undefined }),
      'kapalı': overview({}, { enabled: false }),
      'gerekçeli': overview({}, { reason: 'ACCOUNT_READ_ONLY' }),
      'asistan kapalı': overview({ features: { ...features, assistant: false } }),
      'belge kapalı': overview({ features: { ...features, document: false } }),
      'sağlayıcı yok': overview({ providerAvailable: false }),
      'kendi anahtarı': overview({ ownKey: { label: 'Anahtar' } as unknown as AiOverview['ownKey'] }),
      'tür yok': overview({}, { limits: documentLimit({ types: [] }) }),
      'yalnız bilinmeyen tür': overview({}, { limits: documentLimit({ types: ['image/heic'] }) }),
      'geçersiz boyut': overview({}, { limits: documentLimit({ maxBytes: 0 }) }),
      'geçersiz süre': overview({}, { limits: documentLimit({ approvalTtlSec: Number.NaN }) }),
    };
    for (const [name, o] of Object.entries(closed)) expect(documentLimits(o), name).toBeNull();
    expect(documentLimits(overview({}, { limits: documentLimit({ types: ['image/heic', 'image/png'] }) }))?.types).toEqual(['image/png']);
    vi.stubGlobal('crypto', {});
    expect(documentLimits(overview()), 'güvenli bağlantı yok').toBeNull();
  });

  it('düğme yalnız izin verilen belge türlerini vadeder', () => {
    expect(questionLabel(documentLimit())).toBe('PDF veya fotoğraf hakkında sor');
    expect(questionLabel(documentLimit({ types: ['image/png'] }))).toBe('Fotoğraf hakkında sor');
    expect(questionLabel(documentLimit({ types: ['application/pdf'] }))).toBe('PDF hakkında sor');
  });
});

describe('ücretsiz tutar kontrolü', () => {
  it('dosyayı veya adını değil, yalnız özetini, gerçek türünü ve boyutunu gönderir', async () => {
    const { check, calls } = server(() => documentOffer({ model: { key: 'hizli', label: 'Hızlı' } }));
    await check({ file: documentFile(PNG, 'gizli-ad.jpg', 'image/jpeg'), text: 'Satır 1\nSatır 2', conversation: CONVERSATION, model: 'hizli' });
    const sha256 = createHash('sha256').update(Uint8Array.from(PNG)).digest('hex');
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({
      sha256, size: PNG.length, mimeType: 'image/png', text: 'Satır 1\nSatır 2', conversationId: CONVERSATION, model: 'hizli',
    });
    await server(() => documentOffer()).check().then(q => expect(q).toMatchObject({ id: APPROVAL, maxCredits: 119, available: 400, personal: null }));
  });

  it('yeni konuşmada konuşma alanını hiç göndermez, pencere kapandıysa istek atmaz', async () => {
    const { check, calls } = server(() => documentOffer());
    await expect(check({ active: false })).rejects.toThrow();
    expect(calls).toEqual([]);
    await check();
    expect(calls[0]!.body).not.toHaveProperty('conversationId');
  });

  it('eksik, tutarsız veya sınır dışı teklifi onaya sunmaz', async () => {
    const bad: Record<string, unknown>[] = [
      { maxCredits: 0 }, { maxCredits: 1.5 }, { maxCredits: '119' }, { maxCredits: undefined },
      { model: { key: 'auto', label: 'Otomatik' } }, { model: { key: 'dengeli', label: ' ' } }, { model: null },
      { balance: null }, { me: null }, { me: { used: 0, limit: -1 } },
      { approvalId: null }, { approvalId: '../baska' }, { blocked: 'CREDITS' }, { status: 'RUNNING' },
      { expiresInSec: null }, { expiresInSec: 0 }, { expiresInSec: 601 }, { expiresAt: null }, { expiresAt: 'yarın' },
    ];
    for (const extra of bad) await expect(server(() => documentOffer(extra)).check(), JSON.stringify(extra)).rejects.toThrow();
    // Kullanıcının seçtiği model yerine başka model için onay istenmez.
    await expect(server(() => documentOffer()).check({ model: 'derin' })).rejects.toThrow();
  });

  it('bakiye veya kişisel kalan azami tutara yetmiyorsa onay kimliği vermez', async () => {
    const balance = (n: number) => ({ balance: { ...documentOffer().balance, balance: n } });
    const quote = (extra: Record<string, unknown>) => server(() => documentOffer(extra)).check();
    expect(await quote({ status: 'BLOCKED', approvalId: null, expiresAt: null, expiresInSec: null, blocked: 'USER_LIMIT', message: 'Kişisel sınırınız yetmiyor.' }))
      .toMatchObject({ id: null, blocked: 'Kişisel sınırınız yetmiyor.' });
    expect(await quote(balance(118))).toMatchObject({ id: null, blocked: 'Bu işlem için yeterli krediniz yok.' });
    expect(await quote({ me: { used: 82, limit: 200 } })).toMatchObject({ id: null, personal: 118 });
    // Tam yeten tutar geçerlidir.
    expect(await quote({ ...balance(119), me: { used: 81, limit: 200 } })).toMatchObject({ id: APPROVAL, blocked: null, personal: 119 });
  });

  it('onay süresini yanıtın geldiği andan değil, isteğin çıktığı andan başlatır', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000_000 });
    const quote = await server(() => {
      const body = documentOffer({ expiresInSec: 60 });
      vi.setSystemTime(1_020_000);
      return body;
    }).check();
    expect(quote.until).toBe(1_060_000);
    await expect(server(() => {
      const body = documentOffer({ expiresInSec: 60 });
      vi.setSystemTime(Date.now() + 60_000);
      return body;
    }).check()).rejects.toThrow();
  });
});

describe('ücretli istek ve sonucu', () => {
  it('onaylanan tutarı, soruyu ve aynı dosyayı onayın adresine gönderir', async () => {
    const run = `/ai/file-questions/${APPROVAL}/run`;
    const fake = fakeApi({ ['POST ' + run]: documentStatus('DONE') });
    const api = createApi({ getToken: () => 'token', getAccountId: () => 'hesap', fetchImpl: fake.fetchImpl });
    await sendQuestion(api, documentFile(PDF, 'sozlesme.pdf'), 'Özetle', CONVERSATION, APPROVAL, 119);
    await sendQuestion(api, documentFile(PDF, 'sozlesme.pdf'), 'Özetle', null, APPROVAL, 119);
    const [first, second] = fake.find('POST', run).map(c => c.body as FormData);
    expect([first!.get('text'), first!.get('approvedCredits'), first!.get('conversationId')]).toEqual(['Özetle', '119', CONVERSATION]);
    expect(first!.getAll('file')).toHaveLength(1);
    expect(first!.get('file')).toMatchObject({ name: 'sozlesme.pdf', size: PDF.length });
    // Model onayda sabittir; istekte yeniden seçilemez.
    expect(first!.has('model')).toBe(false);
    expect(second!.has('conversationId')).toBe(false);
  });

  it('başka onayın, aşan kesintinin veya bozuk durumun sonucunu kabul etmez', () => {
    for (const s of ['QUOTED', 'RUNNING', 'DONE', 'FAILED', 'EXPIRED'] as const) {
      expect(() => verifyStatus(documentStatus(s), APPROVAL, 119), s).not.toThrow();
    }
    expect(() => verifyStatus(documentStatus('DONE', { credits: 119, conversationId: null }), APPROVAL)).not.toThrow();
    const bad = [
      documentStatus('DONE', { approvalId: APPROVAL_2 }), documentStatus('DONE', { credits: 120 }), documentStatus('DONE', { credits: -1 }),
      documentStatus('DONE', { credits: 1.5 }), documentStatus('FAILED', { credits: 1 }), documentStatus('EXPIRED', { credits: 1 }),
      documentStatus('DONE', { maxCredits: 118 }), documentStatus('DONE', { conversationId: 'chat' }),
      documentStatus('RUNNING', { expiresInSec: -1 }), documentStatus('BITTI' as 'DONE', { credits: 0 }), undefined,
    ];
    for (const s of bad) expect(() => verifyStatus(s!, APPROVAL, 119), JSON.stringify(s)).toThrow();
  });

  it('bekleyen onayı yalnız geçerli kimlikse okur, depolama kapalıysa çökmez', () => {
    expect(pendingApproval('k')).toBeNull();
    sessionStorage.setItem('k', '../../me');
    expect(pendingApproval('k')).toBeNull();
    sessionStorage.setItem('k', APPROVAL);
    expect(pendingApproval('k')).toBe(APPROVAL);
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('kapalı'); });
    expect(pendingApproval('k')).toBeNull();
  });
});
