import {
  Audience,
  baselineVersion,
  contentHash,
  currentVersion,
  effectiveDueDay,
  matchesAudience,
  normalizeBody,
  normalizeTitle,
  personState,
  recordNo,
  reminderWait,
  REMINDER_COOLDOWN_MS,
  safeFileName,
  summarize,
} from './ack';

const aud = (a: Partial<Audience>): Audience => ({ all: false, businessIds: [], branchIds: [], roleIds: [], membershipIds: [], ...a });
const person = (p: Partial<Parameters<typeof matchesAudience>[1]> = {}) => ({
  membershipId: 'm1',
  roleId: 'garson',
  isOwner: false,
  branches: [{ id: 'kadikoy', businessId: 'kafe' }],
  ...p,
});

describe('belge onayı: metin ve içerik özeti', () => {
  it('metni tek tipe indirir, görünmeyen karakterleri atar', () => {
    expect(normalizeBody('  Birinci satır  \r\nİkinci\u0000 satır\t\r\n\r\n\r\n\r\n\r\nSon\u200B\n\n')).toBe('  Birinci satır\nİkinci satır\n\n\nSon');
    expect(normalizeTitle('  İş   Sağlığı\n Talimatı \u202E')).toBe('İş Sağlığı Talimatı');
  });

  it('aynı içerik aynı özeti, değişen içerik farklı özeti verir', () => {
    const a = contentHash({ title: 'Talimat', body: 'Metin' });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHash({ title: 'Talimat', body: 'Metin', fileSha256: null })).toBe(a);
    expect(contentHash({ title: 'Talimat', body: 'Metin.' })).not.toBe(a);
    expect(contentHash({ title: 'Talimat ', body: 'Metin' })).not.toBe(a);
    expect(contentHash({ title: 'Talimat', body: 'Metin', fileSha256: 'ab' })).not.toBe(a);
    // Alanlar birbirine karışmaz: başlığın sonu metnin başına taşınınca özet değişir.
    expect(contentHash({ title: 'ab', body: 'c' })).not.toBe(contentHash({ title: 'a', body: 'bc' }));
  });

  it('dosya adını güvenli hale getirir', () => {
    expect(safeFileName('../../etc/İş Sözleşmesi 2027.PDF', 'pdf')).toBe('İş Sözleşmesi 2027.pdf');
    expect(safeFileName('C:\\Belgeler\\a<b>.pdf', 'pdf')).toBe('ab.pdf');
    expect(safeFileName(undefined, 'png')).toBe('belge.png');
    expect(recordNo('3f2a9c1e-77aa-4b1c-9d10-aabbccddeeff')).toBe('3F2A9C1E');
  });
});

describe('belge onayı: hedef kitle', () => {
  it('herkes: sahip dışındaki herkes', () => {
    expect(matchesAudience(aud({ all: true }), person())).toBe(true);
    expect(matchesAudience(aud({ all: true }), person({ isOwner: true }))).toBe(false);
  });

  it('adıyla seçilen kişi her zaman içinde (sahip olsa da)', () => {
    expect(matchesAudience(aud({ membershipIds: ['m1'] }), person({ isOwner: true }))).toBe(true);
    expect(matchesAudience(aud({ membershipIds: ['m2'] }), person())).toBe(false);
  });

  it('şube ya da işletme: orada çalışanlar', () => {
    expect(matchesAudience(aud({ branchIds: ['kadikoy'] }), person())).toBe(true);
    expect(matchesAudience(aud({ branchIds: ['moda'] }), person())).toBe(false);
    expect(matchesAudience(aud({ businessIds: ['kafe'] }), person())).toBe(true);
    expect(matchesAudience(aud({ businessIds: ['firin'] }), person())).toBe(false);
  });

  it('rol: şube seçilmediyse her yerdeki o rol; şubeyle birlikte kesişim', () => {
    expect(matchesAudience(aud({ roleIds: ['garson'] }), person())).toBe(true);
    expect(matchesAudience(aud({ roleIds: ['asci'] }), person())).toBe(false);
    expect(matchesAudience(aud({ roleIds: ['garson'], branchIds: ['kadikoy'] }), person())).toBe(true);
    expect(matchesAudience(aud({ roleIds: ['garson'], branchIds: ['moda'] }), person())).toBe(false);
    expect(matchesAudience(aud({ roleIds: ['asci'], branchIds: ['kadikoy'] }), person())).toBe(false);
    // Kesişime girmeyen kişi adıyla eklenebilir.
    expect(matchesAudience(aud({ roleIds: ['asci'], branchIds: ['moda'], membershipIds: ['m1'] }), person())).toBe(true);
  });

  it('hiçbir şey seçilmediyse kimse', () => {
    expect(matchesAudience(aud({}), person())).toBe(false);
  });
});

