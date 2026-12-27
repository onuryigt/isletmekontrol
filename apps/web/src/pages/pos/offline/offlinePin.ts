/**
 * POS-10a: çevrimdışı PIN girişi (docs/pos-cevrimdisi.md §6).
 *
 * Çevrimiçi başarılı PIN girişinde cihazda bir kayıt oluşur:
 * PBKDF2-SHA-256 (tuz 16 bayt, 210 000 tur) ile PIN'den 512 bit türetilir;
 * ilk 256 bit DOĞRULAYICI olarak saklanır, ikinci 256 bit AES-GCM anahtarıdır
 * (saklanmaz) ve sunucunun verdiği personel oturum jetonunu şifreler.
 * Düz PIN ve düz jeton hiçbir yerde saklanmaz.
 *
 * Çevrimdışı girişte PIN aynı tuz ve turla türetilir, doğrulayıcı sabit
 * sürede karşılaştırılır, jetonun şifresi çözülür (AES-GCM etiketi ikinci
 * denetim). 5 hatalı denemede 15 dk kilit (sayaç kayıtta: yenileme sıfırlamaz);
 * kayıt son çevrimiçi girişten 7 gün sonra geçersiz.
 */
import { ApiError } from '../../../api/client';
import { timeOf } from '../../../lib/format';
import type { StaffSession } from '../../../lib/pos';
import type { PosDb } from './idb';

export const PIN_ITERATIONS = 210_000;
export const PIN_MAX_FAILS = 5;
export const PIN_LOCK_MS = 15 * 60_000;
export const PIN_RECORD_TTL_MS = 7 * 24 * 3600_000;
/** Jetonun süresi geçmişse yerel oturumun süresi (kuyruktaki işlemler gönderilirken PIN istenir). */
const LOCAL_SESSION_MS = 12 * 3600_000;

export interface PinRecord {
  key: string;
  membershipId: string;
  name: string;
  initials: string;
  terminalId: string;
  pinVersion?: string;
  /** base64 */
  salt: string;
  iterations: number;
  /** Türetilen 512 bitin ilk 256 biti (base64). */
  verifier: string;
  /** AES-GCM iv (12 bayt, base64). */
  iv: string;
  /** Şifreli oturum jetonu (base64). */
  wrapped: string;
  /** Jetonun sunucudaki bitişi. */
  tokenExpiresAt: string;
  lastOnlineLoginAt: string;
  fails: number;
  lockedUntil: string | null;
}

/** Çevrimdışı açılan oturum: `offline` işaretlidir. */
export type OfflineStaffSession = StaffSession & { offline?: true };

export interface OfflineAvailability {
  ok: boolean;
  /** Neden giremez (kilit, süre). */
  reason?: string;
}

export const NO_RECORD_TEXT = 'Bu cihazda çevrimdışı giriş için önce internet varken bir kez PIN ile giriş yapılmalı.';

const keyOf = (terminalId: string, membershipId: string) => `${terminalId}:${membershipId}`;

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new ApiError(0, 'Bu tarayıcı güvenli çevrimdışı girişi desteklemiyor.', 'POS_OFFLINE_PIN_UNSUPPORTED');
  return s;
}

const toB64 = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
const fromB64 = (s: string) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

function random(n: number): Uint8Array {
  const b = new Uint8Array(n);
  globalThis.crypto.getRandomValues(b);
  return b;
}

