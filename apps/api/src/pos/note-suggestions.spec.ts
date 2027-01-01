import { type NoteDay, noteSuggestions } from './note-suggestions';

const TODAY = '2027-03-01';
const row = (note: string, day: number, over: Partial<NoteDay> = {}): NoteDay => ({ note, day: `2027-02-${String(day).padStart(2, '0')}`, item: 'Köfte', uses: 2, ...over });
const days = (note: string, over: Partial<NoteDay> = {}) => [1, 2, 3].map((d) => row(note, d, over));
const preset = (text: string, over: object = {}) => ({ id: text, text, archived: false, changedDay: '2026-10-01', ...over });
const texts = (rows: NoteDay[], presets: ReturnType<typeof preset>[] = []) => noteSuggestions(rows, presets, TODAY).suggestions.map((s) => s.text);

describe('sık yazılan notlar', () => {
  it('büyük küçük harf ve noktalama ayırmadan sayılır; en çok yazılan biçim ve ürünler döner', () => {
    expect(noteSuggestions([...days('az pişmiş'), ...days('Az  Pişmiş.', { uses: 3, item: 'Biftek' }), row('AZ PİŞMİŞ', 4, { uses: 1 })], [], TODAY).suggestions)
      .toEqual([{ text: 'Az Pişmiş', uses: 16, days: 4, items: ['Biftek', 'Köfte'] }]);
  });

  it('kasanın ayracıyla birleşen notlar ayrı sayılır; virgülden bölünmez', () => {
    expect(texts([...days('soğansız · acılı'), ...days('acılı · 1,5 porsiyon')])).toEqual(['acılı', '1,5 porsiyon', 'soğansız']);
    expect(texts([...days('soğan, domates olmasın'), ...days('fıstık, ceviz alerjisi var')])).toEqual(['fıstık, ceviz alerjisi var', 'soğan, domates olmasın']);
  });

  it('QR menünün yazdığı misafir adı önerilmez, yanındaki not sayılır', () => {
    expect(texts([...days('Ad: Ayşe'), ...days('Ad: Ayşe · az tuzlu')])).toEqual(['az tuzlu']);
  });

  it('yazımı düzeltilen hazır notun eski yazımı önerilmez', () => {
    expect(texts(days('az pismis'), [preset('Az pişmiş')])).toEqual([]);
  });

  it('hazır notu olan, arşive kaldırılmış, seyrek ve tek günlük not önerilmez', () => {
    expect(texts([...days('Soğansız'), ...days('acısız')], [preset('soğansız'), preset('Acısız', { archived: true })])).toEqual([]);
    expect(texts([row('tuzsuz', 1, { uses: 40 }), row('tuzsuz', 2), ...days('az tuzlu', { uses: 1 })])).toEqual([]);
    // Hazır notun kendi virgülü onu bölmez.
    expect(texts(days('Az pişmiş, yağsız'), [preset('Az pişmiş, yağsız')])).toEqual([]);
  });

  it('telefon yazılan, çok kısa ve hazır nota sığmayan metin önerilmez', () => {
    expect(texts([...days('ara 0532 111 22 33'), ...days('0532.111.22.33'), ...days('ok'), ...days('u'.repeat(61))])).toEqual([]);
  });

  it('bir süredir hiç geçmeyen hazır not yazılır; yeni not ve not yazılmayan işletme hariç', () => {
    const presets = [preset('Bol buzlu'), preset('Acılı'), preset('Yeni', { changedDay: '2027-02-20' }), preset('Eski', { archived: true })];
    expect(noteSuggestions([1, 2, 3, 4].map((d) => row('çok acılı olsun', d, { uses: 5 })), presets, TODAY).unused).toEqual([{ id: 'Bol buzlu', text: 'Bol buzlu' }]);
    expect(noteSuggestions(days('acılı'), presets, TODAY).unused).toEqual([]);
  });

  it('masaya yazılan hazır not kullanılmış sayılır ama önerilmez', () => {
    const rows = [1, 2, 3, 4].map((d) => row('acılı', d, { uses: 5 })), presets = [preset('Doğum günü masası'), preset('Acılı')];
    expect(noteSuggestions(rows, presets, TODAY).unused).toHaveLength(1);
    expect(noteSuggestions(rows, presets, TODAY, ['Doğum günü masası, pasta 21.00'])).toEqual({ suggestions: [], unused: [] });
  });
});
