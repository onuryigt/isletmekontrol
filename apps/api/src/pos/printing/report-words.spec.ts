import { POS_LANGUAGES } from '../settings';
import { reportLanguage, reportWords } from './report-words';

// Kasa programındaki CP857 tablosunun fişte kullanılabilen harfleri (apps/kasa-ajani/src/yazdirma/escpos.js).
const CP857 = 'ÇüéâäàåçêëèïîıÄÅÉæÆôöòûùİÖÜø£ØŞşáíóúñÑĞğ¿½¼¡«»ÁÂÀ©¢¥ãÃ¤ºªÊËÈ€ÍÎÏÌÓßÔÒõÕµ×ÚÛÙìÿ¯´±¾¶§÷°¨·¹³²';

it('fiş başlıklarının tamamı her dilde vardır ve yazıcı tablosunda karşılık bulur', () => {
  const keys = Object.keys(reportWords('tr')).sort();
  for (const lang of ['tr', 'en', 'nl', 'uz', 'de', 'fr', 'es'] as const) {
    expect(reportLanguage(lang)).toBe(lang);
    const words = reportWords(lang);
    expect(Object.keys(words).sort()).toEqual(keys);
    for (const text of Object.values(words)) {
      expect(text.trim()).not.toBe('');
      expect([...text].filter(c => !(c >= ' ' && c <= '~') && !CP857.includes(c))).toEqual([]);
    }
  }
});

it('yazıcının basamadığı diller İngilizceye düşer', () => {
  expect(POS_LANGUAGES.map(reportLanguage)).toEqual(['tr', 'en', 'nl', 'en', 'uz', 'en', 'en', 'en', 'de', 'fr', 'en', 'es']);
  expect(reportWords('ru')).toEqual(reportWords('en'));
});
