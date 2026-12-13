/**
 * Belge ve sözleşme onayı (45. aşama): saf mantık. Veritabanına dokunmaz.
 *
 * Hukuki çerçeve: buradaki onay, kişinin belgeyi uygulama içinde okuduğunu
 * ve anladığını bildirdiği bir OKUNDU ONAYIDIR. 5070 sayılı Elektronik İmza
 * Kanunu anlamında güvenli elektronik imza değildir ve ıslak imzanın yerini
 * tuttuğu ileri sürülmez. Kayıt; kişiyi, sürümü, sürümün içerik özetini,
 * zamanı, IP adresini ve tarayıcı bilgisini saklayarak "kim, neyi, ne zaman
 * onayladı" sorusuna kanıt sağlar.
 */
import { createHash } from 'node:crypto';

/** Kişinin onay verirken kabul ettiği cümle. Kayda o anki haliyle yazılır. */
export const ACK_STATEMENT = 'Bu belgeyi baştan sona okudum, anladım ve içeriği hakkında bilgilendirildiğimi onaylıyorum.';

/** Arayüzde ve çıktılarda gösterilen hukuki not. */
export const ACK_LEGAL_NOTE =
  'Bu kayıt uygulama içi bir okundu onayıdır. 5070 sayılı Kanun kapsamında güvenli elektronik imza değildir ve ıslak imzanın yerine geçmez.';

export const MAX_TITLE = 160;
export const MAX_BODY = 50_000;
export const MAX_NOTE = 1000;
export const MAX_CHANGE_NOTE = 300;
export const MAX_TYPES = 30;
export const MAX_DOCUMENTS = 500;
export const MAX_AUDIENCE_ROWS = 300;
export const MAX_LATE_JOINER_DAYS = 90;
/** Aynı belge için iki elle hatırlatma arasındaki en kısa süre. */
export const REMINDER_COOLDOWN_MS = 6 * 3600_000;

/** Hazır belge türleri. Hesap kendi türlerini de ekleyebilir. */
export const BUILT_IN_TYPES = [
  { code: 'CONTRACT', name: 'Sözleşme' },
  { code: 'POLICY', name: 'Yönetmelik' },
  { code: 'INSTRUCTION', name: 'Talimat' },
  { code: 'NOTICE', name: 'Bilgilendirme' },
] as const;

export type BuiltInTypeCode = (typeof BUILT_IN_TYPES)[number]['code'];

export function builtInTypeName(code: string | null | undefined): string | null {
  return BUILT_IN_TYPES.find((t) => t.code === code)?.name ?? null;
}

/**
 * Metni saklanacak hale getirir: satır sonları tek tipe iner, görünmeyen
 * denetim karakterleri atılır, satır sonu boşlukları ve baştaki/sondaki boş
 * satırlar silinir. HTML saklanmaz ve hiçbir yerde HTML olarak çizilmez.
 */
export function normalizeBody(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/^\n+|\n+$/g, '');
}

