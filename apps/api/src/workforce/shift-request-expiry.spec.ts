import { expiryConfig, expiryOf, expiryReasonText, isExpired } from './shift-request-expiry';

const H = 3_600_000;
const t0 = new Date('2026-12-20T09:00:00Z');
const at = (hours: number) => new Date(t0.getTime() + hours * H);
const base = { createdAt: t0, peerRespondedAt: null, requestedStartsAt: null, targetShift: null, shift: { startsAt: at(240) } };

describe('vardiya talebinin kendiliğinden kapanması', () => {
  it('iş arkadaşının yanıtı 48 saat bekler', () => {
    expect(expiryOf({ ...base, status: 'PENDING_PEER' })).toEqual({ at: at(48), reason: 'PEER_TIMEOUT' });
    expect(isExpired({ ...base, status: 'PENDING_PEER' }, at(47.9))).toBeNull();
    expect(isExpired({ ...base, status: 'PENDING_PEER' }, at(48))).toBe('PEER_TIMEOUT');
  });

  it('yönetici süresi talebin onaya düştüğü andan sayılır', () => {
    expect(expiryOf({ ...base, status: 'PENDING' })).toEqual({ at: at(72), reason: 'MANAGER_TIMEOUT' });
    expect(expiryOf({ ...base, status: 'PENDING', peerRespondedAt: at(10) })).toEqual({ at: at(82), reason: 'MANAGER_TIMEOUT' });
  });

  it('dokunduğu vardiyalardan biri daha önce başlarsa o an kapanır', () => {
    expect(expiryOf({ ...base, status: 'PENDING', shift: { startsAt: at(5) } })).toEqual({ at: at(5), reason: 'SHIFT_STARTED' });
    expect(expiryOf({ ...base, status: 'PENDING_PEER', targetShift: { startsAt: at(3) } })).toEqual({ at: at(3), reason: 'SHIFT_STARTED' });
    expect(expiryOf({ ...base, status: 'PENDING', requestedStartsAt: at(2) })).toEqual({ at: at(2), reason: 'SHIFT_STARTED' });
    // Eşitlikte vardiyanın başlaması yazılır.
    expect(expiryOf({ ...base, status: 'PENDING_PEER', shift: { startsAt: at(48) } })?.reason).toBe('SHIFT_STARTED');
  });

  it('sonuçlanmış talep kapanmaz', () => {
    for (const status of ['APPROVED', 'REJECTED', 'DECLINED', 'CANCELLED', 'EXPIRED']) {
      expect(expiryOf({ ...base, status })).toBeNull();
      expect(isExpired({ ...base, status }, at(1000))).toBeNull();
    }
  });

  it('süreler ortam değişkeniyle değişir, geçersizse varsayılana döner', () => {
    const prev = { ...process.env };
    try {
      process.env.SHIFT_REQUEST_PEER_HOURS = '24';
      process.env.SHIFT_REQUEST_MANAGER_HOURS = 'abc';
      const cfg = expiryConfig();
      expect(cfg).toEqual({ peerHours: 24, managerHours: 72 });
      expect(expiryOf({ ...base, status: 'PENDING_PEER' }, cfg)?.at).toEqual(at(24));
      expect(expiryReasonText('PEER_TIMEOUT', cfg)).toBe('24 saat içinde iş arkadaşından yanıt gelmedi');
      process.env.SHIFT_REQUEST_PEER_HOURS = '-5';
      expect(expiryConfig().peerHours).toBe(48);
    } finally {
      process.env = prev;
    }
  });
});
