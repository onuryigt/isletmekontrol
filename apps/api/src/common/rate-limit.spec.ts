import { MemoryRateLimiter, rateLimiterFromEnv, NoopRateLimiter, ruleKey } from './rate-limit';

describe('istek sınırı', () => {
  it('pencere içinde sınırı aşınca durdurur, pencere bitince sıfırlar', () => {
    const l = new MemoryRateLimiter();
    for (let i = 0; i < 3; i++) expect(l.hit('k', 3, 60_000, 1000).allowed).toBe(true);
    expect(l.hit('k', 3, 60_000, 2000)).toEqual({ allowed: false, retryAfterSec: 59 });
    expect(l.hit('baska', 3, 60_000, 2000).allowed).toBe(true);
    expect(l.hit('k', 3, 60_000, 61_001).allowed).toBe(true);
  });

  it('anahtar IP, e-posta özeti ve kullanıcıdan oluşur; eksik parça varsa kural atlanır', () => {
    const rule = { name: 'login', limit: 1, windowSec: 1, by: ['ip', 'email'] as ('ip' | 'email')[] };
    const a = ruleKey(rule, { ip: '1.2.3.4', body: { email: ' Ali@Ornek.Test ' } });
    const b = ruleKey(rule, { ip: '1.2.3.4', body: { email: 'ali@ornek.test' } });
    expect(a).toBe(b);
    expect(a).not.toContain('ali@');
    expect(ruleKey(rule, { ip: '1.2.3.4', body: {} })).toBeNull();
    expect(ruleKey({ name: 'x', limit: 1, windowSec: 1, by: ['user'] }, { ip: '1' })).toBeNull();
    expect(ruleKey({ name: 'x', limit: 1, windowSec: 1, by: ['user'] }, { ip: '1', userId: 'u1' })).toBe('x|u:u1');
  });

  it('telefon anahtarı numaranın farklı yazımlarında aynıdır ve numarayı içermez', () => {
    const rule = { name: 'p', limit: 1, windowSec: 1, by: ['ip', 'phone'] as ('ip' | 'phone')[] };
    const a = ruleKey(rule, { ip: '1', body: { phone: '0532 123 45 67' } });
    expect(a).toBe(ruleKey(rule, { ip: '1', body: { phone: '+90 532 123 45 67' } }));
    expect(a).not.toContain('5321234567');
    expect(ruleKey(rule, { ip: '1', body: {} })).toBeNull();
  });

  it('ortam değişkeniyle kapatılabilir', () => {
    expect(rateLimiterFromEnv({ RATE_LIMIT_ENABLED: 'false' })).toBeInstanceOf(NoopRateLimiter);
    expect(rateLimiterFromEnv({})).toBeInstanceOf(MemoryRateLimiter);
  });
});
