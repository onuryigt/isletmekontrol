/**
 * Bildirim kategorileri ve kişisel tercihler (saf mantık).
 *
 * Her bildirim türü (`kind`) bir kategoriye girer. Kişi her kategori için
 * iki şey seçer: uygulama içinde görünsün mü, telefona gönderilsin mi.
 * Uygulama içi kapalıysa bildirim hiç oluşturulmaz, telefona da gitmez.
 * Hesap kategorisi (davet, hesap kapanışı, abonelik) kapatılamaz.
 */
export type NotificationCategory = 'SALES' | 'SHIFTS' | 'TASKS' | 'LEAVES' | 'ACCOUNT';

export const CATEGORIES: { code: NotificationCategory; label: string; description: string; locked?: boolean; permission?: string }[] = [
  {
    code: 'SALES',
    label: 'Satış ve ciro uyarıları',
    description: 'Hedefin altında kapanan gün, gün içinde hedefin gerisinde kalan ya da satışı duran şube.',
    permission: 'SALES_VIEW',
  },
  { code: 'SHIFTS', label: 'Vardiyalar', description: 'Size yazılan, değişen ya da iptal edilen vardiyalar.' },
  { code: 'TASKS', label: 'Görevler', description: 'Size verilen ve tamamlanan görevler.' },
  { code: 'LEAVES', label: 'İzinler', description: 'İzin talepleri ve sonuçları.' },
  { code: 'ACCOUNT', label: 'Hesap', description: 'Davetler, abonelik ve hesapla ilgili önemli duyurular.', locked: true },
];

export const CATEGORY_CODES = CATEGORIES.map((c) => c.code);

export function categoryOf(kind: string): NotificationCategory {
  if (kind.startsWith('SALES_')) return 'SALES';
  if (kind.startsWith('SHIFT_')) return 'SHIFTS';
  if (kind.startsWith('TASK_')) return 'TASKS';
  if (kind.startsWith('LEAVE_')) return 'LEAVES';
  return 'ACCOUNT';
}

export interface StoredPreference {
  mutedInApp: string[];
  mutedPush: string[];
}

export function inAppOn(pref: StoredPreference | null | undefined, cat: NotificationCategory): boolean {
  if (cat === 'ACCOUNT' || !pref) return true;
  return !pref.mutedInApp.includes(cat);
}

export function pushOn(pref: StoredPreference | null | undefined, cat: NotificationCategory): boolean {
  if (cat === 'ACCOUNT' || !pref) return true;
  return inAppOn(pref, cat) && !pref.mutedPush.includes(cat);
}

export const wantsInApp = (pref: StoredPreference | null | undefined, kind: string) => inAppOn(pref, categoryOf(kind));
export const wantsPush = (pref: StoredPreference | null | undefined, kind: string) => pushOn(pref, categoryOf(kind));

/** Kullanıcının gönderdiği seçimleri saklanacak listelere çevirir. Kilitli kategori her zaman açık. */
export function toStored(choices: { code: string; inApp: boolean; push: boolean }[], previous?: StoredPreference | null): StoredPreference {
  const mutedInApp = new Set(previous?.mutedInApp ?? []);
  const mutedPush = new Set(previous?.mutedPush ?? []);
  for (const c of choices) {
    const def = CATEGORIES.find((x) => x.code === c.code);
    if (!def || def.locked) continue;
    if (c.inApp) mutedInApp.delete(c.code);
    else mutedInApp.add(c.code);
    if (c.push) mutedPush.delete(c.code);
    else mutedPush.add(c.code);
  }
  return { mutedInApp: [...mutedInApp].sort(), mutedPush: [...mutedPush].sort() };
}
