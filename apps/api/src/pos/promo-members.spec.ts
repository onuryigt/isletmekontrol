import { effectWindow, openSpans } from './promo-members';

const TZ = 'Europe/Istanbul';
const at = (iso: string) => new Date(iso);
const span = (from: string, to?: string) => ({ from: at(from), to: to ? at(to) : null });
const promo = (extra: object = {}) => ({ spans: [span('2027-03-01T09:00:00Z')], startsAt: null, endsAt: null, ...extra });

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
    expect(effectWindow(promo({ spans: [span('2027-03-01T09:00:00Z', '2027-03-04T12:00:00Z')] }), at('2027-05-01T12:00:00Z'), TZ)).toBeNull();
  });

  it('kapalı geçen günler sayılmaz: hiç açılmayan, sonradan açılan ve kısa süre açık kalan', () => {
    const made = { createdAt: at('2027-03-01T09:00:00Z'), archivedAt: null };
    const flip = (iso: string, before: boolean) => ({ at: at(iso), action: 'pos.promotion_toggled', changes: { active: { before, after: !before } } });
    expect(openSpans({ ...made, active: false }, [])).toEqual([]);
    expect(effectWindow(promo({ spans: [] }), at('2027-03-22T12:00:00Z'), TZ)).toBeNull();
    const late = openSpans({ ...made, active: true }, [flip('2027-03-15T09:00:00Z', false)]);
    expect(late).toEqual([span('2027-03-15T09:00:00Z')]);
    expect(effectWindow(promo({ spans: late }), at('2027-03-22T12:00:00Z'), TZ)).toMatchObject({ from: '2027-03-15', days: 7 });
    const brief = openSpans({ ...made, active: false }, [flip('2027-03-04T09:00:00Z', true)]);
    expect(brief).toEqual([span('2027-03-01T09:00:00Z', '2027-03-04T09:00:00Z')]);
    expect(effectWindow(promo({ spans: brief }), at('2027-06-01T12:00:00Z'), TZ)).toBeNull();
    const twice = openSpans({ ...made, active: true }, [flip('2027-03-04T09:00:00Z', true), flip('2027-03-20T09:00:00Z', false)]);
    expect(twice).toEqual([span('2027-03-01T09:00:00Z', '2027-03-04T09:00:00Z'), span('2027-03-20T09:00:00Z')]);
    expect(effectWindow(promo({ spans: twice }), at('2027-03-22T12:00:00Z'), TZ)).toEqual({ readyOn: '2027-03-27' });
    // Önceki dönem ilk açılıştan önce biter; 1-4 Mart kampanyalı günleri kıyasa girmez.
    expect(effectWindow(promo({ spans: twice }), at('2027-03-28T12:00:00Z'), TZ)).toMatchObject({ from: '2027-03-20', to: '2027-03-26', prevFrom: '2027-02-22', prevTo: '2027-02-28' });
  });

  it('arşivde geçen süre de kapalıdır', () => {
    expect(openSpans({ createdAt: at('2027-03-01T09:00:00Z'), active: true, archivedAt: null }, [
      { at: at('2027-03-10T09:00:00Z'), action: 'pos.promotion_archived' }, { at: at('2027-03-12T09:00:00Z'), action: 'pos.promotion_restored' },
    ])).toEqual([span('2027-03-01T09:00:00Z', '2027-03-10T09:00:00Z'), span('2027-03-12T09:00:00Z')]);
  });

  it('önceki dönem üyelerin yarısının üye olmadığı günlere uzamaz', () => {
    const since = [at('2027-01-01T09:00:00Z'), at('2027-02-14T09:00:00Z'), at('2027-02-27T09:00:00Z')];
    expect(effectWindow(promo(), at('2027-03-30T12:00:00Z'), TZ, since)).toMatchObject({ days: 14, prevFrom: '2027-02-15' });
    expect(effectWindow(promo(), at('2027-03-30T12:00:00Z'), TZ, [at('2027-02-28T09:00:00Z')])).toMatchObject({ days: 7 });
  });
});
