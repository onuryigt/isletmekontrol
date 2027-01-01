import { MIN_GROUP, type ResultRow, summarize } from './results';

const TZ = 'Europe/Istanbul';
const NOW = new Date('2027-03-10T12:00:00Z');
/** 1 Mart 2027 pazartesi, 19.30. */
const AT = new Date('2027-03-01T16:30:00Z');
const row = (over: Partial<ResultRow> = {}): ResultRow => ({ status: 'SEATED', partySize: 2, startsAt: AT, endsAt: new Date(AT.getTime() + 7_200_000), createdAt: AT, seatedAt: AT, online: false, queued: false, ...over });
const times = (n: number, over: Partial<ResultRow> = {}) => Array.from({ length: n }, () => row(over));
const sum = (rows: ResultRow[], dayShift = 0) => summarize(rows, { now: NOW, timeZone: TZ, dayShift });

describe('rezervasyonların sonucu', () => {
  it('gelen, gelmeyen ve iptal ayrılır; istek, ret ve adisyonu iptal edilen sayılmaz', () => {
    const r = sum([
      ...times(3), ...times(2, { status: 'NO_SHOW', partySize: 4 }), row({ status: 'CANCELLED' }), row({ status: 'REJECTED' }), row({ status: 'PENDING' }), row({ undone: true }),
      row({ status: 'CONFIRMED' }), row({ status: 'CONFIRMED', endsAt: new Date(NOW.getTime() + 60_000) }),
    ]);
    expect(r).toMatchObject({ came: 3, guests: 6, noShow: 2, lostGuests: 8, cancelled: 1, unmarked: 1 });
  });

  it('bekleme listesi ayrı sayılır: oturan, vazgeçen ve ortanca bekleme', () => {
    const wait = (minutes: number) => row({ queued: true, seatedAt: new Date(AT.getTime() + minutes * 60_000) });
    const r = sum([wait(5), wait(10), wait(40), row({ queued: true, status: 'CANCELLED', seatedAt: null }), row({ status: 'WAITING', seatedAt: null }), row({ status: 'WAITING', endsAt: new Date(NOW.getTime() + 60_000) })]);
    expect(r).toMatchObject({ came: 0, cancelled: 0, queue: { seated: 3, left: 1, unmarked: 1, minutes: 10 } });
    expect(sum(times(1)).queue).toBeNull();
  });

  it('çok gelinmeyen grup söylenir: genel oranın belirgin üstünde ve yeterli kayıtla', () => {
    const early = new Date(AT.getTime() - 9 * 86_400_000);
    const r = sum([...times(40), ...times(2, { status: 'NO_SHOW' }), ...times(6, { createdAt: early }), ...times(6, { status: 'NO_SHOW', createdAt: early })]);
    expect(r.worst).toEqual([{ kind: 'LEAD', key: 'LONG', total: 12, noShow: 6 }]);
  });

  it('az kayıtlı grup ve herkese yakın oran söylenmez', () => {
    const early = new Date(AT.getTime() - 9 * 86_400_000);
    expect(sum([...times(40), ...times(MIN_GROUP - 1, { status: 'NO_SHOW', createdAt: early })]).worst).toEqual([]);
    expect(sum([...times(10), ...times(10, { status: 'NO_SHOW' })]).worst).toEqual([]);
  });

  it('gün iş günüdür, saat şubenin saatidir', () => {
    // Salı 00.30 (İstanbul); iş günü 04.00'te döner, pazartesinin kaydıdır.
    const late = new Date('2027-03-01T21:30:00Z');
    const miss = { status: 'NO_SHOW', startsAt: late, createdAt: late };
    const r = sum([...times(30, { startsAt: new Date('2027-03-04T16:30:00Z'), createdAt: new Date('2027-03-04T16:30:00Z') }), ...times(10, miss)], 240);
    expect(r.worst).toEqual(expect.arrayContaining([{ kind: 'DAY', key: '1', total: 10, noShow: 10 }, { kind: 'HOUR', key: '0', total: 10, noShow: 10 }]));
  });

  it('işaretsiz çoksa oran ve grup yazılmaz', () => {
    const early = new Date(AT.getTime() - 9 * 86_400_000);
    const rows = [...times(40), ...times(2, { status: 'NO_SHOW' }), ...times(6, { createdAt: early }), ...times(6, { status: 'NO_SHOW', createdAt: early })];
    expect(sum([...rows, ...times(10, { status: 'CONFIRMED' })])).toMatchObject({ measured: true, worst: [{ key: 'LONG' }] });
    expect(sum([...rows, ...times(12, { status: 'CONFIRMED' })])).toMatchObject({ measured: false, unmarked: 12, worst: [] });
  });

  it('düzen yokken rastlantıyla grup söylenmez', () => {
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const noisy = Array.from({ length: 60 }, () => sum(Array.from({ length: 300 }, () => {
      const startsAt = new Date(AT.getTime() - Math.floor(random() * 80) * 86_400_000 + Math.floor(random() * 5) * 3_600_000);
      return row({ status: random() < 0.1 ? 'NO_SHOW' : 'SEATED', startsAt, createdAt: new Date(startsAt.getTime() - Math.floor(random() * 12) * 86_400_000), partySize: 1 + Math.floor(random() * 9), online: random() < 0.5 });
    }))).filter((r) => r.worst.length);
    expect(noisy.length).toBeLessThanOrEqual(9);
  });

  it('gece yarısından sonraya aynı akşam alınan rezervasyon aynı gün sayılır', () => {
    const night = { startsAt: new Date('2027-03-01T21:30:00Z'), createdAt: new Date('2027-03-01T17:00:00Z') };
    const other = { startsAt: AT, createdAt: new Date(AT.getTime() - 9 * 86_400_000) };
    expect(sum([...times(40, other), ...times(12, { ...night, status: 'NO_SHOW' })], 240).worst).toContainEqual({ kind: 'LEAD', key: 'SAME', total: 12, noShow: 12 });
  });
});
