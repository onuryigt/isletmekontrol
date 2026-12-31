import { normalizeTr } from './catalog';
import { parsePeriod, rangeText, resolvePeriod, spanDays } from './period';

const parse = (text: string) => parsePeriod(normalizeTr(text));
const at = (text: string, today: string) => {
  const spec = parse(text)?.spec;
  return spec ? resolvePeriod(spec, today) : null;
};
/** Çarşamba. */
const TODAY = '2026-12-23';

describe('sorudaki dönem', () => {
  it.each([
    ['Bugün', 'today'], ['bugünkü satış', 'today'], ['DÜN', 'yesterday'], ['dünkü satış', 'yesterday'],
    ['bu hafta', 'week'], ['Bu haftaki', 'week'], ['geçen hafta', 'lastWeek'], ['geçen haftanın', 'lastWeek'],
    ['bu ay', 'month'], ['bu ayki', 'month'], ['BU AYIN', 'month'], ['geçen ay', 'lastMonth'], ['Geçen ayın', 'lastMonth'],
    ['bu yıl', 'year'], ['bu sene', 'year'], ['bu yılki', 'year'],
  ])('%s', (text, kind) => expect(parse(text)).toEqual({ spec: { kind }, compare: false }));

  it.each([
    ['son 7 gün', { kind: 'days', n: 7 }], ['son 30 günde', { kind: 'days', n: 30 }], ['son yedi günün', { kind: 'days', n: 7 }], ['son 2 hafta', { kind: 'days', n: 14 }],
    ['son 6 ay', { kind: 'months', n: 6 }], ['Son altı ayın', { kind: 'months', n: 6 }], ['6 aylık', { kind: 'months', n: 6 }],
    ['Mart', { kind: 'named', month: 3 }], ['mart ayında', { kind: 'named', month: 3 }], ["Mart'ta", { kind: 'named', month: 3 }], ['Aralık 2025', { kind: 'named', month: 12, year: 2025 }],
    ['2025 Kasım', { kind: 'named', month: 11, year: 2025 }], ['Ocak ayının', { kind: 'named', month: 1 }], ['ağustosta', { kind: 'named', month: 8 }],
  ])('%s', (text, spec) => expect(parse(text)).toEqual({ spec, compare: false }));

  it.each([
    ['geçen haftaya göre', 'week'], ['geçen aya göre', 'month'], ['geçen ayla karşılaştır', 'month'], ['bu ay geçen aya göre', 'month'], ['düne göre', 'today'], ['bu yıl geçen yıla göre', 'year'],
  ])('karşılaştırma: %s', (text, kind) => expect(parse(text)).toEqual({ spec: { kind }, compare: true }));

  it('dönem yoksa boş, "önceki döneme göre" yalnız karşılaştırmadır', () => {
    expect(parse('kategori cirosu')).toEqual({ spec: undefined, compare: false });
    expect(parse('önceki döneme göre')).toEqual({ spec: undefined, compare: true });
    expect(parse('ilk 5 kategori')).toEqual({ spec: undefined, compare: false });
  });

  it.each([
    '31 Kasım', '0 Mart', '12-18 Kasım', '1 Kasım ve 5 Kasım', '12 Kasıma kadar', '12 Kasıma göre', '12 Kasımdan beri', '3 gün önce', 'evvelsi gün', 'geçen yıl', 'geçen sene', 'geçen yılın aralık ayı', 'pazartesi', 'cuma günleri', 'geçen cuma günleri', 'her cuma günü', 'bu cuma günü', 'gelecek cuma günü', 'geçen cumaya göre', 'geçen cuma ve cumartesi', 'bu ay cuma günü', 'hafta sonu', 'bu hafta sonu', 'ay başından beri', 'son çeyrek',
    'ocak ve şubat', 'bu ay ve geçen ay', 'mart ile nisan arası', 'son 400 gün', 'son 0 gün', 'son 24 ay', 'gelecek ay', 'yarın', 'ramazanda', 'bu sabah', 'dün akşam', '2025', '01.12.2026', 'son dönem',
    'bugün geçen haftaya göre', 'son 7 gün geçen aya göre', '2025 mart 2024', 'iki hafta önce', 'kışın', 'öğleden sonra',
  ])('okunamayan ya da birden çok dönem başka döneme dönmez: %s', (text) => expect(parse(text)).toBeNull());
});