/** Sabit süreli karşılaştırma. */
export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<{ verifier: Uint8Array; key: CryptoKey }> {
  const s = subtle();
  const material = await s.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await s.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, material, 512));
  const key = await s.importKey('raw', bits.slice(32, 64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  return { verifier: bits.slice(0, 32), key };
}

/** Çevrimiçi başarılı girişten sonra: kaydı oluşturur / yeniler (sayaç sıfırlanır). */
export async function rememberPin(
  db: PosDb,
  input: { terminalId: string; staff: { membershipId: string; name: string; initials: string; qrOnly?: boolean }; pin: string; session: StaffSession },
  opts: { iterations?: number; now?: number; previousVersion?: string | null } = {},
): Promise<void> {
  const id = keyOf(input.terminalId, input.staff.membershipId);
  if (input.staff.qrOnly) return revokePin(db, input.terminalId, input.staff.membershipId);
  knownStaff(db, input.terminalId).add(input.staff.membershipId);
  const guards = revoked.get(db);
  const prior = guards?.get(id);
  // Güncel çevrimiçi giriş yeni sürüm getirebilir. Arada değişmiş bir listeyi ezme.
  const version = input.session.staff.pinVersion;
  if (version && prior?.version && prior.version === opts.previousVersion && prior.version !== version) {
    guards?.set(id, { blocked: false, version });
  }
  const generation = guards?.get(id);
  if (generation?.blocked) return;
  const iterations = opts.iterations ?? PIN_ITERATIONS;
  const salt = random(16);
  const iv = random(12);
  const { verifier, key } = await derive(input.pin, salt, iterations);
  const wrapped = await subtle().encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, new TextEncoder().encode(input.session.sessionToken));
  const rec: PinRecord = {
    key: keyOf(input.terminalId, input.staff.membershipId),
    membershipId: input.staff.membershipId,
    name: input.staff.name,
    initials: input.staff.initials,
    terminalId: input.terminalId,
    pinVersion: input.session.staff.pinVersion ?? undefined,
    salt: toB64(salt),
    iterations,
    verifier: toB64(verifier),
    iv: toB64(iv),
    wrapped: toB64(wrapped),
    tokenExpiresAt: input.session.expiresAt,
    lastOnlineLoginAt: new Date(opts.now ?? Date.now()).toISOString(),
    fails: 0,
    lockedUntil: null,
  };
  await serialized(id, async () => {
    if (generation !== revoked.get(db)?.get(id) || outdated(rec, generation)) return;
    await db.put('pins', rec, rec.key);
  });
}

/** Bu terminalde kimin çevrimdışı girebileceği. */
export async function offlineAvailability(db: PosDb, terminalId: string, now = Date.now()): Promise<Record<string, OfflineAvailability>> {
  const out: Record<string, OfflineAvailability> = {};
  for (const r of await db.getAll<PinRecord>('pins')) {
    if (r.terminalId !== terminalId || revoked.get(db)?.get(r.key)?.blocked || outdated(r, revoked.get(db)?.get(r.key))) continue;
    if (Date.parse(r.lastOnlineLoginAt) + PIN_RECORD_TTL_MS <= now) out[r.membershipId] = { ok: false, reason: 'Çevrimdışı giriş süresi doldu (7 gün)' };
    else if (r.lockedUntil && Date.parse(r.lockedUntil) > now) out[r.membershipId] = { ok: false, reason: `Çevrimdışı giriş ${timeOf(r.lockedUntil)}'e kadar kilitli` };
    else out[r.membershipId] = { ok: true };
  }
  return out;
}

/**
 * Çevrimdışı giriş. Hatalar sunucunun PIN hatalarıyla aynı biçimde
 * (`POS_PIN_INVALID` + `attemptsLeft`), ekran aynı metni gösterir.
 */
/** Aynı kişinin denemeleri sırayla: aynı anda gelen tahminlerin her biri sayaca yazılır. */
const attemptChains = new Map<string, Promise<unknown>>();

// Eski girişin geç tamamlanan yazımı, QR zorunluluğunu geri alamaz.
type PinGuard = { blocked: boolean; cleaned?: boolean; version?: string };
function outdated(record: PinRecord, guard?: PinGuard) {
  return !!(record.pinVersion && guard?.version && record.pinVersion !== guard.version);
}
const revoked = new WeakMap<PosDb, Map<string, PinGuard>>();

function serialized<T>(key: string, work: () => Promise<T>): Promise<T> {
  const prev = attemptChains.get(key) ?? Promise.resolve();
  const run = prev.then(work);
  const tail = run.catch(() => undefined);
  attemptChains.set(key, tail);
  void tail.then(() => {
    if (attemptChains.get(key) === tail) attemptChains.delete(key);
  });
  return run;
}

