import { describe, expect, it } from 'vitest';

import { saveNotice } from './DeliveryPanel';

describe('kanal fiyatı kaydı bildirimi', () => {
  it('fiyat versiyonu açıkken taslağa yazıldığı söylenir; değilse kaydedildi', () => {
    expect(saveNotice({ ok: true, draft: { versionId: 'v', number: 4 } })).toBe('Fiyat henüz yayında değil: fiyat versiyonu #4 taslağına yazıldı. Yayınlamak için Fiyat versiyonları sayfasını açın.');
    expect(saveNotice({ ok: true })).toBe('Değişiklikler kaydedildi.');
    expect(saveNotice(undefined)).toBe('Değişiklikler kaydedildi.');
  });
});