describe('tek gün', () => {
  it.each<[string, object]>([
    ['12 Kasım', { kind: 'date', day: 12, month: 11 }], ["12 Kasım'da", { kind: 'date', day: 12, month: 11 }], ['12 kasım günü', { kind: 'date', day: 12, month: 11 }], ["5 Ocak'ın", { kind: 'date', day: 5, month: 1 }],
    ['12 Kasım 2025', { kind: 'date', day: 12, month: 11, year: 2025 }], ["12 Kasım 2025'te", { kind: 'date', day: 12, month: 11, year: 2025 }], ['29 Şubat', { kind: 'date', day: 29, month: 2 }],
    ['geçen cuma', { kind: 'weekday', day: 5 }], ['geçtiğimiz pazar günü', { kind: 'weekday', day: 7 }], ['cumartesi günü', { kind: 'weekday', day: 6 }], ['salı gününün', { kind: 'weekday', day: 2 }], ['geçen pazartesinin', { kind: 'weekday', day: 1 }],
  ])('%s', (text, spec) => expect(parse(text)).toEqual({ spec, compare: false }));

  it('sayı ve ay başka sözcüklerle karışmaz', () => {
    expect(parse('kasımda ilk 5 ürün')?.spec).toEqual({ kind: 'named', month: 11 });
    expect(parse('en çok satan 10 ürün kasımda')?.spec).toEqual({ kind: 'named', month: 11 });
    expect(parse('en çok satan 10 kasımda')?.spec).not.toEqual({ kind: 'named', month: 11 });
    expect(parse('29 Ekim şubesinin cirosu')).toBeNull();
  });

  it.each([
    'hangi cuma günü daha çok sattık', 'kaç cuma günü açıktık', 'bütün cuma günü ciroları', 'tüm cuma günü ciroları', 'bir cuma günü', '3 cuma günü', 'cuma günü ortalama ciro', 'cuma günü ciroları',
    'ciro geçen cuma ile karşılaştır', 'ciro geçen cuma ile kıyasla', 'geçen cumanın cirosuyla karşılaştır', 'geçen cumayla karşılaştır', 'geçen cumanın cirosuna göre', '12 Kasım ile karşılaştır',
    '5 Kasım cirosu düne göre', '5 Kasım cirosu önceki güne göre',
    'en çok satan ilk 10 Kasımda', 'ilk 5 Kasımda', '19 Mayıs Caddesi cirosu',
  ])('tek gün sanılmaz: %s', (text) => {
    const kind = parse(text)?.spec?.kind;
    expect(kind === 'date' || kind === 'weekday').toBe(false);
  });

  it('yılsız tarih gelecekte olamaz; önceki dönem bir hafta önceki aynı gündür', () => {
    expect(at('12 Kasım', TODAY)).toEqual({ label: 'Perşembe', from: '2026-11-12', to: '2026-11-12', running: false, previous: { from: '2026-11-05', to: '2026-11-05' } });
    expect(at('30 Aralık', TODAY)).toMatchObject({ from: '2025-12-30', to: '2025-12-30' });
    expect(at('30 Aralık 2026', TODAY)).toBeNull();
    expect(at('29 Şubat', TODAY)).toMatchObject({ from: '2024-02-29' });
    expect(at('29 Şubat 2026', TODAY)).toBeNull();
    expect(at('23 Aralık', TODAY)).toMatchObject({ label: 'Bugün', running: true });
  });

  it('haftanın günü en yakın geçmiş gündür, bugün değildir', () => {
    expect(at('geçen cuma', TODAY)).toMatchObject({ label: 'Cuma', from: '2026-12-18', previous: { from: '2026-12-11' } });
    expect(at('salı günü', TODAY)).toMatchObject({ from: '2026-12-22' });
    expect(at('çarşamba günü', TODAY)).toMatchObject({ from: '2026-12-16', running: false });
  });
});

