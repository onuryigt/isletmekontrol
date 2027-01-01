import { doubleExpenses, type ExpenseFact } from './double-expenses';

let n = 0;
const e = (day: string, over: Partial<ExpenseFact> = {}): ExpenseFact => ({ id: `e${String(++n).padStart(4, '0')}`, categoryId: 'k', supplierId: null, supplierName: null, note: null, amount: 30_000, day: `2026-12-${day}`, source: 'MANUAL', confirmed: false, ...over });
const ask = (list: ExpenseFact[], from = '2026-11-01') => doubleExpenses(list, from).map(([a, b]) => [a.day.slice(5), b.day.slice(5)]);

describe('iki kez yazılmış olabilecek gider', () => {
  it('fatura ya da sabit ödeme ile elle yazılan arasında on gün, elle yazılan ikisi arasında bir gün olabilir', () => {
    expect(ask([e('05', { source: 'INVOICE' }), e('15')])).toEqual([['12-05', '12-15']]);
    expect(ask([e('05', { source: 'RECURRING' }), e('16')])).toEqual([]);
    expect(ask([e('05'), e('06')])).toEqual([['12-05', '12-06']]);
    expect(ask([e('05'), e('07')])).toEqual([]);
    expect(ask([e('05', { source: 'POS' }), e('05', { source: 'CLOSING' })])).toHaveLength(1);
    expect(ask([e('05', { source: 'RECURRING' }), e('05', { source: 'RECURRING' })])).toEqual([]);
  });

  it('tedarikçi ayrıysa sorulmaz; adı kısa yazılmış olabilir; ne kategori ne tedarikçi tutuyorsa tutar yuvarlak olmamalı', () => {
    const invoice = (over: object) => e('05', { source: 'INVOICE', supplierId: 's1', supplierName: 'METRO GROSMARKET A.Ş.', ...over });
    expect(ask([invoice({}), e('06', { supplierName: 'Metro', categoryId: 'x' })])).toHaveLength(1);
    expect(ask([invoice({}), e('06', { supplierName: 'Bim' })])).toEqual([]);
    expect(ask([invoice({}), e('06', { supplierId: 's2', supplierName: 'Metro' })])).toEqual([]);
    expect(ask([invoice({}), e('06', { categoryId: 'x' })])).toEqual([]);
    expect(ask([invoice({ amount: 31_247 }), e('06', { categoryId: 'x', amount: 31_247 })])).toHaveLength(1);
  });

  it('elle yazılan ikisinin açıklaması ayrıysa yuvarlak tutar sorulmaz; faturanın açıklamasına bakılmaz', () => {
    expect(ask([e('05', { note: 'Fırın ödemesi' }), e('06', { note: 'Manav ödemesi' })])).toEqual([]);
    expect(ask([e('05', { note: 'Fırın ödemesi' }), e('06', { note: 'fırın' })])).toHaveLength(1);
    expect(ask([e('05', { note: 'Fırın ödemesi' }), e('06')])).toHaveLength(1);
    expect(ask([e('05', { note: 'Fırın', amount: 31_247 }), e('05', { note: 'Ekmek', amount: 31_247 })])).toHaveLength(1);
    expect(ask([e('05', { source: 'INVOICE', note: 'Aralık dönemi' }), e('06', { note: 'Elektrik' })])).toHaveLength(1);
  });

  it('düzenli yazılan gider sorulmaz; günde bir yazılan iki kez yazılırsa sorulur', () => {
    const daily = ['01', '02', '03', '04', '05', '06', '07'].map((d) => e(d));
    expect(ask(daily)).toEqual([]);
    expect(ask([...daily, e('04')])).toEqual([['12-04', '12-04']]);
    expect(ask([...daily, e('04'), e('02')])).toEqual([]);
    const weekly = ['01', '08', '15', '22'].map((d) => e(d));
    expect(ask([...weekly, e('16')])).toEqual([['12-15', '12-16']]);
  });

  it('kira her ay hem sabit maliyetten hem elle yazılıyorsa her ay sorulur', () => {
    const rent = [8, 9, 10, 11, 12].flatMap((m) => [e('01', { day: `2026-${String(m).padStart(2, '0')}-01`, source: 'RECURRING' }), e('01', { day: `2026-${String(m).padStart(2, '0')}-04` })]);
    expect(ask(rent)).toEqual([['12-01', '12-04'], ['11-01', '11-04']]);
  });

  it('ikisi de doğru denen sorulmaz, üçüncüsü yazılırsa sorulur; küçük ve eski gider sorulmaz', () => {
    const ok = [e('05', { confirmed: true }), e('05', { confirmed: true })];
    expect(ask(ok)).toEqual([]);
    expect(ask([...ok, e('06')])).toHaveLength(1);
    expect(ask([e('05', { amount: 9_999 }), e('05', { amount: 9_999 })])).toEqual([]);
    expect(ask([e('05'), e('05')], '2026-12-06')).toEqual([]);
  });

  it('bir kayıt tek çiftte sorulur, en yakın günlü olanla', () => {
    expect(ask([e('01', { source: 'INVOICE' }), e('06'), e('03')])).toEqual([['12-01', '12-03']]);
  });
});
