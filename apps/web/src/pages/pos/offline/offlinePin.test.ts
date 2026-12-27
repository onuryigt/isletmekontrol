import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../../api/client';
import { classifyPosError } from '../posApi';
import { createPosDb } from './idb';
import { NO_RECORD_TEXT, offlineAvailability, offlineLogin, PIN_LOCK_MS, PIN_RECORD_TTL_MS, type PinRecord, rememberPin, syncQrOnly } from './offlinePin';

const ayse = { membershipId: 'm-ayse', name: 'Ayşe Yılmaz', initials: 'AY' };
const TOKEN = 'pss_gizli_oturum_jetonu_123';
const session = { sessionToken: TOKEN, expiresAt: '2026-12-14T06:00:00.000Z', staff: ayse };
const T0 = Date.parse('2026-12-13T10:00:00Z');

async function setup() {
  const db = createPosDb(new IDBFactory());
  await rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '4826', session }, { iterations: 1000, now: T0 });
  return db;
}

const failWith = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (err) {
    return err as ApiError;
  }
  throw new Error('hata beklendi');
};

describe('çevrimdışı PIN (§6)', () => {
  it('kayıtta düz PIN ve düz jeton yoktur; tuz 16, iv 12 bayt; doğrulayıcı 256 bit', async () => {
    const db = await setup();
    const rec = (await db.get<PinRecord>('pins', 'term-1:m-ayse'))!;
    const raw = JSON.stringify(rec);
    expect(raw).not.toContain('4826');
    expect(raw).not.toContain(TOKEN);
    expect(raw).not.toContain(btoa(TOKEN).slice(0, 12));
    expect(atob(rec.salt)).toHaveLength(16);
    expect(atob(rec.iv)).toHaveLength(12);
    expect(atob(rec.verifier)).toHaveLength(32);
    expect(rec).toMatchObject({ membershipId: 'm-ayse', name: 'Ayşe Yılmaz', iterations: 1000, fails: 0, lockedUntil: null, lastOnlineLoginAt: '2026-12-13T10:00:00.000Z' });
  });

  it('doğru PIN jetonu çözer ve oturum döner; yanlış PIN sunucu gibi kalan hakkı söyler', async () => {
    const db = await setup();
    const s = await offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + 60_000 });
    expect(s).toMatchObject({ sessionToken: TOKEN, expiresAt: session.expiresAt, staff: ayse, offline: true });
    const err = await failWith(offlineLogin(db, 'term-1', ayse, '1111', { now: T0 }));
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'POS_PIN_INVALID', message: 'PIN hatalı. 4 deneme hakkınız kaldı.', details: { attemptsLeft: 4 } });
  });

  it('5 hatalı denemede 15 dk kilit; sayaç depoda (yeniden açılış sıfırlamaz); süre geçince yeniden denenir', async () => {
    const factory = new IDBFactory();
    const db = createPosDb(factory);
    await rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '4826', session }, { iterations: 1000, now: T0 });
    for (let i = 0; i < 4; i++) await failWith(offlineLogin(db, 'term-1', ayse, '0000', { now: T0 }));
    const reopened = createPosDb(factory);
    const locked = await failWith(offlineLogin(reopened, 'term-1', ayse, '0000', { now: T0 }));
    expect(locked).toMatchObject({ status: 423, code: 'POS_OFFLINE_PIN_LOCKED' });
    expect(locked.message).toMatch(/çevrimdışı giriş .* kilitli/);
    // Kilitliyken doğru PIN de girmez.
    expect(await failWith(offlineLogin(reopened, 'term-1', ayse, '4826', { now: T0 + 60_000 }))).toMatchObject({ code: 'POS_OFFLINE_PIN_LOCKED' });
    expect((await offlineAvailability(reopened, 'term-1', T0 + 60_000))['m-ayse']).toMatchObject({ ok: false });
    await expect(offlineLogin(reopened, 'term-1', ayse, '4826', { now: T0 + PIN_LOCK_MS + 1000 })).resolves.toMatchObject({ sessionToken: TOKEN });
  });

  it('kayıt son çevrimiçi girişten 7 gün sonra geçersiz; bu cihazda hiç girmemiş personel açıklamayla reddedilir', async () => {
    const db = await setup();
    expect(await failWith(offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + PIN_RECORD_TTL_MS + 1 }))).toMatchObject({ code: 'POS_OFFLINE_PIN_EXPIRED' });
    const none = await failWith(offlineLogin(db, 'term-1', { membershipId: 'm-ali', name: 'Ali', initials: 'A' }, '4826', { now: T0 }));
    expect(none).toMatchObject({ code: 'POS_OFFLINE_PIN_NONE', message: NO_RECORD_TEXT });
    // PIN ekranı bunu oturum düşmesi sayıp kilit ekranını yenilemez (mesaj görünür kalır).
    expect(classifyPosError(none)).not.toBe('session');
    expect(classifyPosError(await failWith(offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + PIN_RECORD_TTL_MS + 1 })))).not.toBe('session');
    expect(await offlineAvailability(db, 'term-1', T0)).toEqual({ 'm-ayse': { ok: true } });
    expect(await offlineAvailability(db, 'term-2', T0)).toEqual({});
  });

  it('jetonun süresi geçmişse yerel oturum açılır (kuyruk gönderilirken PIN istenir)', async () => {
    const db = await setup();
    const later = Date.parse(session.expiresAt) + 3600_000;
    const s = await offlineLogin(db, 'term-1', ayse, '4826', { now: later });
    expect(Date.parse(s.expiresAt)).toBeGreaterThan(later);
  });

  it('aynı kişinin aynı anda gelen denemeleri sırayla sayılır (paralel tahminle sayaç atlanmaz)', async () => {
    const db = await setup();
    const results = await Promise.allSettled(['0001', '0002', '0003', '0004', '0005', '4826'].map((p) => offlineLogin(db, 'term-1', ayse, p, { now: T0 })));
    const codes = results.map((r) => (r.status === 'rejected' ? (r.reason as ApiError).code : 'OK'));
    expect(codes).toEqual(['POS_PIN_INVALID', 'POS_PIN_INVALID', 'POS_PIN_INVALID', 'POS_PIN_INVALID', 'POS_OFFLINE_PIN_LOCKED', 'POS_OFFLINE_PIN_LOCKED']);
  });
});

