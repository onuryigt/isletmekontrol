import { looksLikeCode, dictionaryProblems, missingKeys, scanSources, SRC_DIR } from './audit';
import { render, t, translateText, TRANSLATED_LANGUAGES } from './dictionary';
import { isExternalApiPath, parseAcceptLanguage, requestLanguageSync } from './language';
import { tmsg } from './msg';
import { translateErrorBody } from './response-language';

describe('dil çözümü', () => {
  it('Accept-Language: ağırlık sırasıyla desteklenen ilk dil', () => {
    expect(parseAcceptLanguage('en-US,en;q=0.9')).toBe('en');
    expect(parseAcceptLanguage('it,de;q=0.5,fr;q=0.8')).toBe('fr');
    expect(parseAcceptLanguage('ar-SA')).toBe('ar');
    expect(parseAcceptLanguage('RU')).toBe('ru');
    expect(parseAcceptLanguage('tr-TR,tr;q=0.9,en;q=0.8')).toBe('tr');
    expect(parseAcceptLanguage('en;q=0, es')).toBe('es');
  });

  it('desteklenmeyen ya da boş başlık: dil yok', () => {
    expect(parseAcceptLanguage(undefined)).toBeNull();
    expect(parseAcceptLanguage('')).toBeNull();
    expect(parseAcceptLanguage('it, ja;q=0.5, *')).toBeNull();
  });

  it('başlık yoksa: dış API Türkçe, doğrulanmamış hesap Türkçe', () => {
    expect(requestLanguageSync({ headers: {}, originalUrl: '/v1/sales' })).toBe('tr');
    expect(requestLanguageSync({ headers: {}, originalUrl: '/api/v1/sales' })).toBe('tr');
    expect(requestLanguageSync({ headers: { 'x-account-id': 'x' }, originalUrl: '/pos/orders' })).toBe('tr');
    expect(requestLanguageSync({ headers: { 'accept-language': 'de' }, originalUrl: '/v1/sales' })).toBe('de');
    expect(isExternalApiPath('/v1x')).toBe(false);
  });
});

describe('şablon', () => {
  it('tmsg eski şablon dizgisiyle bayt bayt aynı', () => {
    const ad = 'Çay';
    const n = 3;
    const none = undefined;
    expect(tmsg('Stok yetersiz: {ad} ({n} adet)', { ad, n })).toBe(`Stok yetersiz: ${ad} (${n} adet)`);
    expect(tmsg('Değer: {v}', { v: none })).toBe(`Değer: ${none}`);
    expect(tmsg('Sabit ileti.')).toBe('Sabit ileti.');
  });

  it('render tanımsız yer tutucuya dokunmaz', () => {
    expect(render('{a} ve {b}', { a: 1 })).toBe('1 ve {b}');
  });

  it('Türkçe: t ve translateText metni değiştirmez', () => {
    expect(t('tr', 'Kayıt bulunamadı.')).toBe('Kayıt bulunamadı.');
    expect(translateText('tr', 'Kayıt bulunamadı.')).toBe('Kayıt bulunamadı.');
    expect(t(null, 'A {x}', { x: 1 })).toBe('A 1');
  });

  it('sözlükte olmayan metin olduğu gibi kalır', () => {
    expect(translateText('en', 'Böyle bir ileti sözlükte yok 123')).toBe('Böyle bir ileti sözlükte yok 123');
  });

  it('hata gövdesi: yalnız message çevrilir; Türkçede gövde aynı nesne', () => {
    const body = { statusCode: 400, code: 'X_CODE', message: 'Böyle bir ileti sözlükte yok' };
    expect(translateErrorBody(body, 'tr')).toBe(body);
    expect(translateErrorBody(body, 'en')).toBe(body);
    const arr = { statusCode: 400, message: ['a', 'b'] };
    expect(translateErrorBody(arr, 'de')).toBe(arr);
  });

  it('bozuk kimlikli adreste İngilizce teknik cümle yerine kaydın bulunamadığı yazılır', () => {
    const body = { statusCode: 400, message: 'Validation failed (uuid is expected)', error: 'Bad Request' };
    expect(translateErrorBody(body, 'tr')).toEqual({ ...body, message: 'Kayıt bulunamadı.' });
    expect(translateErrorBody(body, 'en')).toEqual({ ...body, message: 'Record not found.' });
  });

  it('onay isteyen yanıtın gerekçeleri de çevrilir; tutar ve öteki alanlar kalır', () => {
    const body = { statusCode: 403, approvalRequired: true, amount: 5, message: 'x', details: ['Alınmış ödemeyi silmek iade gibidir: 500,00 ₺ ve üstü onay ister.', 'Bilinmeyen satır'] };
    const en = translateErrorBody(body, 'en');
    expect(en).toEqual({ ...body, details: ['Deleting a received payment counts like a refund: 500,00 ₺ and above needs approval.', 'Bilinmeyen satır'] });
    // Onay yanıtı olmayan gövdenin `details` alanına dokunulmaz.
    const other = { ...body, approvalRequired: undefined };
    expect(translateErrorBody(other, 'en')).toBe(other);
  });
});

describe('sözlük bekçisi', () => {
  it('büyük harfli sertifika damgalarını hata kodu saymaz', () => {
    expect(looksLikeCode('İPTAL EDİLDİ')).toBe(false);
    expect(looksLikeCode('NOT_FOUND')).toBe(true);
  });

  it('her dilde aynı parçalar, eksik yok, yer tutucular uyumlu, parçalar arası çelişki yok', () => {
    const problems = dictionaryProblems();
    expect(problems.slice(0, 50)).toEqual([]);
  });

  it('şablon geri okuma: çevrilmiş metne değerler taşınır', () => {
    // Sözlükteki her şablon anahtarı, örnek değerle doldurulup geri okunabilmeli.
    const scan = scanSources([SRC_DIR]);
    for (const lang of TRANSLATED_LANGUAGES) {
      const sample = scan.keys.find((k) => /\{[\p{L}_]+\}/u.test(k.text) && t(lang, k.text) !== k.text);
      if (!sample) continue;
      const filled = render(sample.text, Object.fromEntries([...sample.text.matchAll(/\{([\p{L}_][\p{L}\p{N}_]*)\}/gu)].map((m) => [m[1], 'ÖRNEK-42'])));
      expect(translateText(lang, filled)).toContain('ÖRNEK-42');
    }
  });

  it('kaynaktaki her ileti altı dilde sözlükte; değer gömülen ileti tmsg ile yazılmış', () => {
    const scan = scanSources([SRC_DIR]);
    expect(scan.keys.some(k => k.file === 'pos/offline.dto.ts' && k.text.includes('{REPLAY_MAX_OPS}'))).toBe(true);
    expect(scan.untemplated.map((u) => `${u.file}:${u.line}`).slice(0, 50)).toEqual([]);
    for (const lang of TRANSLATED_LANGUAGES) {
      expect({ lang, missing: missingKeys(scan, lang).map((m) => `${m.file}:${m.line} ${m.text}`).slice(0, 30) }).toEqual({ lang, missing: [] });
    }
  });
});
