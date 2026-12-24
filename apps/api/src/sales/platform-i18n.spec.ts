/**
 * Satış / yapay zekâ bildirimleri, dışa aktarım başlıkları ve hata iletileri
 * altı dilde; Türkçe çıktı eskisiyle bayt bayt aynı.
 */
import { creditAlertText } from '../ai/credit-alert';
import { t, translateText } from '../i18n/dictionary';
import type { Lang } from '../i18n/language';
import { tmsg } from '../i18n/msg';
import { budgetAlertText } from './budget-alert-text';
import { MONTH_LABELS } from './budgets';
import { mappingProblems, tableProblem } from './mapping';
import { alertMessage, type AlertEvent } from './suspicious';
import { formatTl } from './targets';

const LANGS: Lang[] = ['en', 'de', 'fr', 'es', 'ru', 'ar'];

describe('bütçe bildirimi', () => {
  const input = { branch: 'Kadıköy', month: 3, actual: 1_250_000, expected: 1_500_000, expectedPct: 37.5, budget: 4_000_000, forecast: 3_300_000 };
  const old = (forecast: number | null) => ({
    title: `Kadıköy: ${MONTH_LABELS[2]} cirosu bütçenin gerisinde`,
    body:
      `Ay başından bu yana net ciro ${formatTl(input.actual)}; bu güne kadar beklenen ${formatTl(input.expected)} (bütçenin %${(37.5).toLocaleString('tr-TR')}'i). ` +
      `Aylık bütçe ${formatTl(input.budget)}${forecast !== null ? `, bu hızla ay sonu tahmini ${formatTl(forecast)}` : ''}.`,
  });

  it('Türkçe metin eskisiyle aynı (tahminli ve tahminsiz)', () => {
    expect(budgetAlertText('tr', input)).toEqual(old(input.forecast));
    expect(budgetAlertText('tr', { ...input, forecast: null })).toEqual(old(null));
  });

  it.each(LANGS)('%s: çevrilmiş, değerler yerinde', (lang) => {
    const m = budgetAlertText(lang, input);
    expect(m.title).not.toBe(old(input.forecast).title);
    expect(m.title).toContain('Kadıköy');
    expect(m.title).toContain(t(lang, 'Mart'));
    expect(t(lang, 'Mart')).not.toBe('Mart');
    expect(m.body).toContain(formatTl(input.forecast));
    expect(m.body).not.toContain('Ay başından');
    expect(budgetAlertText(lang, { ...input, forecast: null }).body).not.toContain(formatTl(input.forecast));
  });
});

describe('şüpheli işlem bildirimi', () => {
  const one: AlertEvent[] = [{ kind: 'HIGH_DISCOUNT', receipt: 'A-13', total: 7_500, discountTotal: 2_500, staffName: null }];
  const many: AlertEvent[] = [
    { kind: 'CANCELLED', receipt: '1', total: 10_000, discountTotal: 0, staffName: null },
    { kind: 'RETURN', receipt: '3', total: 2_000, discountTotal: 0, staffName: null },
  ];

  it('Türkçe (varsayılan) metin eskisiyle aynı', () => {
    expect(alertMessage('Kadıköy', one)).toEqual({ title: 'Kadıköy: yüksek indirim yapıldı', body: 'Fiş A-13 · 75 TL · indirim 25 TL (%25)' });
    expect(alertMessage('Kadıköy', many, 'tr')).toEqual({ title: 'Kadıköy: 2 şüpheli işlem', body: '1 iptal, 1 iade · toplam 120 TL' });
  });

  it.each(LANGS)('%s: başlık ve gövde çevrilmiş', (lang) => {
    const a = alertMessage('Kadıköy', one, lang);
    expect(a.title).toContain('Kadıköy');
    expect(a.title).not.toContain('yüksek indirim');
    expect(a.body).toContain('A-13');
    expect(a.body).not.toContain('indirim');
    const b = alertMessage('Kadıköy', many, lang);
    expect(b.title).not.toContain('şüpheli');
    expect(b.body).not.toContain('toplam');
    expect(b.body).toContain('120 TL');
  });

  it.each(LANGS)('%s: ikram ve ödenmez çevrilmiş', (lang) => {
    const e = { receipt: '7', total: 0, discountTotal: 0, amount: 30_000, staffName: null };
    for (const kind of ['TREAT', 'UNPAID'] as const) {
      const [tr, m] = [alertMessage('Kadıköy', [{ ...e, kind }]), alertMessage('Kadıköy', [{ ...e, kind }], lang)];
      expect(m.title).not.toBe(tr.title);
      expect(m.title).toContain('Kadıköy');
      expect(m.body).toContain('300 TL');
      expect(m.body).not.toMatch(/ikram|ödenmez/);
      expect(alertMessage('Kadıköy', [{ ...e, kind }, { ...e, kind }], lang).body).not.toMatch(/ikram|ödenmez/);
    }
  });
});