describe('dönem sözcükleriyle karışan yazımlar', () => {
  it.each([
    'geçen yılın aynı ayına göre', 'geçen yıl aynı aya göre', 'geçen haftanın aynı gününe göre', 'geçen ayın aynı haftasına göre', 'geçen dönem', 'önceki dönem',
    'marttan bu yana', 'kasımdan bu yana', 'kasımdan sonra', 'dünden bu yana', 'iki aydır', 'üç aydır', 'iki gündür', 'marta kadar',
    'kasım başında', 'kasım ortası', 'kasım sonunda', 'Kasım ayının sonunda', 'on beş mart', 'beş kasım', 'yirmi üç nisanda', 'bir kasım', 'gündüz', 'geceyarısı', 'iftarda', 'sahurda',
    'ilk altı aylık', 'ikinci altı aylık', 'ilk 6 aylık', 'her üç aylık', 'yılın ikinci yarısı', 'tarih aralığı', 'gün aralığı',
  ])('başka bir döneme çevrilmez: %s', (text) => expect(parse(text)).toBeNull());

  it.each<[string, object]>([
    ['aylık', { kind: 'month' }], ['haftalık', { kind: 'week' }], ['günlük', { kind: 'today' }], ['yıllık', { kind: 'year' }], ['bu gün', { kind: 'today' }], ['bu günkü', { kind: 'today' }],
    ['geçtiğimiz ay', { kind: 'lastMonth' }], ['geçtiğimiz haftanın', { kind: 'lastWeek' }], ['önceki ay', { kind: 'lastMonth' }], ['bir önceki hafta', { kind: 'lastWeek' }], ['bu ay içinde', { kind: 'month' }], ['geçen hafta içinde', { kind: 'lastWeek' }],
    ['son 1 ay', { kind: 'days', n: 30 }], ['son bir ayın', { kind: 'days', n: 30 }], ['1 aylık', { kind: 'days', n: 30 }], ['bir haftalık', { kind: 'days', n: 7 }], ['15 günlük', { kind: 'days', n: 15 }], ['iki haftalık', { kind: 'days', n: 14 }],
  ])('başka yazım: %s', (text, spec) => expect(parse(text)).toEqual({ spec, compare: false }));

  it('geçtiğimiz aya göre bir karşılaştırmadır', () => expect(parse('geçtiğimiz aya göre')).toEqual({ spec: { kind: 'month' }, compare: true }));

  it.each([
    'geçen ay ve önceki ay', 'geçen aydan önceki ay', 'geçtiğimiz yıl', 'geçtiğimiz günlerde', 'hafta içi', 'hafta içinde', 'bu ay günlük', 'yirmi beş günlük', 'elli günlük', 'her aylık', 'ilk 10 günlük', 'en yoğun 3 gün', 'mart 15 kategori',
    'yılbaşından', 'yılbaşı', 'yıldan', 'yılın', 'yıllarca', 'seneye', 'senenin', 'senelerce', 'martlarda', 'nisanınki', 'ocağa kadar', 'kasımımız', 'yılki', 'yılında', 'bayramda', 'ramazanın', 'ayda',
  ])('dönem sözcüğü ekiyle de tanınır, okunamayınca başka dönem verilmez: %s', (text) => expect(parse(text)).toBeNull());

  it.each(['Nişantaşı', 'Kasımpaşa', 'Ocakbaşı', 'Ekimoğlu', 'Yıldız', 'Yılmaz', 'Senem', 'Seneca', 'Bayrampaşa', 'son giderler', '3 garson', 'en büyük 5 gider', 'en çok satan 5 kategori'])(
    'dönem değildir: %s', (text) => expect(parse(text)).toEqual({ spec: undefined, compare: false }));

  it('saat aralığı Aralık ayı değildir', () => {
    for (const text of ['en yoğun saat aralığı hangisi', 'hangi saat aralığı daha kalabalık', 'yoğun saat aralıkları', 'saat aralığında']) expect([text, parse(text)]).toEqual([text, { spec: undefined, compare: false }]);
    expect(at('bu ay en yoğun saat aralığı', '2026-08-10')).toMatchObject({ label: 'Bu ay', from: '2026-08-01', to: '2026-08-10' });
    expect(parse('aralık ayında en yoğun saat aralığı')).toEqual({ spec: { kind: 'named', month: 12 }, compare: false });
    expect(parse('en yoğun saat Aralık ayında')).toEqual({ spec: { kind: 'named', month: 12 }, compare: false });
  });

  it('aynı dönemle karşılaştırma ve sayı içeren zararsız yazımlar okunur', () => {
    expect(parse('geçen ayın aynı dönemine göre')).toEqual({ spec: { kind: 'month' }, compare: true });
    expect(parse('önceki dönemle karşılaştır')).toEqual({ spec: undefined, compare: true });
    expect(parse('en yoğun üç saat')).toEqual({ spec: undefined, compare: false });
    expect(parse('ilk beş kategori')).toEqual({ spec: undefined, compare: false });
  });
});

