import { type ReasonUse, reasonSuggestions } from './reason-suggestions';

const SINCE = new Date('2026-12-01T00:00:00Z');
let n = 0;
const use = (over: Partial<ReasonUse> = {}): ReasonUse => ({ kind: 'VOID', reason: 'Diğer', note: null, day: '2027-02-01', ticketId: `t${n++}`, till: true, ...over });
/** Üç ayrı günde toplam `times` kez. */
const typed = (note: string, times = 5, over: Partial<ReasonUse> = {}) => Array.from({ length: times }, (_, i) => use({ note, day: `2027-02-0${(i % 3) + 1}`, ...over }));
const reason = (name: string, over: object = {}) => ({ id: name, kind: 'VOID', name, archived: false, needsNote: false, changedAt: new Date('2026-06-01T00:00:00Z'), ...over });
const texts = (uses: ReasonUse[], reasons: ReturnType<typeof reason>[] = []) => reasonSuggestions(uses, reasons, SINCE).suggestions.map((s) => s.text);

describe('"Diğer" altında elle yazılan sebepler', () => {
  it('yazımı farklı olsa da birlikte sayılır, en çok yazılan biçimiyle ve türüyle döner', () => {
    expect(reasonSuggestions([...typed('yanlış masa', 4), ...typed('Yanlis  masa.', 2), ...typed('kasa denemesi', 5, { kind: 'CANCEL' })], [], SINCE).suggestions)
      .toEqual([{ kind: 'VOID', text: 'yanlış masa', uses: 6, days: 3 }, { kind: 'CANCEL', text: 'kasa denemesi', uses: 5, days: 3 }]);
  });

  it('işletmenin "Diğer" yerine açtığı serbest sebep de sayılır', () => {
    expect(texts(typed('yanlış masa', 5, { reason: 'Açıklama yaz' }))).toEqual(['yanlış masa']);
    expect(texts(typed('yanlış masa', 5, { reason: 'Başka sebep' }))).toEqual(['yanlış masa']);
    expect(texts(typed('yanlış masa', 5, { reason: 'Başka masaya taşındı' }))).toEqual([]);
  });

  it('bir adisyonda toplu yapılan işlem bir kez sayılır', () => {
    expect(texts(typed('yanlış masa', 9, { ticketId: 'ayni' }))).toEqual([]);
  });

  it('adı belli sebebin açıklaması, seyrek ve tek günlük yazı önerilmez', () => {
    expect(texts([...typed('çocuk döktü', 9, { reason: 'Müşteri vazgeçti' }), ...typed('yanlış masa', 4), ...typed('elektrik kesildi', 9, { day: '2027-02-01' })])).toEqual([]);
  });

  it('listede ya da arşivde olan sebep yalnız kendi türünde elenir', () => {
    expect(texts(typed('yanlis masa'), [reason('Yanlış masa')])).toEqual([]);
    expect(texts(typed('yanlış masa'), [reason('Yanlış masa', { archived: true })])).toEqual([]);
    expect(texts(typed('yanlış masa'), [reason('Yanlış masa', { kind: 'TREAT' })])).toEqual(['yanlış masa']);
  });

  it('hazır listede olan sebep, işletme kendi listesini kurmadıysa önerilmez', () => {
    expect(texts(typed('geç geldi'))).toEqual([]);
    expect(texts(typed('geç geldi'), [reason('Müşteri vazgeçti')])).toEqual(['geç geldi']);
  });

  it('bir şey anlatmayan yazı, telefon ve panelden ya da sistemden yazılan açıklama önerilmez', () => {
    expect(texts([...typed('iptal'), ...typed('...'), ...typed('diğer'), ...typed('0532 111 22 33 aradı'), ...typed('12345'), ...typed('Adisyon notu: pencere kenarı'), ...typed('uygulama siparişi', 9, { till: false })])).toEqual([]);
  });
});

describe('hiç seçilmeyen sebepler', () => {
  const list = [reason('Yanlış giriş'), reason('Geç geldi'), reason('Diğer')];
  const many = (name: string, count = 30) => Array.from({ length: count }, () => use({ reason: name }));
  const unused = (uses: ReasonUse[], reasons = list) => reasonSuggestions(uses, reasons, SINCE).unused.map((r) => r.name);

  it('tür yeterince kullanıldıysa seçilmeyen sebep söylenir; "Diğer" kalır', () => {
    expect(unused(many('yanlış giriş'))).toEqual(['Geç geldi']);
    expect(unused(many('yanlış giriş', 29))).toEqual([]);
    // Toplu işlem her kaleme ayrı satır yazar; adisyon bir kez sayılır.
    expect(unused(many('yanlış giriş').map((u) => ({ ...u, ticketId: 'ayni' })))).toEqual([]);
    expect(unused(many('yanlış giriş'), [...list, reason('Kendi cümlenizle', { needsNote: true })])).toEqual(['Geç geldi']);
  });

  it('yeni eklenen ya da değişen, arşivdeki ve stokla ortak zayi sebebi söylenmez', () => {
    expect(unused(many('Yanlış giriş'), [reason('Yanlış giriş'), reason('Yeni', { changedAt: new Date('2027-01-15T00:00:00Z') }), reason('Eski', { archived: true })])).toEqual([]);
    expect(unused(many('Döküldü').map((u) => ({ ...u, kind: 'WASTE' as const })), [reason('Bayat', { kind: 'WASTE' })])).toEqual([]);
  });

  it('hepsi seçilmemişse hiçbiri söylenmez: liste boşalınca hazır liste geri gelirdi', () => {
    expect(unused(many('Eski ad'), [reason('Yanlış giriş'), reason('Geç geldi')])).toEqual([]);
  });
});