describe('yapay zekâ kredi uyarısı', () => {
  it('Türkçe metin eskisiyle aynı', () => {
    expect(creditAlertText('tr', false, 12, 500)).toEqual({
      title: 'Yapay zekâ kredisi azaldı',
      body: 'Bu ay 12 kredi kaldı (aylık 500). Kişi başı sınırı Yapay zekâ > Ayarlar sayfasından düzenleyebilirsiniz.',
    });
    expect(creditAlertText('tr', true, 0, 500).title).toBe('Yapay zekâ kredisi bitti');
  });

  it.each(LANGS)('%s: çevrilmiş, sayılar yerinde', (lang) => {
    const low = creditAlertText(lang, false, 12, 500);
    expect(low.title).not.toBe('Yapay zekâ kredisi azaldı');
    expect(low.body).toContain('12');
    expect(low.body).toContain('500');
    expect(creditAlertText(lang, true, 0, 500).body).not.toContain('Hazır sorular');
  });
});

describe('dışa aktarım başlıkları', () => {
  const headers = ['Net ciro (TL)', 'Fiş sayısı', 'Personel', 'Tarih', 'Kredi hareketleri', 'Yazma işlemleri', 'Fişler', 'Toplam', 'Evet', 'Bütün günler'];

  it('Türkçede başlık değişmez', () => {
    for (const h of headers) expect(t('tr', h)).toBe(h);
    expect(t('tr', '{etiket} (dk)', { etiket: 'Süre' })).toBe('Süre (dk)');
  });

  it.each(LANGS)('%s: her başlığın çevirisi var', (lang) => {
    for (const h of headers) expect(t(lang, h)).not.toBe(h);
    expect(t(lang, '{etiket} (dk)', { etiket: 'X' })).toContain('X');
  });

  it.each(LANGS)('%s: rapor sütun etiketleri ve ortalama tabanı çevrilir', (lang) => {
    expect(translateText(lang, 'Ortalama hesap: 5 işletmenin 2 tanesinde cariye yazılan ve tamamı ikram fişler hariç (işletme ayarı); diğerlerinde bütün fişler')).toMatch(/5[\s\S]*2|2[\s\S]*5/);
    expect(translateText(lang, 'Ortalama hesap: bütün tamamlanmış satış fişleri')).not.toContain('Ortalama');
  });
});

describe('hata iletileri', () => {
  it('Türkçe çıktı eskisiyle aynı', () => {
    expect(tmsg('{sayi} satırda hata var; önce düzeltin.', { sayi: 3 })).toBe(`${3} satırda hata var; önce düzeltin.`);
    expect(tableProblem([['a']])).toBe('Dosyada başlık satırı ve en az bir veri satırı olmalı.');
    const p = mappingProblems({ rowMode: 'RECEIPT', dateOrder: 'DMY', decimalSeparator: ',', columns: {} } as never, null, true);
    expect(p[0]).toMatch(/^".+" sütunu seçilmeli\.$/);
  });

  it.each(LANGS)('%s: gömülü değerli ileti çevrilir, değer korunur', (lang) => {
    const out = translateText(lang, tmsg('Dosyada şu sütunlar yok: {sutunlar}.', { sutunlar: 'Ocak, Şubat' }));
    expect(out).toContain('Ocak, Şubat');
    expect(out).not.toContain('Dosyada');
    expect(translateText(lang, 'Hesap salt okunur; satış kabul edilmiyor.')).not.toContain('salt okunur');
    expect(translateText(lang, 'Geçersiz ya da iptal edilmiş kasa anahtarı. Bu kasa anahtarı iptal edilmiş.')).not.toContain('kasa');
  });
});
