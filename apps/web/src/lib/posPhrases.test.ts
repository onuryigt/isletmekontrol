import { relayedError } from '../pages/pos/offline/sync';
import { describeHubPrint } from '../pages/pos/offline/hub/link';
import { expect, it } from 'vitest';

import { POS_PHRASES, posPhrase } from './posPhrases';

const english = (_tr: string, en: string, vars?: Record<string, string | number>) => en.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));
const turkish = (tr: string, _en: string, vars?: Record<string, string | number>) => tr.replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));

it('kasanın kaydettiği cümle terminalin dilinde, tutar ve adlar yerinde', () => {
  expect(posPhrase('Ödeme işlenemedi: sunucuda kalan 80,00 ₺, bu cihazda 120,00 ₺ görünüyordu.', english)).toBe('Payment not applied: 80,00 ₺ is due on the server, this device showed 120,00 ₺.');
  expect(posPhrase('nakit ödeme 120,00 ₺ (alınan 200,00 ₺)', english)).toBe('cash payment 120,00 ₺ (received 200,00 ₺)');
  expect(posPhrase('2 × Ayran ekleme', english)).toBe('add 2 × Ayran');
});

it('özel cümle genel kalıba düşmez', () => {
  expect(posPhrase('Adisyonu Başka bir personel (Kasa 2 cihazında) düzenliyor.', english)).toBe('Another staff member is editing the ticket on Kasa 2.');
  expect(posPhrase('Ödeme işlenemedi: sunucu kabul etmedi.', english)).toBe('Payment not applied: the server rejected it.');
  expect(posPhrase('Ödeme işlenemedi: Limit doldu.', english)).toBe('Payment not applied: Limit doldu.');
});

it('tanınmayan metin değişmez; Türkçe terminalde her cümle aynı kalır', () => {
  expect(posPhrase('Sunucunun kendi iletisi.', english)).toBe('Sunucunun kendi iletisi.');
  // Eski kayıtta ileti yoksa ekran açılır.
  expect(posPhrase(undefined as never, english)).toBeUndefined();
  for (const tr of Object.keys(POS_PHRASES)) {
    const sample = tr.replace(/\{\w+\}/g, 'x1');
    expect(posPhrase(sample, turkish)).toBe(sample);
  }
});

it('birleşik uyarı cümle cümle çevrilir, tanınmayan cümle yerinde kalır', () => {
  expect(posPhrase('Kasa yeniden açıldı. Ana kasada kalan tutarı doğrulamadan para almayın. Bağlantıyı kontrol edin.', english))
    .toBe('The till was reopened. Do not collect until the main till confirms the balance. Check the connection.');
  expect(posPhrase('Bilinmeyen durum. Deneme sınırı aşıldı.', english)).toBe('Bilinmeyen durum. The retry limit was exceeded.');
  expect(posPhrase('Ödeme yalnızca bellekte. Eşitleme bitene kadar bu sayfayı kapatmayın veya yenilemeyin. Fiş kasadan basılamadı (kasa yanıt vermedi). Bağlantı gelince basılacak.', english))
    .toBe('The payment is only in memory. Do not close or refresh this page until sync is finished. The receipt could not be printed at the till (the till did not respond). It will print when the connection is back.');
});

it('cümledeki işlem ve neden de çevrilir, kişi ve masa adı çevrilmez', () => {
  expect(posPhrase('Yapılmadı: kalem notu. Kalem notu başka kasada değişti.', english)).toBe('Not done: item note. The item note was changed on another till.');
  expect(posPhrase('A. Yılmaz: nakit ödeme 120,00 ₺ — 80,00 ₺ adisyona işlendi, 40,00 ₺ kasa farkına yazıldı (iş günü kapanmıştı). Para almadan veya iade yapmadan önce kasa hareketlerini kontrol edin.', english))
    .toBe('A. Yılmaz: cash payment 120,00 ₺ — 80,00 ₺ applied to the ticket, 40,00 ₺ recorded as a cash difference (the business day was closed). Check the till movements before collecting or refunding.');
  expect(posPhrase('müşteri · 40,00 ₺ için iade kayıtlı. İkinci kez para vermeyin.', english)).toBe('müşteri · a refund of 40,00 ₺ is recorded. Do not pay out a second time.');
});

