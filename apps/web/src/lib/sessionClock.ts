/** Yalnız zamanlama ve sekmeleri eşleştirme içindir. Yetkiyi sunucu denetler. */
function sessionInfo(token: string | null) {
  try {
    const raw = token?.split('.')[1];
    if (!raw) return null;
    const data = JSON.parse(atob(raw.replace(/-/g, '+').replace(/_/g, '/')));
    if (!data?.sid || !data.sub || !Number.isSafeInteger(data.iat) || !Number.isSafeInteger(data.exp) || data.exp <= data.iat) return null;
    return { id: data.sid, user: data.sub, portal: data.portal, start: data.iat * 1000, end: data.exp * 1000 };
  } catch {
    return null;
  }
}

export function sameSession(before: string | null, after: string | null): boolean {
  const a = sessionInfo(before);
  const b = sessionInfo(after);
  return !!a && !!b && a.id === b.id && a.user === b.user && a.portal === b.portal && b.start >= a.start && b.end >= a.end;
}

export function sessionClock(token: string, interval?: number) {
  const info = sessionInfo(token);
  const start = info?.start ?? Date.now();
  const wait = interval && Number.isSafeInteger(interval) && interval > 0
    ? interval * 1000
    : info ? Math.max(1000, Math.min(300_000, Math.floor((info.end - start) / 4000) * 1000)) : 300_000;
  return { due: start + wait, end: info?.end };
}

/** Arka plan sorguları, zamanlayıcılar ve sekmeye dönmek kullanım sayılmaz. */
export function listenForActivity(
  clock: ReturnType<typeof sessionClock>, renew: () => Promise<number | null>, expire: () => void,
) {
  let active = true;
  let pending = false;
  let due = clock.due;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const expired = () => {
    if (!active) return true;
    if (clock.end === undefined || Date.now() < clock.end) return false;
    active = false;
    expire();
    return true;
  };
  const checkExpiry = () => {
    if (expiry) clearTimeout(expiry);
    if (!expired() && clock.end !== undefined) expiry = setTimeout(checkExpiry, Math.min(86_400_000, clock.end - Date.now()));
  };
  const check = async () => {
    scheduled = undefined;
    if (expired() || pending || document.visibilityState === 'hidden') return;
    if (Date.now() < due) {
      scheduled = setTimeout(check, Math.min(86_400_000, due - Date.now()));
      return;
    }
    pending = true;
    try {
      const delay = await renew();
      // Geçici hatada tekrar denemek için yeni bir kullanıcı hareketi gerekir.
      due = delay === null ? Infinity : Date.now() + delay;
    } finally {
      pending = false;
    }
  };
  const activity = () => {
    if (scheduled === undefined && !pending && Number.isFinite(due)) void check();
  };
  const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input'];
  events.forEach(e => window.addEventListener(e, activity, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', checkExpiry);
  window.addEventListener('pageshow', checkExpiry);
  checkExpiry();
  return () => {
    active = false;
    clearTimeout(scheduled);
    clearTimeout(expiry);
    events.forEach(e => window.removeEventListener(e, activity, true));
    document.removeEventListener('visibilitychange', checkExpiry);
    window.removeEventListener('pageshow', checkExpiry);
  };
}
