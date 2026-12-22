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

export function samePerson(before: string, after: string): boolean {
  const a = sessionInfo(before);
  const b = sessionInfo(after);
  return !!a && !!b && a.user === b.user && a.portal === b.portal;
}

// Anahtarı saklayan sekme aldığı anı işaretler. Saat farkı sabitken sunucu
// zamanıyla cihaz saatini karıştırmayız. Bu kayıt hiçbir yetki vermez.
const RECEIVED = 'ik.session.received';
export function rememberReceipt(token: string | null) {
  const info = sessionInfo(token);
  try {
    if (!info) localStorage.removeItem(RECEIVED);
    else localStorage.setItem(RECEIVED, JSON.stringify({ id: info.id, start: info.start, at: Date.now() }));
  } catch { /* Özel sekmede yalnız bellek kullanılır. */ }
}

export function receivedAt(token: string | null) {
  const info = sessionInfo(token);
  const now = Date.now();
  if (!info) return now;
  try {
    const stamp = JSON.parse(localStorage.getItem(RECEIVED) ?? 'null');
    if (stamp?.id === info.id && stamp.start === info.start && Number.isSafeInteger(stamp.at) && stamp.at <= now) return stamp.at;
  } catch { /* Daha önceki sürümde kayıt yoktur. */ }
  return now;
}

export function sessionClock(token: string, interval?: number, start = receivedAt(token)) {
  const info = sessionInfo(token);
  const life = info ? info.end - info.start : undefined;
  const wait = interval && Number.isSafeInteger(interval) && interval > 0
    ? interval * 1000
    : life ? Math.max(1000, Math.min(300_000, Math.floor(life / 4000) * 1000)) : 300_000;
  return { due: start + wait, end: life ? start + life : undefined };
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
    if (expired() || pending) return;
    // Görünürken başlayan bir hareketin tek yenilemesini sekme gizlendi diye
    // düşürme. Uyku sonrası artık güncel olmayan hareketi de oynatma.
    if (document.visibilityState === 'hidden' && Date.now() - due > 60_000) return;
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
  const activity = (event: Event) => {
    if (expired()) {
      event.stopImmediatePropagation();
      return;
    }
    if (document.visibilityState !== 'hidden' && scheduled === undefined && !pending && Number.isFinite(due)) void check();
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