describe('dönemin günleri', () => {
  it.each([
    ['bugün', 'Bugün', '2026-12-23', '2026-12-23', '2026-12-22', '2026-12-22'],
    ['dün', 'Dün', '2026-12-22', '2026-12-22', '2026-12-21', '2026-12-21'],
    ['bu hafta', 'Bu hafta', '2026-12-21', '2026-12-23', '2026-12-14', '2026-12-16'],
    ['geçen hafta', 'Geçen hafta', '2026-12-14', '2026-12-20', '2026-12-07', '2026-12-13'],
    ['bu ay', 'Bu ay', '2026-12-01', '2026-12-23', '2026-11-01', '2026-11-23'],
    ['geçen ay', 'Geçen ay', '2026-11-01', '2026-11-30', '2026-10-01', '2026-10-31'],
    ['bu yıl', 'Bu yıl', '2026-01-01', '2026-12-23', '2025-01-01', '2025-12-23'],
    ['son 7 gün', 'Son 7 gün', '2026-12-17', '2026-12-23', '2026-12-10', '2026-12-16'],
    ['son 6 ay', 'Son 6 ay', '2026-07-01', '2026-12-23', '2026-01-01', '2026-06-23'],
    ['mart', 'Mart 2026', '2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28'],
    ['aralık', 'Aralık 2026', '2026-12-01', '2026-12-23', '2026-11-01', '2026-11-23'],
    ['aralık 2025', 'Aralık 2025', '2025-12-01', '2025-12-31', '2025-11-01', '2025-11-30'],
    ['şubat 2024', 'Şubat 2024', '2024-02-01', '2024-02-29', '2024-01-01', '2024-01-31'],
  ])('%s', (text, label, from, to, prevFrom, prevTo) =>
    expect(at(text, TODAY)).toEqual({ label, from, to, running: to === TODAY, previous: { from: prevFrom, to: prevTo } }));

  it('ay adı en son geçen aydır, yıl başında geçen yıla döner', () => {
    expect(at('mart', '2027-02-10')).toMatchObject({ label: 'Mart 2026', from: '2026-03-01', to: '2026-03-31' });
    expect(at('şubat', '2027-02-10')).toMatchObject({ label: 'Şubat 2027', to: '2027-02-10', running: true });
    expect(at('geçen ay', '2027-01-05')).toMatchObject({ from: '2026-12-01', to: '2026-12-31', previous: { from: '2026-11-01', to: '2026-11-30' } });
    expect(at('bu ay', '2027-01-05')).toMatchObject({ previous: { from: '2026-12-01', to: '2026-12-05' } });
  });

  it('kısa aya denk gelen gün o ayın son günüdür', () => {
    expect(at('bu ay', '2027-03-31')).toMatchObject({ previous: { from: '2027-02-01', to: '2027-02-28' } });
    expect(at('bu yıl', '2028-02-29')).toMatchObject({ previous: { from: '2027-01-01', to: '2027-02-28' } });
  });

  it('pazar günü hafta pazartesiden başlar, pazartesi bir gündür', () => {
    expect(at('bu hafta', '2026-12-20')).toMatchObject({ from: '2026-12-14', to: '2026-12-20', previous: { from: '2026-12-07', to: '2026-12-13' } });
    expect(at('bu hafta', '2026-12-21')).toMatchObject({ from: '2026-12-21', to: '2026-12-21', previous: { from: '2026-12-14', to: '2026-12-14' } });
  });

  it('başlamamış dönem yoktur', () => {
    expect(at('ocak 2027', TODAY)).toBeNull();
    expect(at('mart 2028', TODAY)).toBeNull();
  });

  it('tarih yazımı ve gün sayısı', () => {
    expect(rangeText({ from: '2026-12-01', to: '2026-12-21' })).toBe('1 Aralık 2026 – 21 Aralık 2026');
    expect(rangeText({ from: '2026-12-21', to: '2026-12-21' })).toBe('21 Aralık 2026');
    expect(spanDays({ from: '2026-12-01', to: '2026-12-21' })).toBe(21);
  });
});
