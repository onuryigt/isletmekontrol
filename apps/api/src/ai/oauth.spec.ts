import { createHash } from 'node:crypto';

import { cleanClientName, isChallenge, issueClientId, issueCode, oauthKey, pkceMatches, readClientId, readCode, redirectUriError, withParams } from './oauth';
import { cleanTaskOrder, EFFORT, mergeTaskOrder, orderFor } from './ai.service';

const key = oauthKey({ JWT_SECRET: 'deneme-gizli' } as NodeJS.ProcessEnv);
const other = oauthKey({ JWT_SECRET: 'baska-gizli' } as NodeJS.ProcessEnv);
const verifier = 'a'.repeat(43) + '-._~b';
const challenge = createHash('sha256').update(verifier).digest('base64url');

describe('OAuth yardımcıları', () => {
  it('gizli yoksa anahtar üretilmez', () => {
    expect(() => oauthKey({} as NodeJS.ProcessEnv)).toThrow();
  });

  it('dönüş adresi: https ya da yerel http; parça ve kullanıcı bilgisi yok', () => {
    expect(redirectUriError('https://asistan.example/connector/cb')).toBeNull();
    expect(redirectUriError('http://localhost:3000/cb')).toBeNull();
    expect(redirectUriError('http://example.com/cb')).toMatch(/https/);
    expect(redirectUriError('https://a.com/cb#x')).toMatch(/parça/);
    expect(redirectUriError('https://u:p@a.com/cb')).toMatch(/kullanıcı/);
    expect(redirectUriError('javascript:alert(1)')).not.toBeNull();
    expect(redirectUriError(42)).not.toBeNull();
  });

  it('istemci adı temizlenir ve kısaltılır', () => {
    expect(cleanClientName('  <b>Asistan</b>\n ')).toBe('bAsistan/b');
    expect(cleanClientName('')).toBe('Adsız asistan');
    expect(cleanClientName('x'.repeat(200))).toHaveLength(80);
  });

  it('istemci kimliği imzalıdır; değiştirilen ya da başka anahtarla imzalanan reddedilir', () => {
    const id = issueClientId(key, { name: 'Asistan', redirectUris: ['https://asistan.example/cb'], issuedAt: 1 });
    expect(readClientId(key, id)).toEqual({ name: 'Asistan', redirectUris: ['https://asistan.example/cb'], issuedAt: 1 });
    expect(readClientId(other, id)).toBeNull();
    const [body, sig] = id.slice(4).split('.');
    const forged = Buffer.from(JSON.stringify({ n: 'Asistan', r: ['https://kotu.example/cb'], t: 1 })).toString('base64url');
    expect(readClientId(key, `ikc_${forged}.${sig}`)).toBeNull();
    expect(readClientId(key, `ikc_${body}.`)).toBeNull();
    expect(readClientId(key, 'baska')).toBeNull();
  });

  it('kod: süre, istemci ve dönüş adresiyle bağlı', () => {
    const clientId = issueClientId(key, { name: 'C', redirectUris: ['https://a.com/cb'], issuedAt: 1 });
    const code = issueCode(key, { connectionId: 'c1', accountId: 'a1', clientId, redirectUri: 'https://a.com/cb', codeChallenge: challenge, expiresAt: 1000 });
    expect(readCode(key, code, clientId, 'https://a.com/cb', 999)).toEqual({ ok: true, connectionId: 'c1', accountId: 'a1', codeChallenge: challenge });
    expect(readCode(key, code, clientId, 'https://a.com/cb', 1000)).toMatchObject({ ok: false, reason: expect.stringContaining('süresi') });
    expect(readCode(key, code, 'ikc_baska', 'https://a.com/cb', 1)).toMatchObject({ ok: false });
    expect(readCode(key, code, clientId, 'https://a.com/diger', 1)).toMatchObject({ ok: false });
    expect(readCode(other, code, clientId, 'https://a.com/cb', 1)).toMatchObject({ ok: false });
  });

  it('PKCE S256', () => {
    expect(isChallenge(challenge)).toBe(true);
    expect(isChallenge('kisa')).toBe(false);
    expect(pkceMatches(verifier, challenge)).toBe(true);
    expect(pkceMatches('b'.repeat(43), challenge)).toBe(false);
    expect(pkceMatches('kisa', challenge)).toBe(false);
  });

  it('dönüş adresine parametre eklenir, var olan korunur', () => {
    expect(withParams('https://a.com/cb?x=1', { code: 'k', state: undefined })).toBe('https://a.com/cb?x=1&code=k');
  });
});

describe('görev başına model ve çaba', () => {
  it('tanımsız görev genel sırayı izler; bilinmeyen veri yok sayılır', () => {
    const s = { modelOrder: ['a', 'b'], taskModelOrder: cleanTaskOrder({ INVOICE_READ: ['b'], BASKA: ['x'], SHIFT_EXPLAIN: [1] }) };
    expect(s.taskModelOrder).toEqual({ INVOICE_READ: ['b'] });
    expect(orderFor(s, 'INVOICE_READ')).toEqual(['b']);
    expect(orderFor(s, 'ASSISTANT')).toEqual(['a', 'b']);
    expect(cleanTaskOrder(null)).toEqual({});
  });

  it('güncelleme: boş dizi siler, gönderilmeyen kalır', () => {
    expect(mergeTaskOrder({ ASSISTANT: ['a'], INVOICE_READ: ['b'] }, { INVOICE_READ: [] }, {})).toEqual({ ASSISTANT: ['a'] });
    expect(mergeTaskOrder({}, { SHIFT_EXPLAIN: ['c'] }, { SHIFT_EXPLAIN: ['c'] })).toEqual({ SHIFT_EXPLAIN: ['c'] });
  });

  it('çaba: kısa yanıt sınırı ayrıntılıdan düşük, dengeli yönerge eklemez', () => {
    expect(EFFORT.low.maxOutputTokens).toBeLessThan(EFFORT.high.maxOutputTokens);
    expect(EFFORT.medium.hint).toBe('');
  });
});
