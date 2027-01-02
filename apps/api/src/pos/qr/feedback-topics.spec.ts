import { feedbackTopics, topicsOf } from './feedback-topics';

const bad = (comment: string | null) => ({ stars: 2, mood: null, recommend: null, comment });

describe('görüşlerde tekrar eden konular', () => {
  it.each([
    ['Yemek buz gibiydi, SOĞUK geldi', ['COLD']],
    ['Çok bekledik, sipariş 40 dakikada geldi', ['WAIT']],
    ['siparis gec geldi', ['WAIT']],
    ['Servis yavaştı', ['WAIT', 'STAFF']],
    ['Fiyatlar çok pahalı', ['PRICE']],
    ['Tuvaletler kirliydi', ['CLEAN']],
    ['Garson ilgisizdi', ['STAFF']],
    ['Yanlış ürün geldi, ayran eksikti', ['WRONG']],
    ['Porsiyonlar küçülmüş', ['PORTION']],
    ['Müzik çok yüksek', ['NOISE']],
    ['Köfte tuzluydu, tadı yoktu', ['TASTE']],
    ['Çorba ılıktı', ['COLD']],
    ['The food was cold and we waited an hour', ['WAIT', 'COLD']],
  ])('%s', (text, want) => expect(topicsOf(text)).toEqual(want));

  it.each(['Dün gece geldik', 'Geçen hafta daha iyiydi', 'Soğuk kahve yoktu', 'Soğuk içecek dolabı boştu', 'Kirlikaya şubesi', 'Beklentimizi karşılamadı', 'Beklediğim gibi değildi', 'Beklemediğim kadar kötüydü', 'Et az pişti', 'Ortam çok soğuktu', 'Salon soğuktu', 'I told the manager', ''])('konu çıkmaz: %s', (text) => expect(topicsOf(text)).toEqual([]));

  it('yalnız memnun kalmayanların yorumu sayılır, üçten az geçen konu yazılmaz', () => {
    const rows = [
      bad('Soğuk geldi'), bad('Çorba soğuktu'), { ...bad('Yemek soğuk'), stars: null, mood: 'BAD' },
      { ...bad('Hiç beklemedik, harika'), stars: 5 }, { ...bad('Bekledik ama değdi'), stars: 4 },
      bad('Çok bekledik'), bad('Çok bekledik, soğuk, soğuk'), bad(null), bad('  '),
    ];
    expect(feedbackTopics(rows)).toEqual({ comments: 5, topics: [{ key: 'COLD', count: 4 }] });
  });

  it('üç yıldız da memnun kalmamış sayılır; konu yoksa boştur', () => {
    const three = (c: string) => ({ ...bad(c), stars: 3 });
    expect(feedbackTopics([three('pahalı'), three('fiyat yüksek'), three('çok pahalıydı')])?.topics).toEqual([{ key: 'PRICE', count: 3 }]);
    expect(feedbackTopics([bad('olmadı')])).toBeNull();
  });
});
