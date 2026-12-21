import { packageNote, rankNotes, usageWindow } from './note-presets';

describe('hazır not sırası ve kapsamı (u-sadakat-qr 9)', () => {
  const rows = ['Acısız', 'Bol buz', 'Az pişmiş', 'Soğansız', 'Sade', 'Şekersiz', 'Limonlu'].map((text, i) => ({ id: 'n' + i, text, sortOrder: i }));

  it('kullanılmayanlar elle verilen sırada; en çok kullanılan ilk beş öne çıkar', () => {
    expect(rankNotes(rows, new Map()).map((r) => r.text)).toEqual(rows.map((r) => r.text));
    const usage = new Map([['n6', 9], ['n2', 4], ['n5', 4], ['n0', 1], ['n1', 1], ['n3', 1]]);
    // Eşit kullanımda elle verilen sıra korunur; altıncı kullanılan not öne alınmaz.
    expect(rankNotes(rows, usage).map((r) => r.text)).toEqual(['Limonlu', 'Az pişmiş', 'Şekersiz', 'Acısız', 'Bol buz', 'Soğansız', 'Sade']);
    expect(rankNotes(rows, usage, 1).map((r) => r.id)).toEqual(['n6', 'n0', 'n1', 'n2', 'n3', 'n4', 'n5']);
  });

  it('kullanım penceresi bugünün başında biter, 30 gün geriye gider', () => {
    const w = usageWindow(new Date('2026-12-21T15:30:00Z'));
    expect(w).toEqual({ gte: new Date('2026-11-21T00:00:00Z'), lt: new Date('2026-12-21T00:00:00Z') });
    expect(usageWindow(new Date('2026-12-21T23:59:59Z'))).toEqual(w);
  });

  it('pakette kapsam yalnız doluysa yazılır', () => {
    expect(packageNote({ id: 'a', text: 'Acısız', sortOrder: 0, itemIds: [], categoryIds: [] })).toEqual({ id: 'a', text: 'Acısız' });
    expect(packageNote({ id: 'a', text: 'Acısız', sortOrder: 0, itemIds: ['i'], categoryIds: ['c'] })).toEqual({ id: 'a', text: 'Acısız', itemIds: ['i'], categoryIds: ['c'] });
  });
});
