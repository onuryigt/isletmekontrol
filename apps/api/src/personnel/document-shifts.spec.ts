import { daysWithoutDocument } from './document-shifts';

describe('vardiya günü belgesi olmayan', () => {
  const days = ['2027-01-06', '2027-01-04', '2027-01-05', '2027-01-06'];
  it('belge yoksa bütün günler, gün sırasıyla ve bir kez', () => expect(daysWithoutDocument(undefined, days)).toEqual(['2027-01-04', '2027-01-05', '2027-01-06']));
  it('bittiği gün hâlâ geçerli, ertesi gün değil', () => expect(daysWithoutDocument('2027-01-05', days)).toEqual(['2027-01-06']));
  it('süresiz belge ve geç biten belge sorun değil', () => {
    expect(daysWithoutDocument(null, days)).toEqual([]);
    expect(daysWithoutDocument('2027-02-01', days)).toEqual([]);
  });
});