it('yalnız QR durumunda eski PIN giriş vermez ve kayıt yeniden oluşmaz', async () => {
  const db = await setup();
  const staff = { ...ayse, qrOnly: true };
  const err = await failWith(offlineLogin(db, 'term-1', staff, '4826', { now: T0 + 1000 }));
  expect(err.code).toBe('POS_QR_ONLY');
  await rememberPin(db, { terminalId: 'term-1', staff, pin: '4826', session }, { iterations: 1000, now: T0 + 1000 });
  expect(await offlineAvailability(db, 'term-1', T0 + 2000)).toEqual({});
});

it('geciken yerel kayıt QR zorunluluğunu geri alamaz, diğer görevli ve terminal korunur', async () => {
  const db = await setup();
  const other = { ...ayse, membershipId: 'm-2' };
  const save = (staff: typeof ayse, terminalId = 'term-1') =>
    rememberPin(db, { terminalId, staff, pin: '4826', session: { ...session, staff } }, { iterations: 1000, now: T0 });
  await save(other);
  await save(ayse, 'term-2');
  const late = save(ayse);
  await syncQrOnly(db, 'term-1', [{ ...ayse, qrOnly: true }, other]);
  await late;
  const login = () => offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + 1000 });
  await expect(login()).rejects.toMatchObject({ code: 'POS_QR_ONLY' });
  expect(await offlineAvailability(db, 'term-1', T0 + 1000)).toEqual({ 'm-2': { ok: true } });
  expect(await offlineAvailability(db, 'term-2', T0 + 1000)).toEqual({ 'm-ayse': { ok: true } });
  await syncQrOnly(db, 'term-1', [{ ...ayse, qrOnly: false }]);
  await expect(login()).rejects.toThrow();
  await save(ayse);
  await expect(login()).resolves.toMatchObject({ staff: ayse });
});

it.each(['ret', 'bekleme'])('QR zorunluluğunda silme sorunu (%s) çevrimiçi açılışı ve diğer personeli durdurmaz', async kind => {
  const db = await setup();
  const other = { ...ayse, membershipId: 'm-other' };
  await rememberPin(db, { terminalId: 'term-1', staff: other, pin: '4826', session: { ...session, staff: other } }, { iterations: 1000, now: T0 });
  const deletion = vi.spyOn(db, 'delete');
  if (kind === 'ret') deletion.mockRejectedValueOnce(new Error('depo reddetti'));
  else deletion.mockImplementationOnce(() => new Promise(() => undefined));
  const roster = [{ ...ayse, qrOnly: true }, other];
  await syncQrOnly(db, 'term-1', roster);
  expect(await offlineAvailability(db, 'term-1', T0 + 1000)).toEqual({ 'm-other': { ok: true } });
  await expect(offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + 1000 })).rejects.toMatchObject({ code: 'POS_QR_ONLY' });
  await expect(offlineLogin(db, 'term-1', other, '4826', { now: T0 + 1000 })).resolves.toMatchObject({ staff: other });
  await syncQrOnly(db, 'term-1', [{ ...ayse, qrOnly: false }]);
  expect(deletion).toHaveBeenCalledTimes(2);
  await expect(offlineLogin(db, 'term-1', ayse, '4826', { now: T0 + 1000 })).rejects.toThrow();
}, 2500);

