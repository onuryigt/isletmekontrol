/**
 * Bildirim kategorileri ve kişisel tercihler (saf mantık).
 *
 * Her bildirim türü (`kind`) bir kategoriye girer. Kişi her kategori için
 * üç şey seçer: uygulama içinde görünsün mü, telefona gönderilsin mi,
 * e-postayla gönderilsin mi. Uygulama içi kapalıysa bildirim hiç
 * oluşturulmaz, telefona ve e-postaya da gitmez. Telefon varsayılan açık,
 * e-posta varsayılan kapalıdır. Hesap kategorisi (davet, hesap kapanışı,
 * abonelik) kapatılamaz; e-postası da her zaman açıktır.
 */
export type NotificationCategory = 'SALES' | 'REPORTS' | 'CATALOG' | 'COMPLAINTS' | 'RESERVATIONS' | 'SHIFTS' | 'TASKS' | 'LEAVES' | 'ATTENDANCE' | 'COUNTS' | 'PERSONNEL' | 'DOC_ACKS' | 'FINANCE' | 'STOCK' | 'AI' | 'ASSISTANT_BRIEF' | 'ASSISTANT_REPLIES' | 'INSPECTIONS' | 'REMINDERS' | 'ANNOUNCEMENTS' | 'RELEASE_NOTES' | 'SUPPORT' | 'WEEKLY_SUMMARY' | 'ACCOUNT';

