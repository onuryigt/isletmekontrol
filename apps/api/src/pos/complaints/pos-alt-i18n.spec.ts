/**
 * pos alt modülleri: hata iletileri ve şikâyet bildirimi altı dilde; Türkçe
 * metin eskisiyle bayt bayt aynı.
 */
import { t, TRANSLATED_LANGUAGES } from '../../i18n/dictionary';
import { tmsg } from '../../i18n/msg';
import { translateErrorBody } from '../../i18n/response-language';
import { autoBlockers } from '../accounting/transfer-logic';
import { fiscalLimitNotice } from '../edocument/fiscal.service';
import { escalatedTitle } from './complaint-extras';

const LANGS = TRANSLATED_LANGUAGES;

describe('şikâyet süre aşımı bildirimi', () => {
  it('Türkçe başlık eski şablon dizgisiyle aynı', () => {
    const number = 42, name = 'Kadıköy';
    expect(escalatedTitle('tr', number, null)).toBe(`Şikâyet #${number} süresinde açıklanmadı`);
    expect(escalatedTitle('tr', number, name)).toBe(`Şikâyet #${number} (${name}) süresinde açıklanmadı`);
  });

  it.each(LANGS)('%s: başlık çevrilir, değerler korunur', (lang) => {
    const single = escalatedTitle(lang, 42, null);
    const multi = escalatedTitle(lang, 42, 'Kadıköy');
    expect(single).not.toBe('Şikâyet #42 süresinde açıklanmadı');
    expect(single).toContain('42');
    expect(multi).toContain('42');
    expect(multi).toContain('Kadıköy');
    expect(multi).not.toContain('süresinde');
  });
});

describe('ÖKC eşleme sınırı bildirimi', () => {
  it('Türkçe metin eskisiyle aynı', () => {
    const count = 7;
    expect(fiscalLimitNotice('tr', count)).toEqual({ title: 'ÖKC eşleme sınırı aşıldı', body: count + ' adisyon eşlenmeyi bekliyor.' });
  });

  it.each(LANGS)('%s: başlık ve gövde çevrilir, sayı korunur', (lang) => {
    const n = fiscalLimitNotice(lang, 7);
    expect(n.title).not.toBe('ÖKC eşleme sınırı aşıldı');
    expect(n.body).not.toContain('eşlenmeyi');
    expect(n.body).toContain('7');
  });
});

describe('hata iletileri', () => {
  const samples = [
    tmsg('Ek en fazla {mb} MB olabilir.', { mb: 8 }),
    tmsg('{mars}. marş zaten gönderildi.', { mars: 2 }),
    tmsg('Bu terminal "{rol}" olarak ayarlı; mutfak ekranı açılamaz. Panelden terminal profilini "Mutfak ekranı" yapın.', { rol: 'Kasa (sipariş ve ödeme)' }),
    tmsg('Aşılıyor: {neler}. Cari yetkilisinin onayıyla aşılabilir.', { neler: 'çalışanın aylık limiti, günlük öğün sınırı' }),
    tmsg('{yontem}: {sorun}', { yontem: 'Nakit', sorun: 'Hedef hesabın muhasebe kodunu girin.' }),
    autoBlockers({ provider: 'NONE', missing: [{ key: 'k', name: 'Nakit' }] as never, lastTestOk: null }).join(' '),
    'Önce muhasebe programını seçip kaydedin.',
  ];

  it('Türkçe istekte yanıt değişmez; tmsg eski şablon dizgisiyle aynı', () => {
    const mb = 8;
    expect(samples[0]).toBe(`Ek en fazla ${mb} MB olabilir.`);
    expect(samples[5]).toBe('Önce muhasebe programını seçin. Eşlenmemiş ödeme yöntemi var: Nakit.');
    for (const message of samples) {
      const body = { statusCode: 400, code: 'X', message };
      expect(translateErrorBody(body, 'tr')).toBe(body);
    }
  });

  it.each(LANGS)('%s: bütün örnekler çevrilir, kod ve değerler korunur', (lang) => {
    for (const message of samples) {
      const out = translateErrorBody({ statusCode: 409, code: 'X', message }, lang) as { statusCode: number; code: string; message: string };
      expect(out.code).toBe('X');
      expect(out.statusCode).toBe(409);
      expect(out.message).not.toBe(message);
    }
    const role = translateErrorBody({ message: samples[2] }, lang) as { message: string };
    expect(role.message).not.toContain('Kasa (sipariş ve ödeme)');
    const blockers = translateErrorBody({ message: samples[5] }, lang) as { message: string };
    expect(blockers.message).toContain('Nakit');
    expect(blockers.message).not.toContain('Eşlenmemiş');
  });

  it.each(LANGS)('%s: sözlükte boş çeviri yok', (lang) => {
    expect(t(lang, 'Ek dosyası bulunamadı.')).not.toBe('Ek dosyası bulunamadı.');
  });
});
