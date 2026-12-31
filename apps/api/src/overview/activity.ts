/**
 * Durum akışı (51. aşama, saf mantık): işlem kaydındaki (AuditLog) satırların
 * kime görüneceği.
 *
 * Her işlem türü önekinden bir kategoriye ve o kategoriyi görmeyi sağlayan
 * izne bağlanır. Satırın şube bilgisi varsa (meta.branchId) kişinin o izni o
 * şubeyi kapsamalıdır; yalnızca işletme bilgisi varsa (meta.businessId)
 * işletmeyi. İkisi de yoksa izin hesap kapsamında olmalıdır: şube
 * yöneticisi başka şubenin işini, kaydında şube yazmıyor diye görmesin.
 * Kişi kendi yaptığı işlemi her zaman görür; hesap sahibi her şeyi görür.
 * Bilinmeyen önekler (ileride eklenen işlemler) yalnızca sahibe görünür.
 */
export interface ActivityCategory {
  key: string;
  label: string;
  /** Bu izinlerden biri yeter. Boşsa yalnızca hesap sahibi. */
  permissions: string[];
  prefixes: string[];
}

export const ACTIVITY_CATEGORIES: ActivityCategory[] = [
  { key: 'people', label: 'Kişiler ve roller', permissions: ['MEMBER_VIEW', 'ROLE_VIEW'], prefixes: ['member', 'invitation', 'role'] },
  { key: 'personnel', label: 'Personel dosyası', permissions: ['PERSONNEL_VIEW'], prefixes: ['personnel', 'ack_document', 'ack_document_type'] },
  { key: 'organization', label: 'İşletme ve şubeler', permissions: ['BUSINESS_VIEW', 'BRANCH_VIEW'], prefixes: ['business', 'branch'] },
  {
    key: 'shifts',
    label: 'Vardiya',
    permissions: ['SHIFT_VIEW', 'SHIFT_MANAGE'],
    prefixes: ['shift', 'shift_week', 'shift_template', 'shift_request', 'open_shift', 'quick_shift', 'station', 'staffing_rule', 'planning_rule'],
  },
  {
    key: 'attendance',
    label: 'Giriş-çıkış ve mesai',
    permissions: ['ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE'],
    prefixes: ['attendance', 'attendance_break', 'attendance_policy', 'break_rule', 'break_type', 'break_allowance', 'overtime', 'kiosk', 'operational_request', 'department'],
  },
  { key: 'leaves', label: 'İzin', permissions: ['LEAVE_APPROVE', 'LEAVE_MANAGE'], prefixes: ['leave', 'weekly_off', 'work_condition'] },
  { key: 'tasks', label: 'Görevler', permissions: ['TASK_VIEW', 'TASK_MANAGE'], prefixes: ['task', 'shift_handover'] },
  { key: 'counts', label: 'Sayım', permissions: ['COUNT_MANAGE'], prefixes: ['count', 'count_template'] },
  { key: 'sales', label: 'Satış ve kasa bağlantısı', permissions: ['SALES_VIEW', 'SALES_MANAGE', 'POS_HUB_MANAGE'], prefixes: ['sales', 'pos'] },
  { key: 'finance', label: 'Gider, kasa ve cari', permissions: ['FINANCE_VIEW', 'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE'], prefixes: ['finance', 'ledger'] },
  { key: 'stock', label: 'Stok', permissions: ['STOCK_VIEW'], prefixes: ['stock'] },
  { key: 'inspections', label: 'Operasyon denetimi', permissions: ['INSPECTION_VIEW', 'INSPECTION_MANAGE'], prefixes: ['inspection'] },
  { key: 'announcements', label: 'Duyurular', permissions: ['ANNOUNCEMENT_MANAGE'], prefixes: ['announcement', 'announcement_template', 'reminder_policy'] },
  { key: 'payroll', label: 'Bordro ve prim', permissions: ['PAYROLL_VIEW', 'PAYROLL_MANAGE', 'BONUS_MANAGE'], prefixes: ['payroll', 'staff_payment', 'pay_estimate', 'bonus', 'bonus_plan'] },
  { key: 'reports', label: 'Raporlar', permissions: ['REPORT_VIEW'], prefixes: ['report', 'timesheet'] },
  { key: 'account', label: 'Hesap ve ayarlar', permissions: ['ACCOUNT_MANAGE'], prefixes: ['account', 'module', 'onboarding', 'demo'] },
  { key: 'billing', label: 'Abonelik', permissions: [], prefixes: ['billing', 'platform'] },
];