/** `permission`: kategori bu izinlerden biri olana gösterilir; verilmezse herkese. */
export const CATEGORIES: { code: NotificationCategory; label: string; description: string; locked?: boolean; permission?: string | string[] }[] = [
  {
    code: 'SALES',
    label: 'Satış ve ciro uyarıları',
    description: 'Hedefin altında kapanan gün, gün içinde hedefin gerisinde kalan ya da satışı duran şube.',
    permission: 'SALES_VIEW',
  },
  {
    code: 'REPORTS',
    label: 'Rapor dosyaları',
    description: 'Arka planda hazırlattığınız rapor dosyası hazır olduğunda ya da hazırlanamadığında.',
    permission: 'SALES_VIEW',
  },
  {
    code: 'CATALOG',
    label: 'Fiyat ve menü değişiklikleri',
    description: 'Şubenizde değişen fiyatlar, menüye eklenen ya da satıştan kalkan ürünler, şubelerin önerdiği ürünler ve sonuçları.',
    permission: 'POS_MANAGE',
  },
  {
    code: 'COMPLAINTS',
    label: 'Müşteri şikâyetleri',
    description: 'Süresinde açıklanmayıp size devredilen şikâyetler. E-postası varsayılan açıktır.',
    permission: 'POS_MANAGE',
  },
  {
    code: 'RESERVATIONS',
    label: 'Rezervasyon istekleri',
    description: 'Misafirin internet sayfanızdan bıraktığı ya da iptal ettiği rezervasyonlar ve ziyaret sonrası verdiği puanlar.',
    permission: 'POS_RESERVATION',
  },
  { code: 'SHIFTS', label: 'Vardiyalar', description: 'Size yazılan, değişen ya da iptal edilen vardiyalar.' },
  { code: 'TASKS', label: 'Görevler', description: 'Size verilen ve tamamlanan görevler.' },
  { code: 'LEAVES', label: 'İzinler', description: 'İzin talepleri ve sonuçları.' },
  {
    code: 'ATTENDANCE',
    label: 'Mesai, mola ve onaylar',
    description: 'Mola hakkı aşımı, açık kalan mola, fazla mesai kayıtları, mesai düzeltmeleri ve vardiya içi talepler (mola uzatma, erken çıkış gibi).',
  },
  {
    code: 'COUNTS',
    label: 'Gün sonu sayımları',
    description: 'Kör sayımda kasada ya da üründe beklenenden fark çıkan şube.',
    permission: 'COUNT_MANAGE',
  },
  {
    code: 'PERSONNEL',
    label: 'Personel dosyası',
    description: 'Süresi dolan belgeler, onay bekleyen ya da sonuçlanan özlük bilgileri, dosyanıza eklenen uyarı ve teşekkür kayıtları.',
  },
  {
    code: 'DOC_ACKS',
    label: 'Belge onayları',
    description: 'Onayınızı bekleyen belgeler, hatırlatmalar, süresi geçen onaylar ve belge sorularının yanıtları.',
  },
  {
    code: 'FINANCE',
    label: 'Gider ve kasa',
    description: 'Girilmeyen gün sonu kasa kapanışı, onay bekleyen kapanış, kapanışta çıkan kasa farkı, iş günü bittiği halde açık kalan kasa, kasada sınırı aşan nakit, onay bekleyen ve sonuçlanan faturalar, aktarılmayı bekleyen yeni e-Faturalar.',
    // Açık kalan kasa bildirimi satış ekranı yöneticisine gider; finans modülü kapalı olsa da kapatabilmeli.
    // Fatura vadesi ve toplu okuma özeti de buradadır; alan herkes kapatabilmeli.
    permission: ['CASH_CLOSE_SUBMIT', 'POS_MANAGE', 'FINANCE_VIEW', 'INVOICE_CREATE'],
  },
  {
    code: 'STOCK',
    label: 'Stok',
    description: 'Kritik seviyenin altına düşen stok ürünleri.',
    permission: 'STOCK_VIEW',
  },
  {
    code: 'ASSISTANT_BRIEF',
    label: 'Asistan özeti',
    description: 'Seçtiğiniz şubenin günlük satış özeti ve riskleri.',
    permission: 'AI_USE',
  },
  {
    code: 'ASSISTANT_REPLIES',
    label: 'Asistan yanıtları',
    description: 'Sorunuzun yanıtı siz sohbetten ayrıldıktan sonra hazır olduğunda ya da hazırlanamadığında.',
    permission: 'AI_USE',
  },
  {
    code: 'AI',
    label: 'Yapay zekâ',
    description: 'Aylık yapay zekâ kredisi azaldığında ya da bittiğinde uyarı.',
    permission: 'AI_MANAGE',
  },
  {
    code: 'INSPECTIONS',
    label: 'Operasyon denetimleri',
    description: 'Size atanan ya da süresi geçen denetimler, tamamlanan denetimlerin sonucu ve kritik maddeler.',
    permission: 'INSPECTION_PERFORM',
  },
  {
    code: 'REMINDERS',
    label: 'Hatırlatmalar',
    description: 'Yaklaşan vardiyanız, giriş yapmadığınız ya da çıkışı unuttuğunuz vardiya ve son zamanı yaklaşan veya geçen görevleriniz için hatırlatmalar.',
  },
  {
    code: 'ANNOUNCEMENTS',
    label: 'Duyurular',
    description: 'Yöneticilerinizin size gönderdiği duyurular.',
  },
  {
    code: 'SUPPORT',
    label: 'Destek talepleri',
    description: 'Destek ekibinin talebinize verdiği yanıtlar ve talebin durumu.',
    permission: 'SUPPORT_CREATE',
  },
  {
    code: 'RELEASE_NOTES',
    label: 'Yenilikler',
    description: 'Uygulamaya eklenen ve sizin işinizi ilgilendiren yenilikler.',
  },
  {
    code: 'WEEKLY_SUMMARY',
    label: 'Haftalık özet',
    description: 'Pazartesi sabahı geçen haftanızın özeti: çalışma saatiniz, geç girişleriniz ve tamamladığınız görevler.',
  },
  { code: 'ACCOUNT', label: 'Hesap', description: 'Davetler, abonelik ve hesapla ilgili önemli duyurular.', locked: true },
];

export const CATEGORY_CODES = CATEGORIES.map((c) => c.code);

