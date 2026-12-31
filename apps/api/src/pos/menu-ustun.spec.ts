import { deviationBp } from './menu-insights.service';
import { reachState, TERMINAL_STALE_MS } from './version-reach';
import { categoryClosedText, type VisibilityCategory } from './qr/visibility';
import { yesNoCell } from './catalog-tools.service';
import { reopenInstant } from './stock-out-reopen';

const cat = (id: string, parentId: string | null, visibleFrom: string | null = null, visibleTo: string | null = null): VisibilityCategory => ({ id, parentId, name: id, showOnQr: true, showOnKiosk: true, visibleFrom, visibleTo });

describe('M10 kategori görünme saatleri', () => {
  const tz = 'Europe/Istanbul';
  // 2027-03-01 06:30 İstanbul = 03:30Z
  const early = new Date('2027-03-01T03:30:00Z');
  const breakfast = new Date('2027-03-01T05:00:00Z'); // 08:00
  const cats = [cat('kahvalti', null, '07:00', '11:00'), cat('yumurta', 'kahvalti'), cat('gece', null, '22:00', '02:00'), cat('serbest', null)];

  it('aralık dışında metin döner, içinde null; alt kategori üstün aralığına uyar', () => {
    expect(categoryClosedText(cats, 'kahvalti', early, tz)).toBe('07:00–11:00');
    expect(categoryClosedText(cats, 'yumurta', early, tz)).toBe('07:00–11:00');
    expect(categoryClosedText(cats, 'yumurta', breakfast, tz)).toBeNull();
    expect(categoryClosedText(cats, 'serbest', early, tz)).toBeNull();
    expect(categoryClosedText(cats, null, early, tz)).toBeNull();
  });

  it('gece yarısını aşan aralık', () => {
    expect(categoryClosedText(cats, 'gece', new Date('2027-03-01T20:30:00Z'), tz)).toBeNull(); // 23:30
    expect(categoryClosedText(cats, 'gece', new Date('2027-03-01T22:30:00Z'), tz)).toBeNull(); // 01:30
    expect(categoryClosedText(cats, 'gece', new Date('2027-03-01T09:00:00Z'), tz)).toBe('22:00–02:00'); // 12:00
  });
});

describe('M20 tükendi açılış anı', () => {
  const tz = 'Europe/Istanbul';
  const now = new Date('2027-03-01T10:00:00Z'); // 13:00 İstanbul

  it('bugün ve yarın şube saatiyle', () => {
    expect(reopenInstant(now, tz, '18:00', false).toISOString()).toBe('2027-03-01T15:00:00.000Z');
    expect(reopenInstant(now, tz, '06:00', true).toISOString()).toBe('2027-03-02T03:00:00.000Z');
  });

  it('geçmiş saat ve bozuk biçim reddedilir', () => {
    expect(() => reopenInstant(now, tz, '09:00', false)).toThrow(/yarın/);
    expect(() => reopenInstant(now, tz, '9', false)).toThrow(/SS:DD/);
  });
});

describe('M15 ulaşma durumu, M23 sapma, M6 Evet/Hayır', () => {
  const published = new Date('2027-03-01T10:00:00Z');
  const now = new Date('2027-03-01T10:05:00Z');

  it('yayından sonra paketi çeken ulaştı, yakın zamanda görülen bekliyor, uzun süre sessiz çevrimdışı', () => {
    expect(reachState({ catalogFetchedAt: new Date('2027-03-01T10:01:00Z'), lastSeenAt: null }, published, now)).toBe('REACHED');
    expect(reachState({ catalogFetchedAt: new Date('2027-03-01T09:59:00Z'), lastSeenAt: null }, published, now)).toBe('WAITING');
    expect(reachState({ catalogFetchedAt: new Date(now.getTime() - TERMINAL_STALE_MS - 1), lastSeenAt: null }, published, now)).toBe('OFFLINE');
    expect(reachState({ catalogFetchedAt: null, lastSeenAt: null }, published, now)).toBe('OFFLINE');
  });

  it('sapma on binde; varsayılan 0 ise yok', () => {
    expect(deviationBp(10_800, 9_000)).toBe(2000);
    expect(deviationBp(8_100, 9_000)).toBe(-1000);
    expect(deviationBp(100, 0)).toBeNull();
  });

  it('Evet/Hayır hücresi', () => {
    expect(yesNoCell('Evet')).toBe(true);
    expect(yesNoCell('HAYIR')).toBe(false);
    expect(yesNoCell('')).toBeUndefined();
    expect(yesNoCell(null)).toBeUndefined();
    expect(yesNoCell('belki')).toBeNull();
  });
});
