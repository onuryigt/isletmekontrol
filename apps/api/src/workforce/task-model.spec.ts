import { average, completionBlock, finishedOnTime, mergeChecklist, newChecklist, pct, readChecklist, readItemDefs, waitingHours } from './task-model';

describe('görev modeli (43. aşama)', () => {
  it('eski kontrol listesi kayıtları sırasından kimlik alır, yeni alanlar varsayılanla gelir', () => {
    const items = readChecklist([{ text: 'Işıklar', done: true }, { text: 'Kasa', done: false }, 'bozuk', null]);
    expect(items).toEqual([
      { id: 'i0', text: 'Işıklar', done: true, photoRequired: false, note: null, doneAt: null, doneByName: null },
      { id: 'i1', text: 'Kasa', done: false, photoRequired: false, note: null, doneAt: null, doneByName: null },
    ]);
    expect(readChecklist('x')).toEqual([]);
  });

  it('madde tanımları: düz metin ve fotoğraf isteyen madde birlikte okunur', () => {
    expect(readItemDefs(['  Zemin  ', { text: 'Tezgah', photoRequired: true }, '', { text: '  ' }, 5])).toEqual([
      { text: 'Zemin', photoRequired: false },
      { text: 'Tezgah', photoRequired: true },
    ]);
    const list = newChecklist(readItemDefs(['Zemin', { text: 'Tezgah', photoRequired: true }]));
    expect(list.map((i) => [i.text, i.done, i.photoRequired])).toEqual([
      ['Zemin', false, false],
      ['Tezgah', false, true],
    ]);
    expect(new Set(list.map((i) => i.id)).size).toBe(2);
  });

  it('düzenlemede kimliği verilen madde notunu korur, yeni madde eklenir, çıkarılan gider', () => {
    const prev = readChecklist([
      { id: 'a', text: 'Zemin', done: true, note: 'silindi', doneAt: '2027-01-05T08:00:00.000Z', doneByName: 'Ayşe' },
      { id: 'b', text: 'Tezgah', done: false },
    ]);
    const next = mergeChecklist(prev, [{ id: 'a', text: 'Zemin ve paspas' }, { text: 'Camlar', photoRequired: true }]);
    expect(next).toHaveLength(2);
    expect(next[0]).toMatchObject({ id: 'a', text: 'Zemin ve paspas', done: true, note: 'silindi', doneByName: 'Ayşe' });
    expect(next[1]).toMatchObject({ text: 'Camlar', done: false, photoRequired: true, note: null });
    expect(next[1].id).not.toBe('b');
    // İşareti kaldırılan maddenin "kim, ne zaman" bilgisi de gider.
    expect(mergeChecklist(prev, [{ id: 'a', text: 'Zemin', done: false }])[0]).toMatchObject({ done: false, doneAt: null, doneByName: null });
  });

  it('tamamlama koşulları: görev fotoğrafı, madde fotoğrafı, açıklama', () => {
    const checklist = readChecklist([{ id: 'a', text: 'Tezgah', photoRequired: true }, { id: 'b', text: 'Zemin' }]);
    const base = { photoRequired: false, noteRequired: false, photos: [], checklist: [], note: null };
    expect(completionBlock(base)).toBeNull();
    expect(completionBlock({ ...base, photoRequired: true })?.code).toBe('PHOTO_REQUIRED');
    // Maddeye eklenen fotoğraf görevin fotoğraf şartını da karşılar.
    expect(completionBlock({ ...base, photoRequired: true, photos: [{ itemId: 'a' }] })).toBeNull();
    expect(completionBlock({ ...base, checklist })?.code).toBe('ITEM_PHOTO_REQUIRED');
    expect(completionBlock({ ...base, checklist, photos: [{ itemId: null }] })?.message).toContain('"Tezgah"');
    expect(completionBlock({ ...base, checklist, photos: [{ itemId: 'a' }] })).toBeNull();
    expect(completionBlock({ ...base, noteRequired: true, note: '  ' })?.code).toBe('NOTE_REQUIRED');
    expect(completionBlock({ ...base, noteRequired: true, note: 'Yapıldı' })).toBeNull();
  });

  it('zamanında bitiş, bekleme süresi, oran ve ortalama', () => {
    const due = new Date('2027-01-05T09:00:00Z');
    expect(finishedOnTime({ dueAt: due, completedAt: new Date('2027-01-05T08:59:00Z') })).toBe(true);
    expect(finishedOnTime({ dueAt: due, completedAt: new Date('2027-01-05T09:01:00Z') })).toBe(false);
    expect(finishedOnTime({ dueAt: null, completedAt: new Date() })).toBe(true);
    expect(waitingHours(new Date('2027-01-05T09:00:00Z'), new Date('2027-01-07T10:30:00Z'))).toBe(49);
    expect(pct(1, 3)).toBe(33);
    expect(pct(0, 0)).toBe(0);
    expect(average([4, 5, 4])).toBe(4.3);
    expect(average([])).toBeNull();
  });
});