export function categoryOf(kind: string): NotificationCategory {
  if (kind.startsWith('REMIND_')) return 'REMINDERS';
  if (kind.startsWith('ANNOUNCEMENT')) return 'ANNOUNCEMENTS';
  if (kind.startsWith('WEEKLY_SUMMARY')) return 'WEEKLY_SUMMARY';
  if (kind === 'POS_ORDER_NOTIFY' || kind === 'POS_PAYMENT_NOTIFY') return 'SALES';
  if (kind.startsWith('SALES_')) return 'SALES';
  if (kind.startsWith('REPORT_FILE_')) return 'REPORTS';
  if (kind.startsWith('CATALOG_')) return 'CATALOG';
  if (kind.startsWith('POS_COMPLAINT_')) return 'COMPLAINTS';
  if (kind.startsWith('RESERVATION_')) return 'RESERVATIONS';
  if (kind === 'POS_TILL_OPEN' || kind === 'POS_TILL_CASH' || kind === 'POS_OPEN_TICKETS') return 'FINANCE';
  if (kind.startsWith('SHIFT_')) return 'SHIFTS';
  if (kind.startsWith('TASK_')) return 'TASKS';
  if (kind.startsWith('LEAVE_')) return 'LEAVES';
  if (kind.startsWith('ATTENDANCE_') || kind.startsWith('OVERTIME_') || kind.startsWith('OPREQ_')) return 'ATTENDANCE';
  if (kind.startsWith('COUNT_')) return 'COUNTS';
  if (kind.startsWith('PERSONNEL_')) return 'PERSONNEL';
  if (kind.startsWith('DOCACK_')) return 'DOC_ACKS';
  if (kind.startsWith('FINANCE_')) return 'FINANCE';
  if (kind.startsWith('STOCK_')) return 'STOCK';
  if (kind === 'ASSISTANT_BRIEF') return 'ASSISTANT_BRIEF';
  if (kind.startsWith('AI_REPLY_')) return 'ASSISTANT_REPLIES';
  if (kind.startsWith('AI_')) return 'AI';
  if (kind.startsWith('INSPECTION_')) return 'INSPECTIONS';
  if (kind.startsWith('SUPPORT_')) return 'SUPPORT';
  if (kind.startsWith('RELEASE_')) return 'RELEASE_NOTES';
  return 'ACCOUNT';
}

export interface StoredPreference {
  mutedInApp: string[];
  mutedPush: string[];
  /** Eski kayıtlarda olmayabilir: yoksa e-posta kapalı sayılır. */
  emailOn?: string[] | null;
  /** Tür bazında sessize alınanlar (`{ kind: ISO | null }`); eski kayıtlarda olmayabilir. */
  mutedKinds?: unknown;
}

/** Bildirim türü adı: büyük harf, rakam ve alt çizgi. */
export const KIND_PATTERN = /^[A-Z][A-Z0-9_]{1,63}$/;

/** Sessize alma süreleri (gün). `null`: süresiz. */
export const MUTE_DAYS = [1, 7, 30] as const;

/** Kayıttaki tür sessizlerini okur; bozuk değerleri yok sayar. */
export function mutedKindMap(pref: StoredPreference | null | undefined): Record<string, string | null> {
  const raw = pref?.mutedKinds;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string | null> = {};
  for (const [kind, until] of Object.entries(raw as Record<string, unknown>)) {
    if (!KIND_PATTERN.test(kind)) continue;
    if (until === null) out[kind] = null;
    else if (typeof until === 'string' && !Number.isNaN(Date.parse(until))) out[kind] = until;
  }
  return out;
}

/**
 * Bu tür şu an sessiz mi? Hesap kategorisindeki türler (davet, abonelik,
 * erişim isteği) hiçbir zaman sessize alınamaz.
 */
export function kindMuted(pref: StoredPreference | null | undefined, kind: string, now: Date = new Date()): boolean {
  if (categoryOf(kind) === 'ACCOUNT') return false;
  const map = mutedKindMap(pref);
  if (!(kind in map)) return false;
  const until = map[kind];
  return until === null || Date.parse(until) > now.getTime();
}