it('ayıklanan hazır notun bilgisi terminalin dilinde; not ve ürün adı değişmez', () => {
  expect(posPhrase('"Az şekerli" notu Ayran için geçerli değil, çıkarıldı.', english)).toBe('The note "Az şekerli" does not apply to Ayran and was removed.');
});

it('bağlantı hatasının iki cümlesi de çevrilir', () => {
  expect(posPhrase('Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.', english)).toBe('The server could not be reached. Check your internet connection and try again.');
  expect(posPhrase('Sunucuya ulaşılamadı. Lütfen tekrar deneyin.', english)).toBe('The server could not be reached. Please try again.');
});

const sources = import.meta.glob(['../pages/pos/offline/**/*.ts', '../pages/pos/useTicket.ts', '!../pages/pos/offline/**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const MONEY = /para almayın|para almadan|kart çekmeyin|yeniden çekmeyin|ödeme alınıyor|ikinci kez|tahsil etmeyin/i;

it('kasanın kendi ürettiği para uyarılarının hepsi çevrilir', () => {
  const missing: string[] = [];
  for (const [name, code] of Object.entries(sources)) {
    const plain = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const m of plain.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
      const text = m[1].trim();
      // {değer} taşıyanlar kendi İngilizcesiyle birlikte yazılır.
      if (!MONEY.test(text) || text.includes('{') || posPhrase(text.replace(/^· /, 'x · '), english) !== text.replace(/^· /, 'x · ')) continue;
      const after = plain.slice(m.index + m[0].length, m.index + m[0].length + 40);
      if (/^,\s*(en: |')/.test(after)) continue;
      missing.push(name.split('/').pop() + ': ' + text);
    }
  }
  expect(missing.join('\n')).toBe('');
});

it('başka kasanın adı uyarının içinde kalır', () => {
  expect(posPhrase('Başka kasada (Kasa 2) ödeme alınıyor olabilir. Önce oraya sorun.', english)).toBe('Another till (Kasa 2) may be taking a payment. Ask there first.');
  expect(posPhrase('Ödeme belirsiz. Tekrar para almayın.', english)).toBe('Payment uncertain. Do not collect again.');
  expect(posPhrase('PIN hatalı. 3 deneme hakkınız kaldı.', english)).toBe('Wrong PIN. 3 attempts left.');
  expect(posPhrase('En az 2 kişiye bölünür.', english)).toBe('Split between at least 2 people.');
});

it('başka kasadan aktarılan işlemin ve ana kasadaki fişin uyarıları nedeniyle birlikte çevrilir', () => {
  const t = (_: string, en: string, v: Record<string, unknown> = {}) => en.replace(/\{(\w+)\}/g, (_m, k) => String(v[k]));
  const hata = relayedError({ status: 403, code: 'HUB_ONLINE_ONLY', message: '' }, { staffName: 'Ayşe' }).message;
  expect(posPhrase(hata, t)).toBe('An operation from another till (Ayşe) could not be sent to the cloud: this operation cannot be passed through the main till.');
  const text = (r: object) => posPhrase(describeHubPrint({ by: 'hub', done: true, marks: [], missed: [], ...r })!.text, t);
  expect(text({ missed: [{ station: 'Izgara', reason: 'FAILED' }] })).toBe('Kitchen slip (main till): Izgara could not print; this slip prints once online.');
  expect(text({ missed: [{ station: 'Izgara', reason: 'NO_KIT' }] })).not.toMatch(/[ğışç]/);
  expect(text({ kitchenCheck: true, missed: [{ station: 'Bar', reason: 'FAILED' }] })).toBe('Kitchen slip (main till): The kitchen slip status is uncertain. Check in the kitchen before sending again. Bar could not print; this slip prints once online.');
  expect(posPhrase('Mutfak fişi · Masa 4 (Ayşe): Izgara basılamadı; bu fiş internet gelince basılacak.', t)).toBe('Kitchen slip · Masa 4 (Ayşe): Izgara could not print; this slip prints once online.');
  expect(text({ unsure: true })).toBe('Kitchen slip unclear: the main till closed while printing. Check in the kitchen.');
});