describe('belge onayı: sürüm ve durum', () => {
  const v = (number: number, requiresReconfirm: boolean) => ({ number, requiresReconfirm });

  it('geçerli onayın başladığı sürüm: yeniden onay isteyen en yeni sürüm', () => {
    expect(baselineVersion([])).toBeNull();
    expect(baselineVersion([v(1, true)])!.number).toBe(1);
    // İlk sürümün bayrağı önemsiz: her zaman taban olabilir.
    expect(baselineVersion([v(1, false), v(2, false)])!.number).toBe(1);
    expect(baselineVersion([v(3, false), v(1, true), v(2, true)])!.number).toBe(2);
    expect(baselineVersion([v(1, true), v(2, false), v(3, true), v(4, false)])!.number).toBe(3);
    expect(currentVersion([v(1, true), v(3, false), v(2, true)])!.number).toBe(3);
    expect(currentVersion([])).toBeNull();
  });

  it('kişinin durumu', () => {
    const base = { requiresConfirmation: true, baselineNumber: 2, confirmedNumbers: [] as number[], dueDay: '2027-02-10', today: '2027-02-05' };
    expect(personState(base)).toBe('PENDING');
    expect(personState({ ...base, today: '2027-02-10' })).toBe('PENDING');
    expect(personState({ ...base, today: '2027-02-11' })).toBe('OVERDUE');
    expect(personState({ ...base, dueDay: null, today: '2030-01-01' })).toBe('PENDING');
    // Eski sürüme verilen onay yetmez; tabana ya da yenisine verilen yeter.
    expect(personState({ ...base, confirmedNumbers: [1] })).toBe('PENDING');
    expect(personState({ ...base, confirmedNumbers: [1, 2] })).toBe('CONFIRMED');
    expect(personState({ ...base, confirmedNumbers: [3], today: '2027-03-01' })).toBe('CONFIRMED');
    // İtiraz: geçerli sürüme yapıldıysa; soru durumu değiştirmez; sonradan onay itirazı kapatır.
    expect(personState({ ...base, lastResponse: { kind: 'REJECTION', versionNumber: 2 } })).toBe('REJECTED');
    expect(personState({ ...base, lastResponse: { kind: 'REJECTION', versionNumber: 1 } })).toBe('PENDING');
    expect(personState({ ...base, lastResponse: { kind: 'QUESTION', versionNumber: 2 } })).toBe('PENDING');
    expect(personState({ ...base, confirmedNumbers: [2], lastResponse: { kind: 'REJECTION', versionNumber: 2 } })).toBe('CONFIRMED');
    expect(personState({ ...base, requiresConfirmation: false })).toBe('INFO');
  });

  it('sonradan katılana kendi süresi tanınır', () => {
    const base = { dueDay: '2027-02-10', lateJoinerDays: 7, baselineDay: '2027-02-01' };
    expect(effectiveDueDay({ ...base, joinedDay: '2027-01-15' })).toBe('2027-02-10');
    expect(effectiveDueDay({ ...base, joinedDay: '2027-02-01' })).toBe('2027-02-10');
    // Süre dolmadan katıldı ama kendi 7 günü daha erken bitiyor: belgenin günü geçerli.
    expect(effectiveDueDay({ ...base, joinedDay: '2027-02-02' })).toBe('2027-02-10');
    expect(effectiveDueDay({ ...base, joinedDay: '2027-02-08' })).toBe('2027-02-15');
    expect(effectiveDueDay({ ...base, joinedDay: '2027-03-28' })).toBe('2027-04-04');
    expect(effectiveDueDay({ ...base, dueDay: null, joinedDay: '2027-03-28' })).toBeNull();
  });

  it('ilerleme özeti', () => {
    expect(summarize(['CONFIRMED', 'CONFIRMED', 'PENDING', 'OVERDUE', 'REJECTED', 'PENDING'])).toEqual({
      total: 6,
      confirmed: 2,
      pending: 2,
      overdue: 1,
      rejected: 1,
      percent: 33,
    });
    expect(summarize([]).percent).toBe(0);
    expect(summarize(['CONFIRMED']).percent).toBe(100);
  });

  it('hatırlatma arası', () => {
    const now = new Date('2027-02-05T12:00:00Z');
    expect(reminderWait(null, now)).toBe(0);
    expect(reminderWait(new Date(now.getTime() - REMINDER_COOLDOWN_MS), now)).toBe(0);
    expect(reminderWait(new Date(now.getTime() - REMINDER_COOLDOWN_MS + 90_000), now)).toBe(2);
    expect(reminderWait(new Date(now.getTime() - 3600_000), now)).toBe(300);
  });
});
