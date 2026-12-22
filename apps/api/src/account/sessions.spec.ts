import { sessionMaxSeconds, tokenTtlSeconds } from './sessions.service';

describe('oturum süreleri', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('kesin sınır verilmezse, boşsa ya da geçersizse 12 saat', () => {
    delete process.env.JWT_TTL_SECONDS;
    delete process.env.SESSION_MAX_SECONDS;
    expect(tokenTtlSeconds()).toBe(3600);
    expect(sessionMaxSeconds()).toBe(43_200);
    for (const bad of ['', '0', '-5', 'abc', 'Infinity']) {
      process.env.SESSION_MAX_SECONDS = bad;
      expect(sessionMaxSeconds()).toBe(43_200);
    }
  });

  it('ayarlanır ama jeton ömründen kısa olamaz', () => {
    process.env.JWT_TTL_SECONDS = '3600';
    process.env.SESSION_MAX_SECONDS = '28800';
    expect(sessionMaxSeconds()).toBe(28_800);
    process.env.SESSION_MAX_SECONDS = '60';
    expect(sessionMaxSeconds()).toBe(3600);
    // Uçtan uca web denemesi 24 saatlik jeton kullanır.
    process.env.JWT_TTL_SECONDS = '86400';
    delete process.env.SESSION_MAX_SECONDS;
    expect(sessionMaxSeconds()).toBe(86_400);
  });
});
