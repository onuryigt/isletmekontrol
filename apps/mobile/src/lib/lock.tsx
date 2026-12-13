/**
 * Uygulama kilidi (53. aşama): açılışta ve arka plandan seçilen süreden sonra
 * dönüldüğünde yüz tanıma / parmak izi (telefonda yoksa uygulama içi PIN)
 * ister. Varsayılan kapalı; açılınca süre 5 dakika. Ayarlar bu telefona ve
 * bu oturuma aittir, güvenli depoda tutulur ve çıkışta silinir.
 */
import * as LocalAuthentication from 'expo-local-authentication';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';

import { readKey, writeKey } from './storage';

export const LOCK_KEYS = {
  enabled: 'ik.lock.enabled',
  timeout: 'ik.lock.timeout',
  pin: 'ik.lock.pin',
} as const;

export const LOCK_TIMEOUTS: { minutes: number; label: string }[] = [
  { minutes: 0, label: 'Hemen' },
  { minutes: 1, label: '1 dakika' },
  { minutes: 5, label: '5 dakika' },
  { minutes: 15, label: '15 dakika' },
];
export const DEFAULT_LOCK_TIMEOUT = 5;
/** Bu kadar yanlış PIN'den sonra oturum kapatılır. */
export const MAX_PIN_TRIES = 5;
export const PIN_RE = /^\d{4,6}$/;

export interface LockSettings {
  enabled: boolean;
  timeout: number;
  hasPin: boolean;
}

/** Arka plandan dönüşte kilit gerekir mi (süre dakika; 0 = hemen). */
export function shouldLock(enabled: boolean, backgroundAt: number | null, now: number, timeoutMinutes: number): boolean {
  if (!enabled || backgroundAt === null) return false;
  return now - backgroundAt >= timeoutMinutes * 60_000;
}

export function parseTimeout(v: string | null): number {
  const n = Number(v);
  return LOCK_TIMEOUTS.some((t) => t.minutes === n) && v !== null && v !== '' ? n : DEFAULT_LOCK_TIMEOUT;
}

export function pinError(pin: string, repeat: string): string | null {
  if (!PIN_RE.test(pin)) return 'PIN 4 ile 6 rakam arasında olmalı.';
  if (pin !== repeat) return 'İki PIN aynı değil.';
  return null;
}

/** Telefonda kayıtlı yüz tanıma / parmak izi var mı; varsa adı. */
export async function biometricInfo(): Promise<{ available: boolean; label: string }> {
  try {
    const [hardware, enrolled] = await Promise.all([LocalAuthentication.hasHardwareAsync(), LocalAuthentication.isEnrolledAsync()]);
    if (!hardware || !enrolled) return { available: false, label: 'Biyometrik doğrulama' };
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    const face = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION);
    const finger = types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT);
    return { available: true, label: face && !finger ? 'Yüz tanıma' : finger && !face ? 'Parmak izi' : 'Yüz tanıma / parmak izi' };
  } catch {
    return { available: false, label: 'Biyometrik doğrulama' };
  }
}

export async function authenticate(promptMessage = 'Uygulamanın kilidini açın'): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Vazgeç' });
    return r.success;
  } catch {
    return false;
  }
}

export async function loadLockSettings(): Promise<LockSettings> {
  const [enabled, timeout, pin] = await Promise.all([readKey(LOCK_KEYS.enabled), readKey(LOCK_KEYS.timeout), readKey(LOCK_KEYS.pin)]);
  return { enabled: enabled === '1', timeout: parseTimeout(timeout), hasPin: !!pin };
}

/** Çıkışta kilit ayarları silinir (telefonu bir sonraki kullanan için). */
export async function clearLockSettings(): Promise<void> {
  await Promise.all([writeKey(LOCK_KEYS.enabled, null), writeKey(LOCK_KEYS.timeout, null), writeKey(LOCK_KEYS.pin, null)]);
}

interface LockValue {
  ready: boolean;
  settings: LockSettings;
  locked: boolean;
  /** Kilidi açar (doğrulama yapıldıktan sonra). */
  unlock(): void;
  enable(opts: { pin?: string | null }): Promise<void>;
  disable(): Promise<void>;
  setTimeoutMinutes(m: number): Promise<void>;
  setPin(pin: string | null): Promise<void>;
  checkPin(pin: string): Promise<boolean>;
}

const LockContext = createContext<LockValue | null>(null);

export function LockProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [settings, setSettings] = useState<LockSettings>({ enabled: false, timeout: DEFAULT_LOCK_TIMEOUT, hasPin: false });
  const [locked, setLocked] = useState(false);
  const backgroundAt = useRef<number | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    let alive = true;
    void loadLockSettings().then((s) => {
      if (!alive) return;
      setSettings(s);
      // Açılışta kilit açıksa önce doğrulama istenir.
      setLocked(s.enabled);
      setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    // Yalnız "background" sayılır: doğrulama penceresi iOS'ta "inactive" yapar.
    const sub = AppState.addEventListener('change', (state: AppStateStatus) => {
      if (state === 'background') {
        if (backgroundAt.current === null) backgroundAt.current = Date.now();
      } else if (state === 'active') {
        const s = settingsRef.current;
        if (shouldLock(s.enabled, backgroundAt.current, Date.now(), s.timeout)) setLocked(true);
        backgroundAt.current = null;
      }
    });
    return () => sub.remove();
  }, []);

  const enable = useCallback(async ({ pin }: { pin?: string | null }) => {
    if (pin) await writeKey(LOCK_KEYS.pin, pin);
    await writeKey(LOCK_KEYS.enabled, '1');
    setSettings((s) => ({ ...s, enabled: true, hasPin: s.hasPin || !!pin }));
  }, []);
  const disable = useCallback(async () => {
    await Promise.all([writeKey(LOCK_KEYS.enabled, null), writeKey(LOCK_KEYS.pin, null)]);
    setSettings((s) => ({ ...s, enabled: false, hasPin: false }));
    setLocked(false);
  }, []);
  const setTimeoutMinutes = useCallback(async (m: number) => {
    await writeKey(LOCK_KEYS.timeout, String(m));
    setSettings((s) => ({ ...s, timeout: m }));
  }, []);
  const setPin = useCallback(async (pin: string | null) => {
    await writeKey(LOCK_KEYS.pin, pin);
    setSettings((s) => ({ ...s, hasPin: !!pin }));
  }, []);
  const checkPin = useCallback(async (pin: string) => {
    const saved = await readKey(LOCK_KEYS.pin);
    return !!saved && saved === pin;
  }, []);
  const unlock = useCallback(() => setLocked(false), []);

  const value = useMemo<LockValue>(
    () => ({ ready, settings, locked, unlock, enable, disable, setTimeoutMinutes, setPin, checkPin }),
    [ready, settings, locked, unlock, enable, disable, setTimeoutMinutes, setPin, checkPin],
  );
  return <LockContext.Provider value={value}>{children}</LockContext.Provider>;
}

export function useLock(): LockValue {
  const v = useContext(LockContext);
  if (!v) throw new Error('useLock LockProvider içinde kullanılmalı');
  return v;
}