export function normalizeTitle(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Sürümün içerik özeti: başlık, metin ve varsa ek dosyanın özeti. Aynı
 * içerik her zaman aynı özeti verir; tek harf değişse özet değişir. Onay
 * kaydına yazılır, böylece kişinin tam olarak neyi onayladığı sonradan
 * gösterilebilir.
 */
export function contentHash(v: { title: string; body: string; fileSha256?: string | null }): string {
  const canonical = JSON.stringify({ v: 1, title: v.title, body: v.body, file: v.fileSha256 ?? null });
  return createHash('sha256').update(canonical, 'utf8').digest('hex');
}

export const sha256Hex = (data: Buffer) => createHash('sha256').update(data).digest('hex');

export interface Audience {
  all: boolean;
  businessIds: string[];
  branchIds: string[];
  roleIds: string[];
  membershipIds: string[];
}

export const emptyAudience = (): Audience => ({ all: false, businessIds: [], branchIds: [], roleIds: [], membershipIds: [] });

export function audienceIsEmpty(a: Audience): boolean {
  return !a.all && a.businessIds.length + a.branchIds.length + a.roleIds.length + a.membershipIds.length === 0;
}

export interface AudiencePerson {
  membershipId: string;
  roleId: string;
  /** Hesap sahibi rolündeki kişi: yalnızca adıyla seçilirse hedef kitleye girer. */
  isOwner: boolean;
  /** Kişinin çalıştığı şubeler (birimi olmayan kişi hesabın bütün şubelerinde çalışır). */
  branches: { id: string; businessId: string }[];
}

/**
 * Kişi belgenin hedef kitlesinde mi?
 *
 * - Adıyla seçilen kişi her zaman içindedir.
 * - Hesap sahibi başka hiçbir yolla içine girmez (belgeyi yayınlayan taraftır).
 * - "Herkes" seçiliyse hesaptaki diğer herkes içindedir.
 * - Aksi halde: (işletme ya da şube seçilmediyse her yer, seçildiyse
 *   onlardan birinde çalışan) VE (rol seçilmediyse her rol, seçildiyse o
 *   rollerden biri). İşletme, şube ve rol hiç seçilmediyse yalnızca adıyla
 *   seçilenler içindedir.
 */
export function matchesAudience(a: Audience, p: AudiencePerson): boolean {
  if (a.membershipIds.includes(p.membershipId)) return true;
  if (p.isOwner) return false;
  if (a.all) return true;
  const hasUnits = a.businessIds.length + a.branchIds.length > 0;
  const hasRoles = a.roleIds.length > 0;
  if (!hasUnits && !hasRoles) return false;
  const unitOk = !hasUnits || p.branches.some((b) => a.branchIds.includes(b.id) || a.businessIds.includes(b.businessId));
  const roleOk = !hasRoles || a.roleIds.includes(p.roleId);
  return unitOk && roleOk;
}

export interface PublishedVersionRef {
  id: string;
  number: number;
  requiresReconfirm: boolean;
  publishedAt: Date;
}

/** Yayındaki (en yeni) sürüm. */
export function currentVersion<V extends { number: number }>(published: V[]): V | null {
  return published.reduce<V | null>((best, v) => (!best || v.number > best.number ? v : best), null);
}

/**
 * Geçerli onayın başladığı sürüm: yeniden onay isteyen en yeni sürüm (yoksa
 * ilk sürüm). Kişinin bu sürüme ya da daha yenisine verdiği onay geçerlidir;
 * daha eskisine verdiği onay geçmişte kalır.
 */
export function baselineVersion<V extends { number: number; requiresReconfirm: boolean }>(published: V[]): V | null {
  if (published.length === 0) return null;
  const sorted = [...published].sort((x, y) => x.number - y.number);
  for (let i = sorted.length - 1; i > 0; i -= 1) if (sorted[i].requiresReconfirm) return sorted[i];
  return sorted[0];
}

export type PersonState = 'INFO' | 'CONFIRMED' | 'REJECTED' | 'OVERDUE' | 'PENDING';

export const STATE_LABEL: Record<PersonState, string> = {
  INFO: 'Onay istenmiyor',
  CONFIRMED: 'Onayladı',
  REJECTED: 'İtiraz etti',
  OVERDUE: 'Süresi geçti',
  PENDING: 'Bekliyor',
};

const addDaysStr = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Kişi için son onay günü ("YYYY-AA-GG") ya da süre yoksa null. Belge
 * yayınlandıktan (geçerli sürümden) sonra katılan kişiye, katıldığı günden
 * itibaren `lateJoinerDays` gün tanınır; belgenin günü daha ilerideyse o geçerlidir.
 */
export function effectiveDueDay(opts: {
  dueDay: string | null;
  lateJoinerDays: number;
  /** Geçerli onayın başladığı sürümün yayın günü. */
  baselineDay: string;
  /** Kişinin hesaba katıldığı gün. */
  joinedDay: string;
}): string | null {
  if (!opts.dueDay) return null;
  if (opts.joinedDay <= opts.baselineDay) return opts.dueDay;
  const own = addDaysStr(opts.joinedDay, opts.lateJoinerDays);
  return own > opts.dueDay ? own : opts.dueDay;
}

export function personState(opts: {
  requiresConfirmation: boolean;
  baselineNumber: number;
  /** Kişinin onayladığı sürüm numaraları. */
  confirmedNumbers: number[];
  /** Kişinin son sorusu/itirazı. */
  lastResponse?: { kind: 'QUESTION' | 'REJECTION'; versionNumber: number } | null;
  dueDay: string | null;
  today: string;
}): PersonState {
  if (!opts.requiresConfirmation) return 'INFO';
  if (opts.confirmedNumbers.some((n) => n >= opts.baselineNumber)) return 'CONFIRMED';
  if (opts.lastResponse?.kind === 'REJECTION' && opts.lastResponse.versionNumber >= opts.baselineNumber) return 'REJECTED';
  if (opts.dueDay && opts.today > opts.dueDay) return 'OVERDUE';
  return 'PENDING';
}

export interface Progress {
  total: number;
  confirmed: number;
  pending: number;
  overdue: number;
  rejected: number;
  /** Onaylayanların yüzdesi (tam sayı); hedef kitle boşsa 0. */
  percent: number;
}

export function summarize(states: PersonState[]): Progress {
  const count = (s: PersonState) => states.filter((x) => x === s).length;
  const total = states.length;
  const confirmed = count('CONFIRMED');
  return {
    total,
    confirmed,
    pending: count('PENDING'),
    overdue: count('OVERDUE'),
    rejected: count('REJECTED'),
    percent: total ? Math.floor((confirmed * 100) / total) : 0,
  };
}

/** Elle hatırlatma şimdi gönderilebilir mi? Gönderilemezse kaç dakika sonra. */
export function reminderWait(lastReminderAt: Date | null, now: Date): number {
  if (!lastReminderAt) return 0;
  const left = lastReminderAt.getTime() + REMINDER_COOLDOWN_MS - now.getTime();
  return left > 0 ? Math.ceil(left / 60_000) : 0;
}

/** Yüklenen dosyanın adından güvenli, yalnızca gösterim için kullanılan ad. */
export function safeFileName(raw: string | undefined, ext: string): string {
  const base = (raw ?? '')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001F\u007F"<>|:*?]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.[A-Za-z0-9]{1,5}$/, '')
    .slice(0, 100);
  return `${base || 'belge'}.${ext}`;
}

/** Onay kaydının kısa, insanın okuyabileceği numarası (kimliğin ilk 8 hanesi, büyük harf). */
export const recordNo = (confirmationId: string) => confirmationId.replace(/-/g, '').slice(0, 8).toUpperCase();
