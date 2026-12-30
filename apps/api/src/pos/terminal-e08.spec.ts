import { DEFAULT_SETTINGS, effectiveSettings, legacyLanguages, normalizePartial, POS_LANGUAGES, SettingsError } from './settings';
import { TerminalAccessController } from './terminal-access.controller';
import { isValidQuantity, lineTotal, MAX_QTY } from './money';

describe('E08 terminal tercihleri ve mesai', () => {
  it('A·S-15/01,02 ve X-01 · varsayılan dil listenin başında, geçersiz katman önceki seçimi bozamaz', () => {
    for (const code of POS_LANGUAGES) expect(normalizePartial({ languages: [code] })).toEqual({ languages: [code] });
    for (const languages of [[], ['tr', 'tr'], ['xx'], 'tr']) expect(() => normalizePartial({ languages })).toThrow(SettingsError);
    const settings = effectiveSettings({ business: { languages: ['ru', 'tr'] }, profile: { languages: [] }, terminal: { selfServiceTable: ' Salon / 3 ' } });
    expect(settings.values.languages).toEqual(['ru', 'tr']);
    expect(settings.source.languages).toBe('business');
    expect(settings.values.selfServiceTable).toBe('Salon / 3');
    expect(() => normalizePartial({ selfServiceTable: 3 })).toThrow(SettingsError);
  });

  it('de, fr ve ar terminal dili olur; varsayılan liste değişmez, eski ekrana bilmediği dil gitmez', () => {
    expect(normalizePartial({ languages: ['ar', 'de', 'fr', 'tr'] })).toEqual({ languages: ['ar', 'de', 'fr', 'tr'] });
    expect(DEFAULT_SETTINGS.languages).toEqual(['tr', 'en', 'nl', 'ru', 'uz', 'pl', 'ro', 'sr']);
    expect(legacyLanguages(['de', 'en', 'tr'])).toEqual(['tr', 'en']);
    expect(legacyLanguages(['de', 'ar'])).toEqual(['tr']);
    expect(legacyLanguages(['en', 'de', 'tr'])).toEqual(['en', 'tr']);
    expect(legacyLanguages(['ru', 'tr'])).toEqual(['ru', 'tr']);
    expect(normalizePartial({ languages: ['es', 'tr'] })).toEqual({ languages: ['es', 'tr'] });
    expect(legacyLanguages(['es', 'en'])).toEqual(['tr', 'en']);
  });

  it('X-10 · gram ve toplu sınır, kuruş yarımda yukarı', () => {
    expect(isValidQuantity(MAX_QTY)).toBe(true);
    expect(isValidQuantity(MAX_QTY + 1)).toBe(false);
    expect(isValidQuantity(0.12345)).toBe(false);
    expect(lineTotal(1500, 0.123)).toBe(185);
  });

  it('E·S-04/09–12 ve E·S-05/05–11 · hesap, şube, kişi ve şubenin gün başlangıcı', async () => {
    jest.useFakeTimers({ now: new Date('2026-02-03T00:10:00Z') });
    try {
      const access = { has: () => true, coversBranch: () => false };
      const staff = { access, accountId: 'hesap', businessId: 'iş', branchId: 'şube', membershipId: 'ben', timezone: 'Europe/Istanbul' };
      const record = { clockInAt: new Date('2026-02-02T23:10:00Z'), clockOutAt: null, membership: { user: { fullName: 'Deneme' } },
        breaks: [{ startedAt: new Date('2026-02-03T00:05:00Z'), endedAt: null, paid: false }] };
      const findMany = jest.fn(async ({ where }) => ['ben', 'başka']
        .filter(id => !where.membershipId || id === where.membershipId)
        .map(membershipId => ({ ...record, membershipId })));
      const tx = { attendanceRecord: { findMany }, shift: { findFirst: jest.fn() } };
      const run = jest.fn((_access, cb) => cb(tx));
      const list = jest.fn().mockResolvedValue([
        { status: 'DONE', title: 'Kontrol', completedAt: new Date('2026-02-02T21:01:00Z'), completedByName: 'Deneme' },
        { status: 'DONE', title: 'Dün', completedAt: new Date('2026-02-02T20:59:00Z') },
      ]);
      const controller = new TerminalAccessController({ run } as never, { staff: async () => staff } as never,
        {} as never, { list } as never, {} as never);
      const result = await controller.work({} as never);
      expect(run.mock.calls[0][0]).toBe(access);
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ accountId: 'hesap', branchId: 'şube' }) }));
      expect(findMany.mock.calls[1][0].where).toMatchObject({ accountId: 'hesap', branchId: 'şube', membershipId: 'ben' });
      expect(result.present).toBe(2);
      expect(list).toHaveBeenCalledWith(access, { branchId: 'şube' });
      expect(result.completed.map(t => t.title)).toEqual(['Kontrol']);
      expect(result.attendance).toHaveLength(1);
      expect(result.attendance[0]).toMatchObject({ name: 'Deneme', minutes: 55, pause: 5, resting: true, end: null });
      access.coversBranch = () => true;
      expect((await controller.work({} as never)).attendance).toHaveLength(2);
      access.has = access.coversBranch = () => false;
      findMany.mockClear();
      expect((await controller.work({} as never)).attendance).toEqual([]);
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(findMany.mock.calls[0][0].select.membership).toBeUndefined();
    } finally { jest.useRealTimers(); }
  });
});