// Depo yanıt vermezse kasa kullanılabilir kalır. Eski PIN, silme başarıyla
// tamamlanıp sunucu tekrar izin verene kadar hiçbir koşulda açılmaz.
async function clearPin(db: PosDb, key: string, guard: PinGuard) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.delete('pins', key).then(() => { guard.cleaned = true; }),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 500); }),
    ]);
  } catch { /* Bir sonraki liste yenilemesinde yeniden dene. */ }
  finally { clearTimeout(timer); }
}

export function revokePin(db: PosDb, terminalId: string, membershipId: string) {
  const key = keyOf(terminalId, membershipId);
  const map = revoked.get(db) ?? new Map<string, PinGuard>();
  revoked.set(db, map);
  const guard = { blocked: true };
  map.set(key, guard);
  return serialized(key, () => clearPin(db, key, guard));
}

// Tam liste yenilenirken, henüz diske yazılmamış girişler de iptal edilebilmeli.
const knownByTerminal = new WeakMap<PosDb, Map<string, Set<string>>>();
function knownStaff(db: PosDb, terminalId: string) {
  const terminals = knownByTerminal.get(db) ?? new Map<string, Set<string>>();
  knownByTerminal.set(db, terminals);
  const known = terminals.get(terminalId) ?? new Set<string>();
  terminals.set(terminalId, known);
  return known;
}

export async function syncQrOnly(db: PosDb, terminalId: string, staff: { membershipId: string; qrOnly?: boolean; hasPin?: boolean; pinVersion?: string | null }[], options?: { complete: boolean }) {
  const tasks: Promise<void>[] = [];
  // Yüzlerce personel için tek okuma. Silmeden önce anahtarı sıralı olarak yeniden denetle.
  const recordsOnDevice = options?.complete ? db.getAll<PinRecord>('pins') : undefined;
  if (recordsOnDevice) {
    // Sadece sunucudan dönen tam terminal listesinde yokluk geçerlidir.
    const current = new Set(staff.map(p => p.membershipId));
    const known = knownStaff(db, terminalId);
    const removed = new Set([...known].filter(id => !current.has(id)));
    for (const id of removed) tasks.push(revokePin(db, terminalId, id));
    known.clear();
    for (const id of current) known.add(id);
    tasks.push(recordsOnDevice.then(async records => {
      for (const r of records) {
        if (r.terminalId !== terminalId || current.has(r.membershipId) || removed.has(r.membershipId) || known.has(r.membershipId)) continue;
        await revokePin(db, terminalId, r.membershipId);
      }
    }));
  }
  await Promise.all([...tasks, ...staff.map(async person => {
    if (person.qrOnly || person.hasPin === false) return revokePin(db, terminalId, person.membershipId);
    const key = keyOf(terminalId, person.membershipId);
    const map = revoked.get(db) ?? new Map<string, PinGuard>();
    revoked.set(db, map);
    const guard = map.get(key);
    if (guard?.blocked) {
      if (person.qrOnly !== false && person.hasPin !== true) return;
      if (!guard.cleaned) await serialized(key, () => clearPin(db, key, guard));
      if (map.get(key) !== guard || !guard.cleaned) return;
    }
    const version = person.pinVersion || undefined;
    if (!version && !guard?.blocked) return;
    if (guard?.blocked || version !== guard?.version) map.set(key, { blocked: false, version });
    if (version && recordsOnDevice) {
      const old = (await recordsOnDevice).find(r => r.key === key);
      if (!old || !outdated(old, map.get(key))) return;
    }
    if (version) await serialized(key, async () => {
      const record = await db.get<PinRecord>('pins', key);
      if (record && outdated(record, map.get(key))) await db.delete('pins', key);
    });
  })]);
}

const qrRequired = () => new ApiError(403, 'Bu hesap için telefonunuzla QR kodu okutun.', 'POS_QR_ONLY');

