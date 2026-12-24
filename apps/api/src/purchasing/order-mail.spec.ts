import { MailProviderError } from '../mail/providers';
import { classifyMailError, mailStatus, STALE_SENDING_MS, withTimeout } from './order-mail';

describe('sipariş postası', () => {
  it('gitmediği kesin olan hata ile sonucu bilinmeyen hatayı ayırır', () => {
    expect(classifyMailError(new MailProviderError('X', 422))).toBe('REJECTED');
    expect(classifyMailError(new MailProviderError('X', 502))).toBe('NO_ANSWER');
    expect(classifyMailError(Object.assign(new Error(), { code: 'EENVELOPE', responseCode: 550 }))).toBe('REJECTED');
    expect(classifyMailError(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))).toBe('UNREACHABLE');
    expect(classifyMailError(Object.assign(new Error(), { code: 'ETIMEDOUT' }))).toBe('NO_ANSWER');
    expect(classifyMailError(new Error('?'))).toBe('NO_ANSWER');
  });

  it('yarıda kalan gönderim süresi dolunca belirsiz sayılır', () => {
    const now = new Date('2027-03-01T12:00:00Z');
    const m = (ago: number, status = 'SENDING') => mailStatus({ status, createdAt: new Date(now.getTime() - ago) }, now);
    expect([m(1000), m(STALE_SENDING_MS + 1), m(STALE_SENDING_MS + 1, 'SENT')]).toEqual(['SENDING', 'UNKNOWN', 'SENT']);
  });

  it('yanıt vermeyen gönderim beklenmez', async () => {
    await expect(withTimeout(new Promise(() => undefined), 5)).rejects.toThrow('süresi doldu');
    await expect(withTimeout(Promise.resolve(1), 5000)).resolves.toBe(1);
  });
});