it('tam listeden düşüp yeniden eklenen görevlinin eski kaydı geri dönmez, diğer terminal korunur', async () => {
  const db = await setup();
  await rememberPin(db, { terminalId: 'term-2', staff: ayse, pin: '4826', session }, { iterations: 1000, now: T0 });
  await syncQrOnly(db, 'term-1', [], { complete: true });
  await syncQrOnly(db, 'term-1', [{ ...ayse, qrOnly: false }], { complete: true });
  expect(await offlineAvailability(db, 'term-1', T0 + 100)).toEqual({});
  expect(await offlineAvailability(db, 'term-2', T0 + 100)).toHaveProperty(ayse.membershipId);
  await rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '6392', session }, { iterations: 1000, now: T0 + 200 });
  await expect(offlineLogin(db, 'term-1', ayse, '6392', { now: T0 + 300 })).resolves.toMatchObject({ staff: ayse });
});

it('geciken giriş tam listeden çıkarılan kişinin kaydını geri getirmez', async () => {
  const db = createPosDb(new IDBFactory());
  const pending = rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '4826', session }, { iterations: 1000, now: T0 });
  await syncQrOnly(db, 'term-1', [], { complete: true });
  await pending;
  expect(await db.getAll('pins')).toEqual([]);
});

it('yeni açılan kasada önceki oturumun listeden düşen kaydı temizlenir, kalan personel korunur', async () => {
  const factory = new IDBFactory();
  const db = createPosDb(factory);
  const other = { ...ayse, membershipId: 'second' };
  for (const staff of [ayse, other]) {
    await rememberPin(db, { terminalId: 'term-1', staff, pin: '4826', session: { ...session, staff } }, { iterations: 1000, now: T0 });
  }
  const next = createPosDb(factory);
  await syncQrOnly(next, 'term-1', [{ ...other, qrOnly: false }], { complete: true });
  expect(await offlineAvailability(next, 'term-1', T0 + 500)).toEqual({ second: { ok: true } });
});

describe('sunucudan gelen PIN durumu', () => {
  const save = (db: ReturnType<typeof createPosDb>, pinVersion: string) =>
    rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '4826', session: { ...session, staff: { ...ayse, pinVersion } } }, { iterations: 1000, now: T0 });
  const update = (db: ReturnType<typeof createPosDb>, pinVersion: string | null) =>
    syncQrOnly(db, 'term-1', [{ ...ayse, hasPin: !!pinVersion, pinVersion }], { complete: true });
  it('sürüm değişince eski kayıt silinir, yeni çevrimiçi giriş kullanılabilir', async () => {
    const db = await setup();
    await save(db, 'a');
    await update(db, 'a');
    await syncQrOnly(db, 'term-1', [ayse], { complete: true });
    expect(await db.getAll('pins')).toHaveLength(1);
    await update(db, 'b');
    expect(await db.getAll('pins')).toHaveLength(0);
    await save(db, 'b');
    await expect(offlineLogin(db, 'term-1', ayse, '4826', { now: T0 })).resolves.toMatchObject({ offline: true });
  });
  it('eski sürümsüz kayıt korunur ama PIN kaldırılırsa silinir', async () => {
    const db = await setup();
    await update(db, 'a');
    expect(await db.getAll('pins')).toHaveLength(1);
    await update(db, null);
    expect(await db.getAll('pins')).toHaveLength(0);
    await update(db, 'b');
    await save(db, 'b');
    expect(await db.getAll('pins')).toHaveLength(1);
  });
  it('çevrimiçi girişin yeni sürümü eski listeden önceliklidir', async () => {
    const db = await setup();
    await update(db, 'a');
    await rememberPin(db, { terminalId: 'term-1', staff: ayse, pin: '4826', session: { ...session, staff: { ...ayse, pinVersion: 'b' } } }, { previousVersion: 'a', iterations: 1000, now: T0 });
    expect(await db.getAll('pins')).toMatchObject([{ pinVersion: 'b' }]);
  });
  it('geç tamamlanan eski yazım sürüm değişikliğini geri alamaz', async () => {
    const db = await setup();
    await save(db, 'a');
    await Promise.all([save(db, 'a'), update(db, 'b')]);
    expect(await db.getAll('pins')).toHaveLength(0);
  });
});
