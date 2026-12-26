import { t, translateText, type Lang } from '../i18n/dictionary';
import { tmsg } from '../i18n/msg';
import { exportFile } from './stock-products.service';
import { countVarianceNotice, criticalStockNotice, requestApprovedNotice, requestRejectedNotice, requestShippedNotice, supplierScoreNotice } from './stock-notices';

const OTHERS: Lang[] = ['en', 'de', 'fr', 'es', 'ru', 'ar'];

describe('stok: bildirim metinleri alıcının dilinde', () => {
  it('Türkçe metin eskisiyle bayt bayt aynı', () => {
    expect(criticalStockNotice('tr', { product: 'Un', branch: 'Kadıköy', total: '2,5', critical: '10', unit: 'kg' })).toEqual({
      title: 'Kritik stok: Un (Kadıköy)',
      body: 'Un kritik seviyenin altına düştü: 2,5 kg kaldı (kritik seviye 10 kg).',
    });
    expect(requestApprovedNotice('tr', { documentNo: 'UT-1', actor: 'Ayşe', reduced: 2 })).toEqual({ title: 'Ürün talebiniz onaylandı: UT-1', body: 'Ayşe onayladı; 2 satırda miktar düşürüldü.' });
    expect(requestApprovedNotice('tr', { documentNo: 'UT-1', actor: 'Ayşe', reduced: 0 }).body).toBe('Ayşe onayladı. Sevk edilince ayrıca bildirilir.');
    expect(requestRejectedNotice('tr', { documentNo: 'UT-1', actor: 'Ayşe', reason: 'Stok yok' })).toEqual({ title: 'Ürün talebiniz reddedildi: UT-1', body: 'Ayşe: Stok yok' });
    expect(requestShippedNotice('tr', { documentNo: 'UT-1', transferNo: 'TR-9', partial: true })).toEqual({
      title: 'Ürün talebiniz kısmen sevk edildi: UT-1',
      body: 'TR-9 transferiyle yola çıktı; kalan sonra gönderilecek. Gelince satır satır teslim alın.',
    });
    expect(requestShippedNotice('tr', { documentNo: 'UT-1', transferNo: 'TR-9', partial: false })).toEqual({
      title: 'Ürün talebiniz sevk edildi: UT-1',
      body: 'TR-9 transferiyle yola çıktı. Gelince satır satır teslim alın.',
    });
    expect(supplierScoreNotice('tr', { supplier: null, score: 55, threshold: 70, grade: 'D', onTime: 80, fill: 90, rejected: null, priceDeviation: '2,5' })).toEqual({
      title: 'Tedarikçi karnesi 55 puana düştü',
      body: 'Son 90 günde puan 55 (eşik 70; not D). zamanında teslim %80, karşılama %90, ortalama fiyat sapması %2,5.',
    });
    expect(countVarianceNotice('tr', { branch: 'Moda', template: 'Akşam', day: '2026-12-01', diffs: 'Nakit −10,00 TL' })).toEqual({
      title: 'Sayımda fark: Moda',
      body: 'Akşam (2026-12-01): Nakit −10,00 TL',
    });
  });

  it.each(OTHERS)('%s: başlık ve gövde çevrilir, değerler korunur', (lang) => {
    const c = criticalStockNotice(lang, { product: 'Un', branch: 'Kadıköy', total: '2,5', critical: '10', unit: 'kg' });
    expect(c.title).not.toContain('Kritik stok');
    expect(c.title).toContain('Un');
    expect(c.title).toContain('Kadıköy');
    expect(c.body).toContain('2,5');
    const s = requestShippedNotice(lang, { documentNo: 'UT-1', transferNo: 'TR-9', partial: true });
    expect(s.title).not.toContain('sevk edildi');
    expect(s.body).toContain('TR-9');
    const k = supplierScoreNotice(lang, { supplier: null, score: 55, threshold: 70, grade: 'D', onTime: 80, fill: null, rejected: null, priceDeviation: null });
    expect(k.title).not.toContain('Tedarikçi');
    expect(k.body).toContain('55');
    expect(countVarianceNotice(lang, { branch: 'Moda', template: 'A', day: 'd', diffs: 'x' }).title).not.toContain('Sayımda fark');
  });

  it('İngilizce örnek', () => {
    expect(requestApprovedNotice('en', { documentNo: 'UT-1', actor: 'Ayşe', reduced: 0 }).title).toBe(t('en', 'Ürün talebiniz onaylandı: {belge}', { belge: 'UT-1' }));
    expect(requestApprovedNotice('en', { documentNo: 'UT-1', actor: 'Ayşe', reduced: 0 }).title).toMatch(/UT-1/);
  });
});

