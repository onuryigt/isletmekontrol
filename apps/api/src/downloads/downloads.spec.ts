import { contentDisposition, magicMatches, safeFileName, signDownloadLink, skuAllowed, verifyDownloadLink } from './downloads';

describe('indirme merkezi yardımcıları', () => {
  const key = Buffer.alloc(32, 7);
  const ids = { releaseId: '11111111-1111-4111-8111-111111111111', accountId: '22222222-2222-4222-8222-222222222222', userId: '33333333-3333-4333-8333-333333333333' };

  it('dosya adından yol ve tehlikeli karakterleri atar, uzantıyı denetler', () => {
    expect(safeFileName('../../Kasa Kurulum.zip')).toEqual({ name: 'Kasa-Kurulum.zip', ext: 'zip' });
    expect(safeFileName('C:\\x\\app"; rm.apk')).toEqual({ name: 'app-rm.apk', ext: 'apk' });
    expect(safeFileName('kurulum.sh')).toBeNull();
    expect(safeFileName('.zip')).toBeNull();
  });

  it('içerik uzantıyla uyuşmalı', () => {
    expect(magicMatches('zip', Buffer.from([0x50, 0x4b, 3, 4]))).toBe(true);
    expect(magicMatches('apk', Buffer.from('MZ'))).toBe(false);
    expect(magicMatches('exe', Buffer.from('MZ'))).toBe(true);
  });

  it('indirme başlığı ASCII yedek ad taşır', () => {
    expect(contentDisposition('Kasa-ü.zip')).toBe(`attachment; filename="Kasa-u.zip"; filename*=UTF-8''Kasa-%C3%BC.zip`);
  });

  it('gereken ürünün bütün modülleri açık olmalı', () => {
    expect(skuAllowed(null, () => false)).toBe(true);
    expect(skuAllowed('BONUS', (m) => m === 'BONUS')).toBe(true);
    expect(skuAllowed('ANDROID_CALLER_ID', (m) => m === 'POS')).toBe(false);
    expect(skuAllowed('YOK', () => true)).toBe(false);
  });

  it('bağlantı imzalı, kişiye bağlı ve süreli', () => {
    const now = Date.UTC(2026, 11, 20);
    const token = signDownloadLink(key, { ...ids, exp: now / 1000 + 60 });
    expect(verifyDownloadLink(key, token, now)).toEqual({ ok: true, claims: { ...ids, exp: now / 1000 + 60 } });
    expect(verifyDownloadLink(key, token, now + 61_000)).toEqual({ ok: false, reason: 'EXPIRED' });
    expect(verifyDownloadLink(Buffer.alloc(32, 8), token, now)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(verifyDownloadLink(key, token.replace(ids.userId, ids.accountId), now)).toEqual({ ok: false, reason: 'BAD_SIGNATURE' });
    expect(verifyDownloadLink(key, 'D1.x', now)).toEqual({ ok: false, reason: 'MALFORMED' });
  });
});