/** Süresi geçmiş sessizleri ayıklar ve yeni seçimi uygular (`days` yok: süresiz; `unmute`: kaldır). */
export function withKindMute(
  pref: StoredPreference | null | undefined,
  kind: string,
  choice: { days: number | null } | 'unmute',
  now: Date = new Date(),
): Record<string, string | null> {
  const map = mutedKindMap(pref);
  for (const [k, until] of Object.entries(map)) {
    if (until !== null && Date.parse(until) <= now.getTime()) delete map[k];
  }
  if (choice === 'unmute') delete map[kind];
  else map[kind] = choice.days === null ? null : new Date(now.getTime() + choice.days * 86_400_000).toISOString();
  return map;
}

export function inAppOn(pref: StoredPreference | null | undefined, cat: NotificationCategory): boolean {
  if (cat === 'ACCOUNT' || !pref) return true;
  return !pref.mutedInApp.includes(cat);
}

export function pushOn(pref: StoredPreference | null | undefined, cat: NotificationCategory): boolean {
  if (cat === 'ACCOUNT' || !pref) return true;
  return inAppOn(pref, cat) && !pref.mutedPush.includes(cat);
}

/**
 * E-postası varsayılan açık kategoriler: tercih kaydı olmayan kişide açık sayılır,
 * yeni tercih kaydına da açık yazılır; var olan kayıtlara göçle eklendi
 * (`20270301143100_complaint_email_default`). Kişi kapatabilir.
 */
export const EMAIL_DEFAULT_ON: readonly NotificationCategory[] = ['COMPLAINTS'];

/** Tercih kaydı olmayan kişinin varsayılanı (ilk kayıt bunun üstüne yazılır). */
export const DEFAULT_PREFERENCE: StoredPreference = { mutedInApp: [], mutedPush: [], emailOn: [...EMAIL_DEFAULT_ON] };

export function emailOn(pref: StoredPreference | null | undefined, cat: NotificationCategory): boolean {
  if (cat === 'ACCOUNT') return true;
  if (!pref) return EMAIL_DEFAULT_ON.includes(cat);
  return inAppOn(pref, cat) && (pref.emailOn ?? []).includes(cat);
}

export const wantsInApp = (pref: StoredPreference | null | undefined, kind: string, now?: Date) =>
  inAppOn(pref, categoryOf(kind)) && !kindMuted(pref, kind, now);
export const wantsPush = (pref: StoredPreference | null | undefined, kind: string, now?: Date) =>
  pushOn(pref, categoryOf(kind)) && !kindMuted(pref, kind, now);
export const wantsEmail = (pref: StoredPreference | null | undefined, kind: string, now?: Date) =>
  emailOn(pref, categoryOf(kind)) && !kindMuted(pref, kind, now);

export interface CategoryChoice {
  code: string;
  inApp: boolean;
  push: boolean;
  /** Gönderilmezse önceki seçim korunur (eski uygulama sürümleri göndermez). */
  email?: boolean;
}

/** Kullanıcının gönderdiği seçimleri saklanacak listelere çevirir. Kilitli kategori her zaman açık. */
export function toStored(choices: CategoryChoice[], previous?: StoredPreference | null): { mutedInApp: string[]; mutedPush: string[]; emailOn: string[] } {
  const base = previous ?? DEFAULT_PREFERENCE;
  const mutedInApp = new Set(base.mutedInApp ?? []);
  const mutedPush = new Set(base.mutedPush ?? []);
  const email = new Set(base.emailOn ?? []);
  for (const c of choices) {
    const def = CATEGORIES.find((x) => x.code === c.code);
    if (!def || def.locked) continue;
    if (c.inApp) mutedInApp.delete(c.code);
    else mutedInApp.add(c.code);
    if (c.push) mutedPush.delete(c.code);
    else mutedPush.add(c.code);
    if (c.email === true) email.add(c.code);
    else if (c.email === false) email.delete(c.code);
  }
  return { mutedInApp: [...mutedInApp].sort(), mutedPush: [...mutedPush].sort(), emailOn: [...email].sort() };
}
