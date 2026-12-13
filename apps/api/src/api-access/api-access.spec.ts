import { apiKeyStatus, reasonLabel } from './api-access.service';
import { apiRateLimitPerMinute, DATA_API_KEY_PREFIX, newDataApiKey, usageDay } from './api-key.guard';

describe("veri API'si yardımcıları (52. aşama)", () => {
  it('anahtar biçimi ve durumu', () => {
    const k = newDataApiKey();
    expect(k.startsWith(DATA_API_KEY_PREFIX)).toBe(true);
    expect(k.length).toBeGreaterThan(40);
    expect(newDataApiKey()).not.toBe(k);
    const now = new Date('2026-12-01T12:00:00Z');
    expect(apiKeyStatus({ revokedAt: null, expiresAt: null }, now)).toBe('ACTIVE');
    expect(apiKeyStatus({ revokedAt: null, expiresAt: new Date('2026-12-01T11:00:00Z') }, now)).toBe('EXPIRED');
    expect(apiKeyStatus({ revokedAt: now, expiresAt: null }, now)).toBe('REVOKED');
  });

  it('günlük sayaç İstanbul gününe yazılır', () => {
    expect(usageDay(new Date('2026-12-01T22:30:00Z'))).toBe('2026-12-02');
    expect(usageDay(new Date('2026-12-01T20:30:00Z'))).toBe('2026-12-01');
  });

  it('istek sınırı ortamdan okunur; 0 kapatır', () => {
    expect(apiRateLimitPerMinute({})).toBe(120);
    expect(apiRateLimitPerMinute({ API_RATE_LIMIT_PER_MIN: '30' })).toBe(30);
    expect(apiRateLimitPerMinute({ API_RATE_LIMIT_PER_MIN: '0' })).toBe(0);
    expect(apiRateLimitPerMinute({ API_RATE_LIMIT_PER_MIN: 'abc' })).toBe(120);
  });

  it('ret nedenleri Türkçe adla gösterilir', () => {
    expect(reasonLabel('RATE_LIMIT')).toBe('İstek sınırı aşıldı');
    expect(reasonLabel('MAPPING_MISSING')).toBeTruthy();
    expect(reasonLabel('XYZ')).toBe('XYZ');
    expect(reasonLabel(null)).toBe('');
  });
});
