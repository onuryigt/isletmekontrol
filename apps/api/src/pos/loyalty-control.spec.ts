import { campaignReady, detectFlags, emailToken, readEmailToken } from './loyalty-control';

process.env.JWT_SECRET ??= 'test-secret-test-secret-test-secret-1234';

const at = (iso: string) => new Date(iso);
const row = (id: string, kind: string, iso: string, points = 1, memberId = 'm1') => ({ id, memberId, kind, points, createdAt: at(iso) });

describe('sadakat uyarı kuralları', () => {
  it('bir saat içinde üç harcamayı ve aynı gün dört kazanımı yakalar', () => {
    const flags = detectFlags([
      row('a', 'REDEEM', '2026-12-10T09:00:00Z'), row('b', 'REDEEM', '2026-12-10T09:20:00Z'), row('c', 'REDEEM', '2026-12-10T09:55:00Z'),
      row('d', 'EARN', '2026-12-11T08:00:00Z'), row('e', 'EARN', '2026-12-11T09:00:00Z'), row('f', 'EARN', '2026-12-11T10:00:00Z'), row('g', 'EARN', '2026-12-11T11:00:00Z'),
    ], [], 1000);
    expect(flags.map((f) => [f.rule, f.windowKey, f.count])).toEqual(expect.arrayContaining([['RAPID_REDEEM', '2026-12-10', 3], ['MANY_EARN', '2026-12-11', 4]]));
    expect(flags.some((f) => f.rule === 'NIGHT')).toBe(false);
  });

  it('dağınık harcamada uyarı vermez; gece işlemini İstanbul saatine göre bulur', () => {
    const flags = detectFlags([
      row('a', 'REDEEM', '2026-12-10T06:00:00Z'), row('b', 'REDEEM', '2026-12-10T08:00:00Z'), row('c', 'REDEEM', '2026-12-10T10:00:00Z'),
      // 23:30 UTC = 02:30 İstanbul (ertesi gün).
      row('n', 'EARN', '2026-12-10T23:30:00Z'),
    ], [], 1000);
    expect(flags.map((f) => f.rule)).toEqual(['NIGHT']);
    expect(flags[0].windowKey).toBe('2026-12-11');
  });

  it('eşik üstü düzeltmeyi ve aynı gün üç reddedilen kullanımı işaretler', () => {
    const flags = detectFlags([row('x', 'ADJUST', '2026-12-10T10:00:00Z', -1500), row('y', 'ADJUST', '2026-12-10T11:00:00Z', 200)],
      [0, 1, 2].map((i) => ({ memberId: 'm2', createdAt: at(`2026-12-12T1${i}:00:00Z`) })), 1000);
    expect(flags.find((f) => f.rule === 'BIG_ADJUST')).toMatchObject({ windowKey: 'x' });
    expect(flags.filter((f) => f.rule === 'BIG_ADJUST')).toHaveLength(1);
    expect(flags.find((f) => f.rule === 'REJECTED')).toMatchObject({ memberId: 'm2', count: 3, windowKey: '2026-12-12' });
  });
});

describe('e-posta doğrulama jetonu', () => {
  it('imzalı jetonu okur, değiştirilmiş ya da süresi dolmuş jetonu reddeder', () => {
    const now = Date.parse('2026-12-01T00:00:00Z');
    const t = emailToken('acc', 'mem', 'Uye@Ornek.com', now);
    expect(readEmailToken(t, now)).toMatchObject({ accountId: 'acc', memberId: 'mem' });
    expect(() => readEmailToken(t.replace('mem', 'baska'), now)).toThrow();
    expect(() => readEmailToken(t, now + 8 * 86_400_000)).toThrow();
    expect(() => readEmailToken('bozuk', now)).toThrow();
  });

  it('kampanya hazırlığı: doğrulama zorunluysa doğrulanmamış adres sayılmaz', () => {
    expect(campaignReady({ consentAt: new Date(), verifiedAt: null }, false)).toBe(true);
    expect(campaignReady({ consentAt: new Date(), verifiedAt: null }, true)).toBe(false);
    expect(campaignReady({ consentAt: new Date(), verifiedAt: new Date() }, true)).toBe(true);
    expect(campaignReady({ consentAt: null, verifiedAt: new Date() }, false)).toBe(false);
  });
});