export function offlineLogin(db: PosDb, terminalId: string, staff: { membershipId: string; name: string; initials: string; qrOnly?: boolean }, pin: string, opts: { now?: number } = {}): Promise<OfflineStaffSession> {
  const key = keyOf(terminalId, staff.membershipId);
  if (staff.qrOnly) return revokePin(db, terminalId, staff.membershipId).then(() => { throw qrRequired(); });
  return serialized(key, async () => {
    const generation = revoked.get(db)?.get(key);
    if (generation?.blocked) throw qrRequired();
    const result = await attempt(db, terminalId, staff, pin, opts);
    if (generation !== revoked.get(db)?.get(key)) throw qrRequired();
    return result;
  });
}

async function attempt(db: PosDb, terminalId: string, staff: { membershipId: string; name: string; initials: string; qrOnly?: boolean }, pin: string, opts: { now?: number }): Promise<OfflineStaffSession> {
  const now = opts.now ?? Date.now();
  const key = keyOf(terminalId, staff.membershipId);
  const rec = await db.get<PinRecord>('pins', key);
  if (!rec || outdated(rec, revoked.get(db)?.get(key))) throw new ApiError(401, NO_RECORD_TEXT, 'POS_OFFLINE_PIN_NONE');
  if (Date.parse(rec.lastOnlineLoginAt) + PIN_RECORD_TTL_MS <= now) {
    throw new ApiError(401, 'Bu cihazdaki çevrimdışı giriş kaydının süresi doldu (son çevrimiçi girişten 7 gün). İnternet gelince PIN ile bir kez giriş yapın.', 'POS_OFFLINE_PIN_EXPIRED');
  }
  if (rec.lockedUntil && Date.parse(rec.lockedUntil) > now) {
    throw new ApiError(423, `Çok fazla hatalı deneme: bu cihazda çevrimdışı giriş ${timeOf(rec.lockedUntil)}'e kadar kilitli.`, 'POS_OFFLINE_PIN_LOCKED', { lockedUntil: rec.lockedUntil });
  }
  const { verifier, key: aes } = await derive(pin, fromB64(rec.salt), rec.iterations);
  let token: string | null = null;
  if (sameBytes(verifier, fromB64(rec.verifier))) {
    try {
      token = new TextDecoder().decode(await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(rec.iv) as BufferSource }, aes, fromB64(rec.wrapped) as BufferSource));
    } catch {
      token = null;
    }
  }
  if (!token) {
    const fails = (rec.lockedUntil && Date.parse(rec.lockedUntil) <= now ? 0 : rec.fails) + 1;
    const locked = fails >= PIN_MAX_FAILS;
    const lockedUntil = locked ? new Date(now + PIN_LOCK_MS).toISOString() : null;
    await db.put('pins', { ...rec, fails: locked ? 0 : fails, lockedUntil }, key);
    if (locked) throw new ApiError(423, `Çok fazla hatalı deneme: bu cihazda çevrimdışı giriş ${timeOf(lockedUntil!)}'e kadar kilitli.`, 'POS_OFFLINE_PIN_LOCKED', { lockedUntil });
    throw new ApiError(401, `PIN hatalı. ${PIN_MAX_FAILS - fails} deneme hakkınız kaldı.`, 'POS_PIN_INVALID', { attemptsLeft: PIN_MAX_FAILS - fails });
  }
  if (rec.fails || rec.lockedUntil) await db.put('pins', { ...rec, fails: 0, lockedUntil: null }, key);
  const tokenAlive = Date.parse(rec.tokenExpiresAt) > now;
  return {
    sessionToken: token,
    expiresAt: tokenAlive ? rec.tokenExpiresAt : new Date(now + LOCAL_SESSION_MS).toISOString(),
    staff: { membershipId: rec.membershipId, name: staff.name || rec.name, initials: staff.initials || rec.initials },
    offline: true,
  };
}

export async function clearPins(db: PosDb): Promise<void> {
  await db.clear('pins');
}
