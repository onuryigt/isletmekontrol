import type { Col, ColKind } from '../sales/sales-depth.service';
import { commentContext, type CommentInput } from './report-comment';

const c = (key: string, label: string, kind: ColKind = 'text'): Col => ({ key, label, kind });
const make = (o: Partial<CommentInput>) => commentContext({ title: 'Rapor', currency: 'TRY', columns: [], rows: [], branchCount: 1, filters: [], ...o });

describe('modele giden rapor', () => {
  it('kişi ve not sütunları im olur, yanıtta geri gelir; ürün ve şube açık gider', () => {
    const r = make({
      columns: [c('receipt', 'Fiş no'), c('branch', 'Şube'), c('name', 'Ürün'), c('removedBy', 'Silen'), c('note', 'Not'), c('yeniSutun', 'Yeni'), c('amount', 'Tutar', 'money')],
      rows: [
        { receipt: 'F-1', branch: 'Merkez', name: 'Çay', removedBy: 'Ece Tan', note: 'Ali Bey istemedi', yeniSutun: 'Can Er', amount: 12_345 },
        { receipt: 'F-2', branch: 'Merkez', name: 'Su', removedBy: 'Ece Tan', note: null, yeniSutun: '', amount: null },
      ],
    });
    const sent = JSON.stringify(r.context);
    for (const hidden of ['Ece Tan', 'Ali Bey', 'Can Er', 'F-1']) expect(sent).not.toContain(hidden);
    expect(r.context.sutunlar).toEqual(['Şube', 'Ürün', 'Silen', 'Not', 'Yeni', 'Tutar']);
    expect(r.context.satirlar).toEqual([['Merkez', 'Çay', '@1', '@2', '@3', 123.45], ['Merkez', 'Su', '@1', null, null, null]]);
    expect(r.reveal('@1 en çok silen; @12 bilinmiyor.')).toBe('Ece Tan en çok silen; @12 bilinmiyor.');
  });

  it('kırılım kişiye göreyse ilk sütun gizlenir; kart ve notlardaki adlar da değişir', () => {
    const rows = [{ label: 'Ece Tan', net: 100 }];
    const cards = [{ key: 'top', label: 'En çok satan', value: 'Ece Tan', kind: 'text' as const, hint: 'Ece Tan · 3 fiş' }];
    const staff = make({ columns: [c('label', 'Garson'), c('net', 'Ciro', 'money')], rows, totals: { label: 'Toplam', net: 100 }, cards, notes: ['Ece Tan için eşik aşıldı.'] });
    expect(JSON.stringify(staff.context)).not.toContain('Ece');
    expect(staff.context).toMatchObject({ toplam: { Ciro: 1 }, ozet: [{ deger: '@1', aciklama: '@1 · 3 fiş' }], notlar: ['@1 için eşik aşıldı.'] });
    expect(make({ columns: [c('label', 'Kategori')], rows: [{ label: 'İçecek' }] }).context.satirlar).toEqual([['İçecek']]);
  });

  it('satır türüne göre birim; bölüm tabloları da gizlenir', () => {
    const r = make({
      columns: [c('label', 'Kalem'), c('a', '1 Ocak', 'rowkind')],
      rows: [{ label: 'Ciro', a: 5_000, _kind: 'money' }, { label: 'Fiş', a: 7, _kind: 'number' }],
      sections: [{ title: 'Kişiler', columns: [c('label', 'Silen'), c('n', 'Adet', 'number')], rows: [{ label: 'Ece Tan', n: 2 }] }],
    });
    expect(r.context.satirlar).toEqual([['Ciro', 50], ['Fiş', 7]]);
    expect(r.context.bolumler).toEqual([{ baslik: 'Kişiler', sutunlar: ['Silen', 'Adet'], satirlar: [['@1', 2]] }]);
  });

  it('uzun rapor kısalır ve kaç satırın gittiği yazılır', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ name: `Ürün ${i} ${'x'.repeat(900)}` }));
    const r = make({ columns: [c('name', 'Ürün')], rows, count: 5_000 });
    expect(JSON.stringify(r.context).length).toBeLessThan(41_000);
    expect(r).toMatchObject({ rowsUsed: 40, rowCount: 5_000 });
    expect(r.context).toMatchObject({ gonderilenSatir: 40, satirSayisi: 5_000 });
  });
});