export const OTHER_CATEGORY: ActivityCategory = { key: 'other', label: 'Diğer', permissions: [], prefixes: [] };

const BY_PREFIX = new Map<string, ActivityCategory>();
for (const c of ACTIVITY_CATEGORIES) for (const p of c.prefixes) BY_PREFIX.set(p, c);

export function categoryOfAction(action: string): ActivityCategory {
  const prefix = action.split('.')[0] ?? '';
  return BY_PREFIX.get(prefix) ?? OTHER_CATEGORY;
}

/** Kategoriye ait işlem önekleri (veritabanı süzgeci için). */
export function prefixesOf(key: string): string[] {
  return ACTIVITY_CATEGORIES.find((c) => c.key === key)?.prefixes ?? [];
}

export interface ActivityViewer {
  isOwner: boolean;
  userId: string;
  scopeOf(permission: string): string | null | undefined;
  coversBranch(permission: string, b: { id: string; businessId: string }): boolean;
  coversBusiness(permission: string, businessId: string): boolean;
}

export interface ActivityRowIn {
  action: string;
  actorUserId: string | null;
  branch: { id: string; businessId: string } | null;
  businessId: string | null;
}

/** Satır bu kişiye görünür mü. */
export function canSeeActivity(viewer: ActivityViewer, row: ActivityRowIn): boolean {
  if (viewer.isOwner) return true;
  if (row.actorUserId && row.actorUserId === viewer.userId) return true;
  const cat = categoryOfAction(row.action);
  return cat.permissions.some((p) => {
    const scope = viewer.scopeOf(p);
    if (!scope || scope === 'OWN') return false;
    if (row.branch) return viewer.coversBranch(p, row.branch);
    if (row.businessId) return viewer.coversBusiness(p, row.businessId);
    return scope === 'ACCOUNT';
  });
}

/** Kişinin görebileceği kategoriler (süzgeç listesi için). */
export function visibleCategories(viewer: Pick<ActivityViewer, 'isOwner' | 'scopeOf'>): ActivityCategory[] {
  if (viewer.isOwner) return [...ACTIVITY_CATEGORIES, OTHER_CATEGORY];
  return ACTIVITY_CATEGORIES.filter((c) => c.permissions.some((p) => {
    const s = viewer.scopeOf(p);
    return !!s && s !== 'OWN';
  }));
}

/** Satırın kısa konusu: meta'daki ad, başlık ya da belge numarası (gizli alan okunmaz). */
const SUBJECT_KEYS = ['name', 'title', 'fullName', 'personName', 'productName', 'partyName', 'documentNo', 'code', 'templateName', 'branchName'];

export function subjectOf(meta: unknown): string | null {
  if (!meta || typeof meta !== 'object') return null;
  const m = meta as Record<string, unknown>;
  for (const k of SUBJECT_KEYS) {
    const v = m[k];
    if (typeof v === 'string' && v.trim()) return v.trim().slice(0, 120);
  }
  return null;
}

/** meta'dan şube ve işletme kimliği (uuid değilse yok sayılır). */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function scopeIdsOf(meta: unknown): { branchId: string | null; businessId: string | null } {
  const m = meta && typeof meta === 'object' ? (meta as Record<string, unknown>) : {};
  const pick = (v: unknown) => (typeof v === 'string' && UUID.test(v) ? v : null);
  return { branchId: pick(m.branchId), businessId: pick(m.businessId) };
}
