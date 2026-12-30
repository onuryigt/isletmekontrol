import { encodeForNotify, PosEventsService } from './events.service';
import { fixtureClash } from './floor-admin.service';
import { effectiveSettings, normalizePartial, SettingsError } from './settings';

describe('Salon ve masa ayarları', () => {
  it('D3-13 ve C·P3-17: taban ve uyarı süresi katmanlara göre devralınır', () => {
    expect(effectiveSettings({}).values).toMatchObject({ colorBase: 'LAST_ORDER', staleMinutes: 720 });
    const { values, source } = effectiveSettings({
      business: { colorBase: 'OPENED', staleMinutes: 60 },
      profile: { staleMinutes: 2880 },
      terminal: { colorBase: null },
    });
    expect(values).toMatchObject({ colorBase: 'OPENED', staleMinutes: 2880 });
    expect(effectiveSettings({ profile: { staleNotice: false } }).values.staleNotice).toBe(true);
    expect(effectiveSettings({ business: { staleNotice: false } }).values.staleNotice).toBe(false);
    expect(source).toMatchObject({ colorBase: 'business', staleMinutes: 'profile' });
    for (const staleMinutes of [29, 2881, 75.5, '120']) expect(() => normalizePartial({ staleMinutes })).toThrow(SettingsError);
    expect(() => normalizePartial({ colorBase: 'FIRST' })).toThrow(SettingsError);
  });

  it('D3-2: dönen aksesuarın kapladığı hücreler de masaya ayrılmış olamaz', () => {
    const table = { name: 'Masa 1', x: 0, y: 1, w: 1, h: 1, rotation: 0 };
    const fixture = { kind: 'POOL', x: 0, y: 0, w: 2, h: 1, rotation: 0 };
    expect(fixtureClash([table], [fixture])).toBeNull();
    expect(fixtureClash([table], [{ ...fixture, rotation: 90 }])).toContain('Masa 1');
  });

  it('D3-11: bir şubenin olayları öteki şubeye geçmez, abonelik kapanınca yayın durur', () => {
    const events = new PosEventsService();
    const first = jest.fn();
    const second = jest.fn();
    const stop = events.subscribe('şube-a', first);
    events.subscribe('şube-b', second);
    events.publish('şube-a', { type: 'ticket', ticketId: 'a' });
    stop();
    events.publish('şube-a', { type: 'menu' });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
  });

  it('D3-11: çok baytlı metin kısalırken devralma hedefi ve onay bilgileri korunur', () => {
    const ids = Array.from({ length: 40 }, (_, i) => `şube-${i}`);
    const payloads = encodeForNotify('kaynak', ids, {
      type: 'takeover', terminalId: 'kasa', ticketId: 'adisyon', byName: 'Ğ'.repeat(100),
    }, 150);
    expect(payloads.length).toBeGreaterThan(1);
    expect(payloads.flatMap(p => JSON.parse(p).b)).toEqual(ids);
    for (const p of payloads) {
      expect(Buffer.byteLength(p)).toBeLessThanOrEqual(150);
      expect(JSON.parse(p).e).toEqual({ type: 'takeover', terminalId: 'kasa', ticketId: 'adisyon' });
    }
    const decision = { type: 'approval', state: 'APPROVED', requestId: 'talep' } as const;
    expect(JSON.parse(encodeForNotify('kaynak', ['şube'], decision)[0]).e).toEqual(decision);
  });
});
