import { labelText } from '../i18n/label-text';
import { runWithRequestLanguage } from '../i18n/language';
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
    expect(staff.context).toMatchObject({ toplam: [null, 1], ozet: [{ deger: '@1', aciklama: '@1 · 3 fiş' }], notlar: ['@1 için eşik aşıldı.'] });
    expect(make({ columns: [c('label', 'Kategori')], rows: [{ label: 'İçecek' }] }).context.satirlar).toEqual([['İçecek']]);
  });

  it('elle yazılmış ödeme adı gizlenir; bilinen yöntem açık gider', () => {
    const rows = [{ label: 'Nakit', section: 'Ödeme tipi' }, { label: 'Veresiye Ahmet Yılmaz', section: 'Ödeme tipi' }];
    expect(make({ columns: [c('label', 'Ödeme')], rows }).context.satirlar).toEqual([['Nakit'], ['@1']]);
    expect(make({ columns: [c('section', 'Bölüm'), c('label', 'Kalem')], rows: [...rows, { label: 'Salon', section: 'Kanal' }] }).context.satirlar)
      .toEqual([['Ödeme tipi', 'Nakit'], ['Ödeme tipi', '@1'], ['Kanal', 'Salon']]);
    // Rapor adları soranın dilinde gelir; yöntem yine tanınır, elle yazılan ad yine gizlenir.
    const english = runWithRequestLanguage({ headers: { 'accept-language': 'en' } } as never, undefined, () => make({ columns: [c('label', 'Ödeme')], rows: [{ label: labelText('Nakit') }, { label: 'Veresiye Ahmet' }] }).context.satirlar);
    expect(english).toEqual([['Cash'], ['@1']]);
  });

  it('sayı olan masa adları açıklamadaki sayıları, uzun ad kısa adı bozmaz', () => {
    const names = [...Array.from({ length: 40 }, (_, i) => String(i + 1)), 'Ali', 'Ali Kaya (Bahçe)', 'B-4', 'Ayşe-Nur', 'a.*+?^${}[]|\\/b'];
    const r = make({
      columns: [c('table', 'Masa')], rows: names.map((table) => ({ table })),
      cards: [{ key: 'none', label: 'Masasız', value: 1, kind: 'number' as const, hint: '123 fiş (paket), Ali Kaya (Bahçe) ve Ali, Alinti, B-4, Ayşe-Nur, a.*+?^${}[]|\\/b' }],
    });
    expect(r.context.ozet[0]).toMatchObject({ aciklama: '123 fiş (paket), @42 ve @41, Alinti, @43, @44, @45' });
  });

  it('aynı adlı iki sütunun toplamı ayrı gider', () => {
    const r = make({ columns: [c('name', 'Ürün'), c('b1', 'Merkez', 'money'), c('b2', 'Merkez', 'money')], rows: [], totals: { b1: 10_000, b2: 25_000 } });
    expect(r.context.toplam).toEqual([null, 100, 250]);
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
