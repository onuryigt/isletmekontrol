import { offlineCommandAt } from './offline-time';

const now = new Date('2026-06-10T15:40:00.000Z');
const at = (iso: string) => new Date(iso);
const online = { openedAt: at('2026-06-10T14:00:00.000Z'), clientOpenedAt: null, offline: false };
const cmd = (clientAt?: string, offline: boolean | undefined = true) => ({ offline, clientAt });

describe('Kesintide yapılan komutun kampanya anı', () => {
  it('çevrimiçi komutta beyan okunmaz', () => {
    expect(offlineCommandAt({ clientAt: '2026-06-10T14:59:00.000Z' }, now, online)).toBeNull();
    expect(offlineCommandAt(cmd('2026-06-10T14:59:00.000Z', false), now, online)).toBeNull();
  });

  it('sınırlar içindeyse beyan, dışındaysa sunucu saati', () => {
    expect(offlineCommandAt(cmd('2026-06-10T14:59:00.000Z'), now, online)).toEqual(at('2026-06-10T14:59:00.000Z'));
    // Açılıştan en çok 5 dakika önce.
    expect(offlineCommandAt(cmd('2026-06-10T13:55:00.000Z'), now, online)).toEqual(at('2026-06-10T13:55:00.000Z'));
    for (const bad of ['2026-06-10T13:54:59.000Z', '2026-06-08T15:00:00.000Z', '2026-06-10T15:43:00.000Z', '2026-06-10T18:00:00.000Z', 'bozuk', undefined]) {
      expect(offlineCommandAt(cmd(bad), now, online)).toEqual(now);
    }
  });

  it('cihazın açılış saati yalnız kesintide açılmış adisyonda alt sınırdır; 12 saat sınırı orada da geçerlidir', () => {
    const t = { openedAt: at('2026-06-10T15:39:00.000Z'), clientOpenedAt: at('2026-06-10T02:00:00.000Z') };
    expect(offlineCommandAt(cmd('2026-06-10T14:59:00.000Z'), now, { ...t, offline: true })).toEqual(at('2026-06-10T14:59:00.000Z'));
    expect(offlineCommandAt(cmd('2026-06-10T14:59:00.000Z'), now, { ...t, offline: false })).toEqual(now);
    expect(offlineCommandAt(cmd('2026-06-10T03:39:00.000Z'), now, { ...t, offline: true })).toEqual(now);
  });

  it('ana kasanın taşıdığı işlemde sınırlanmış an cihaz beyanının yerine geçer', () => {
    expect(offlineCommandAt(cmd('2026-06-10T15:30:00.000Z'), now, online, at('2026-06-10T15:10:00.000Z'))).toEqual(at('2026-06-10T15:10:00.000Z'));
  });
});
