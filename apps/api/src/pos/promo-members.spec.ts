import { effectWindow } from './promo-members';

const TZ = 'Europe/Istanbul';
const at = (iso: string) => new Date(iso);
const promo = (extra: object = {}) => ({ createdAt: at('2027-03-01T09:00:00Z'), startsAt: null, endsAt: null, archivedAt: null, ...extra });

describe('kişiye özel kampanyanın karşılaştırma dönemi', () => {
  it('başladığı günden tam haftalar, hemen öncesindeki aynı sayıda günle; bugün girmez', () => {
    // 1 Mart'tan 17 Mart'a iki tam hafta dolmuştur.
    expect(effectWindow(promo(), at('2027-03-17T12:00:00Z'), TZ)).toEqual({ from: '2027-03-01', to: '2027-03-14', prevFrom: '2027-02-15', prevTo: '2027-02-28', days: 14 });
    expect(effectWindow(promo(), at('2027-12-17T12:00:00Z'), TZ)).toMatchObject({ days: 84, to: '2027-05-23' });
  });

  it('ilk hafta dolmadan hazır olacağı gün söylenir; ileri tarihli kampanyada başlangıcından sayılır', () => {
    expect(effectWindow(promo(), at('2027-03-07T20:59:00Z'), TZ)).toEqual({ readyOn: '2027-03-08' });
    expect(effectWindow(promo(), at('2027-03-07T21:01:00Z'), TZ)).toMatchObject({ days: 7 });
    expect(effectWindow(promo({ startsAt: at('2027-03-09T21:00:00Z') }), at('2027-03-12T12:00:00Z'), TZ)).toEqual({ readyOn: '2027-03-17' });
  });

  it('biten kampanyada bittiği güne kadar sayılır; bir hafta sürmeyen karşılaştırılmaz', () => {
    expect(effectWindow(promo({ endsAt: at('2027-03-14T21:00:00Z') }), at('2027-05-01T12:00:00Z'), TZ)).toMatchObject({ days: 14, to: '2027-03-14' });
    expect(effectWindow(promo({ endsAt: at('2027-03-05T21:00:00Z') }), at('2027-03-03T12:00:00Z'), TZ)).toBeNull();
    expect(effectWindow(promo({ archivedAt: at('2027-03-04T12:00:00Z') }), at('2027-05-01T12:00:00Z'), TZ)).toBeNull();
  });
});
