import { Access, AccessInput } from '../access/access';
import { canActOnTask } from './tasks.service';
import { dayIn, daysInclusive, parseDay, parseRange } from './dates';
import { checkGeofence, distanceM, requiresLocation } from './geo';
import { coversPerson, expandUnits } from './workplace';

const base: AccessInput = {
  userId: 'u',
  accountId: 'acc',
  membershipId: 'me',
  roleId: 'r',
  isOwner: false,
  permissions: [],
  unitBusinessIds: [],
  unitBranches: [],
};
const make = (over: Partial<AccessInput>) => new Access({ ...base, ...over });

describe('konum çemberi', () => {
  const branch = { latitude: 41.0082, longitude: 28.9784, geofenceRadiusM: 100 };

  it('iki nokta arası mesafeyi metre olarak hesaplar', () => {
    // Enlemde 0.001 derece ≈ 111 m.
    expect(Math.round(distanceM({ latitude: 41, longitude: 29 }, { latitude: 41.001, longitude: 29 }))).toBe(111);
  });

  it('çember tanımlı değilse konum istemez', () => {
    expect(requiresLocation({ latitude: null, longitude: null, geofenceRadiusM: null })).toBe(false);
    expect(checkGeofence({ latitude: 41, longitude: 29, geofenceRadiusM: null }, {})).toEqual({ ok: true, distanceM: null });
  });

  it('çember varsa konumsuz giriş reddedilir', () => {
    expect(checkGeofence(branch, {})).toEqual({ ok: false, reason: 'LOCATION_REQUIRED' });
  });

  it('çemberin içinden kabul, dışından ret', () => {
    expect(checkGeofence(branch, { latitude: 41.0085, longitude: 28.9784 })).toMatchObject({ ok: true });
    expect(checkGeofence(branch, { latitude: 41.0112, longitude: 28.9784 })).toMatchObject({ ok: false, reason: 'TOO_FAR' });
  });

  it('konum belirsizliği en fazla 50 m pay verir', () => {
    // ≈ 133 m uzakta: 40 m belirsizlikle geçer, 1000 m belirsizlik yalnızca 50 m sayılır.
    const pos = { latitude: 41.0094, longitude: 28.9784 };
    expect(checkGeofence(branch, { ...pos, accuracyM: 40 })).toMatchObject({ ok: true });
    const far = { latitude: 41.0098, longitude: 28.9784 }; // ≈ 178 m
    expect(checkGeofence(branch, { ...far, accuracyM: 1000 })).toMatchObject({ ok: false, reason: 'TOO_FAR' });
  });
});

describe('tarihler', () => {
  it('günü doğrular', () => {
    expect(parseDay('2026-02-28')?.toISOString()).toBe('2026-02-28T00:00:00.000Z');
    expect(parseDay('2026-02-30')).toBeNull();
    expect(parseDay('28.02.2026')).toBeNull();
  });

  it('günü saat dilimine göre verir', () => {
    const instant = new Date('2026-03-01T22:30:00Z');
    expect(dayIn(instant, 'Europe/Istanbul')).toBe('2026-03-02');
    expect(dayIn(instant, 'UTC')).toBe('2026-03-01');
  });

  it('gün sayısı iki ucu da sayar', () => {
    expect(daysInclusive(parseDay('2026-01-01')!, parseDay('2026-01-03')!)).toBe(3);
  });

  it('çok geniş ya da ters aralığı reddeder', () => {
    const d = { from: new Date('2026-01-01'), to: new Date('2026-01-02') };
    expect(parseRange(undefined, undefined, d, 10)).toEqual(d);
    expect(() => parseRange('2026-01-05', '2026-01-01', d, 10)).toThrow('sonra');
    expect(() => parseRange('2026-01-01', '2026-03-01', d, 10)).toThrow('10 gün');
  });
});

describe('çalışılan yerler ve kapsam', () => {
  const branches = [
    { id: 's1', businessId: 'b1' },
    { id: 's2', businessId: 'b1' },
    { id: 's3', businessId: 'b2' },
  ];

  it('birimsiz üye bütün şubelerde çalışır', () => {
    expect(expandUnits([], branches)).toEqual({ all: true, branches });
  });

  it('işletme birimi o işletmenin bütün şubelerini açar', () => {
    const wp = expandUnits([{ businessId: 'b1', branchId: null }, { businessId: null, branchId: 's3' }], branches);
    expect(wp.branches.map((b) => b.id)).toEqual(['s1', 's2', 's3']);
    expect(expandUnits([{ businessId: null, branchId: 's2' }], branches).branches.map((b) => b.id)).toEqual(['s2']);
  });

  it('şube yöneticisi yalnızca kendi şubesinde çalışanı kapsar', () => {
    const manager = make({ permissions: [{ permission: 'LEAVE_APPROVE', scope: 'BRANCH' }], unitBranches: [{ branchId: 's1', businessId: 'b1' }] });
    expect(coversPerson(manager, 'LEAVE_APPROVE', expandUnits([{ businessId: null, branchId: 's1' }], branches))).toBe(true);
    expect(coversPerson(manager, 'LEAVE_APPROVE', expandUnits([{ businessId: null, branchId: 's3' }], branches))).toBe(false);
    // Bütün hesapta çalışanı (ör. hesap sahibi) yalnızca hesap kapsamı kapsar.
    expect(coversPerson(manager, 'LEAVE_APPROVE', expandUnits([], branches))).toBe(false);
    const accountWide = make({ permissions: [{ permission: 'LEAVE_APPROVE', scope: 'ACCOUNT' }] });
    expect(coversPerson(accountWide, 'LEAVE_APPROVE', expandUnits([], branches))).toBe(true);
  });
});

describe('görev kimin elinde', () => {
  const staff = make({ permissions: [{ permission: 'TASK_VIEW', scope: 'OWN' }], unitBranches: [{ branchId: 's1', businessId: 'b1' }] });
  const wp = { all: false, branches: [{ id: 's1', businessId: 'b1' }] } as never;
  const task = (assigneeId: string | null, branchId = 's1') => ({ branchId, assigneeId, branch: { businessId: 'b1' } });

  it('atanan kişi tamamlar, başkası tamamlayamaz', () => {
    expect(canActOnTask(staff, task('me'), wp)).toBe(true);
    expect(canActOnTask(staff, task('other'), wp)).toBe(false);
  });

  it('atanmamış görevi o şubede çalışan herkes tamamlar', () => {
    expect(canActOnTask(staff, task(null), wp)).toBe(true);
    expect(canActOnTask(staff, task(null, 's2'), wp)).toBe(false);
  });

  it('görev yöneticisi şubesindeki her görevi tamamlayabilir', () => {
    const lead = make({ permissions: [{ permission: 'TASK_MANAGE', scope: 'BRANCH' }], unitBranches: [{ branchId: 's1', businessId: 'b1' }] });
    expect(canActOnTask(lead, task('other'), { all: false, branches: [] } as never)).toBe(true);
  });
});
