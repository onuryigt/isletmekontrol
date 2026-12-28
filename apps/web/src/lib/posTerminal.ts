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
export const POS_PRINT_KIT_KEY = 'ik.pos.printkit';
export function writeTerminalToken(token: string | null) {
  if (!token || token !== readTerminalToken()) set(local, POS_PRINT_KIT_KEY, null);
  set(local, POS_TERMINAL_KEY, token);
}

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
// Eski kayıt, doğrulanmış fiyatlardan ayrı tutulur. Diğer kasalara dağıtılmaz.
const legacyKey = POS_PACKAGE_KEY + '.legacy';
function legacyRecord(terminalId: string) {
  const raw = get(local, legacyKey);
  try {
    const record: { channel: SaleChannel | null; pkg: SalePackage } = raw
      ? JSON.parse(raw) : { channel: null, pkg: JSON.parse(get(local, POS_PACKAGE_KEY) ?? 'null') };
    const p = record.pkg;
    if (!terminalId || p?.terminal?.id !== terminalId || !p.version ||
      !Array.isArray(p.categories) || !p.categories.every(c => c?.id && typeof c.name === 'string') ||
      !Array.isArray(p.items) || !p.items.length ||
      !p.items.every(i => i?.id && typeof i.name === 'string' && Number.isSafeInteger(i.price) && i.price >= 0) ||
      !Array.isArray(p.optionGroups ?? []) || !Array.isArray(p.notePresets ?? [])) return null;
    return record;
  } catch {
    return null;
  }
}

export function reviewLegacyMenu(terminalId: string, channel: SaleChannel) {
  if (readCachedPackage(terminalId, channel)) return null;
  const record = legacyRecord(terminalId);
  return record && (record.channel === null || record.channel === channel) ? record : null;
}

function saveLegacyMenu(pkg: SalePackage, channel: SaleChannel | null) {
  const raw = JSON.stringify({ pkg, channel });
  set(local, legacyKey, raw);
  if (get(local, legacyKey) !== raw) return false;
  set(local, POS_PACKAGE_KEY, null);
  return true;
}

export function confirmLegacyMenu(pkg: SalePackage, channel: SaleChannel) {
  const current = reviewLegacyMenu(pkg.terminal.id, channel);
  if (!current || JSON.stringify(current.pkg) !== JSON.stringify(pkg)) return false;
  return saveLegacyMenu(pkg, channel);
}

// Aynı sekmedeki yazımlar storage olayı üretmez. Ana kasa fiyat belleğini anında geçersiz kılar.
let menuRevision = 0;
export const cachedMenuRevision = () => menuRevision;

export function writeCachedPackage(pkg: SalePackage | null, channel: SaleChannel = 'TAKEAWAY') {
  menuRevision++;
  if (!pkg) {
    set(local, POS_PACKAGE_KEY, null);
    set(local, legacyKey, null);
    set(local, packageKey('TAKEAWAY'), null);
    set(local, packageKey('DINE_IN'), null);
    return;
  }
  const other = channel === 'DINE_IN' ? 'TAKEAWAY' : 'DINE_IN';
  const old = reviewLegacyMenu(pkg.terminal.id, other);
  if (old) saveLegacyMenu(old.pkg, old.channel);
  else {
    set(local, POS_PACKAGE_KEY, null);
    set(local, legacyKey, null);
  }
  const key = packageKey(channel);
  // Depolama dolduğunda eski fiyatla satışa dönme.
  set(local, key, null);
  const raw = JSON.stringify(pkg);
  set(local, key, raw);
  return get(local, key) === raw;
}