describe('stok: dışa aktarım', () => {
  const cols = (lang: Lang) => [
    { header: t(lang, 'Ürün'), value: (r: { n: string }) => r.n },
    { header: t(lang, 'Durum'), value: () => t(lang, 'Kritik') },
  ];

  it('Türkçe CSV eskisiyle aynı', () => {
    const f = exportFile('stok-durumu', 'Stok durumu', 'csv', cols('tr'), [{ n: 'Un' }], {});
    const old = exportFile('stok-durumu', 'Stok durumu', 'csv', [
      { header: 'Ürün', value: (r: { n: string }) => r.n },
      { header: 'Durum', value: () => 'Kritik' },
    ], [{ n: 'Un' }], {});
    expect(f.body).toEqual(old.body);
    expect(f.filename).toBe('stok-durumu.csv');
  });

  it.each(OTHERS)('%s: başlık, sabit hücre ve sayfa adı çevrilir; dosya adı aynı', (lang) => {
    const f = exportFile('stok-durumu', 'Stok durumu', 'csv', cols(lang), [{ n: 'Un' }], {}, lang);
    const text = String(f.body);
    expect(text).not.toContain('Ürün');
    expect(text).not.toContain('Kritik');
    expect(text).toContain('Un');
    expect(f.filename).toBe('stok-durumu.csv');
    expect(t(lang, 'Stok durumu')).not.toBe('Stok durumu');
    expect(t(lang, 'Stok durumu').length).toBeLessThanOrEqual(31);
    const x = exportFile('stok-durumu', 'Stok durumu', 'xlsx', cols(lang), [{ n: 'Un' }], {}, lang);
    expect(x.filename).toBe('stok-durumu.xlsx');
  });

  it('Excel sayfa adları 31 karakteri geçmez ve yasak karakter içermez', () => {
    const sheets = ['Depo transferleri', 'Zaman çizelgesi', 'Envanter sayımları', 'Sayım', 'Sayım kontrol', 'Stok ürünleri', 'Transfer farkları', 'Şube matrisi', 'Kritik stok', 'Stok girişleri', 'Zayi kayıtları', 'Ürün talepleri', 'Bekleyen ürün talepleri', 'Reçeteler', 'Birim maliyetler', 'Stok durumu', 'Stok hareketleri', 'Açılış miktarları', 'Tüketim', 'İş emirleri', 'Tedarikçi karnesi', 'Siparişler', 'Sorular', 'Eğilim', 'Bölümler', 'Şubeler'];
    for (const lang of OTHERS) for (const s of sheets) {
      const v = t(lang, s);
      expect(v.length).toBeLessThanOrEqual(31);
      expect(v).not.toMatch(/[[\]:*?/\\]/);
    }
  });

  it.each(OTHERS)('%s: tedarikçi e-postası metinleri sözlükte', (lang) => {
    expect(t(lang, 'Merhaba {ad},', { ad: 'Ali' })).toContain('Ali');
    expect(t(lang, 'Sipariş {no} · {isletme}', { no: 'SA-1', isletme: 'Kafe' })).toMatch(/SA-1.*Kafe|Kafe.*SA-1/);
    expect(t(lang, 'Teşekkürler.')).not.toBe('Teşekkürler.');
  });
});

describe('stok: hata iletileri', () => {
  it.each(OTHERS)('%s: sayım kartı sütunu ve çakışma iletileri çevrilir', (lang) => {
    expect(t(lang, 'Kart ID')).not.toBe('Kart ID');
    for (const message of [
      'Bu ölçümden sonra başka bir sayım işlendi. Miktarları yeniden sayın.',
      'Önce bu depoda bekleyen sayımı onaylayın veya arşivleyin.',
      'Bu depoda daha yeni bir sayım var. Önce o kartı inceleyin.',
      'Bu depoda aynı gün için devam eden veya daha yeni bir sayım var.',
    ]) {
      expect(translateText(lang, message)).not.toBe(message);
    }
  });

  it('tmsg Türkçesi eskisiyle aynı', () => {
    const p = { name: 'Un' };
    expect(tmsg('{ad} arşivde; giriş yapılamaz.', { ad: p.name })).toBe(`${p.name} arşivde; giriş yapılamaz.`);
    expect(tmsg('{sira}. satır: ürün bulunamadı.', { sira: 2 + 1 })).toBe('3. satır: ürün bulunamadı.');
  });

  it.each(OTHERS)('%s: şablonlu ileti değerleriyle çevrilir', (lang) => {
    const out = translateText(lang, tmsg('{ad} arşivde; giriş yapılamaz.', { ad: 'Un' }));
    expect(out).not.toContain('arşivde');
    expect(out).toContain('Un');
    expect(translateText(lang, 'Sayım şablonu bulunamadı.')).not.toBe('Sayım şablonu bulunamadı.');
    // Durum adı iletinin içinde: sabit ileti olarak çevrilir.
    expect(translateText(lang, 'İş emri "Tamamlandı" durumunda; bu işlem yapılamaz.')).not.toContain('Tamamlandı');
    expect(translateText(lang, 'Bu adla bir depo zaten var.')).not.toContain('depo');
  });
});
