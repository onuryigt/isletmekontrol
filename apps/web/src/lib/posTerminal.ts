/**
 * Satış terminali (/satis) cihaz bilgileri. Cihaz anahtarı kalıcıdır
 * (localStorage); personel oturumu sekmeyle biter (sessionStorage). Panelden
 * "bu cihazı terminal yap" da aynı anahtara yazar. Depolama erişimi gizli
 * sekmede ya da kapalı çerezde hata verebilir: hepsi try/catch ile sarılı.
 */
import type { SalePackage, StaffSession } from './pos';

/** Cihaz anahtarı (`ipt_...`). */
export const POS_TERMINAL_KEY = 'ik.pos.terminal';
/** Personel oturumu (JSON StaffSession). */
export const POS_SESSION_KEY = 'ik.pos.session';
/** Son satış paketi (anında açılış için). */
export const POS_PACKAGE_KEY = 'ik.pos.package';

function get(store: () => Storage, key: string): string | null {
  try {
    return store().getItem(key);
  } catch {
    return null;
  }
}
function set(store: () => Storage, key: string, value: string | null) {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, value);
  } catch {
    /* depolama kapalı: yalnızca bellekte kalır */
  }
}
const local = () => window.localStorage;
const session = () => window.sessionStorage;

export const readTerminalToken = () => get(local, POS_TERMINAL_KEY);
export const writeTerminalToken = (token: string | null) => set(local, POS_TERMINAL_KEY, token);

export function readStaffSession(now = Date.now()): StaffSession | null {
  const raw = get(session, POS_SESSION_KEY);
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as StaffSession;
    if (!s?.sessionToken || (s.expiresAt && new Date(s.expiresAt).getTime() <= now)) return null;
    return s;
  } catch {
    return null;
  }
}
export const writeStaffSession = (s: StaffSession | null) => set(session, POS_SESSION_KEY, s ? JSON.stringify(s) : null);

export type SaleChannel = 'TAKEAWAY' | 'DINE_IN';
const packageKey = (channel: SaleChannel) => POS_PACKAGE_KEY + '.' + channel;

export function readCachedPackage(terminalId?: string, channel: SaleChannel = 'TAKEAWAY'): SalePackage | null {
  // Eski anahtarın hangi satış türünden geldiği bilinmiyor.
  const raw = get(local, packageKey(channel));
  if (!raw) return null;
  try {
    const pkg = JSON.parse(raw) as SalePackage;
    if (!pkg || !Array.isArray(pkg.items) || !Array.isArray(pkg.categories)) return null;
    if (terminalId && pkg.terminal?.id !== terminalId) return null;
    return pkg;
  } catch {
    return null;
  }
}
export function writeCachedPackage(pkg: SalePackage | null, channel: SaleChannel = 'TAKEAWAY') {
  set(local, POS_PACKAGE_KEY, null);
  if (!pkg) {
    set(local, packageKey('TAKEAWAY'), null);
    set(local, packageKey('DINE_IN'), null);
    return;
  }
  const key = packageKey(channel);
  // Depolama dolduğunda eski fiyatla satışa dönme.
  set(local, key, null);
  set(local, key, JSON.stringify(pkg));
}
