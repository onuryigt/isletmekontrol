// apps/web/src/lib/permissions.ts dosyasından alındı (homePath hariç).
import type { MyAccess, Scope } from '../api/types';

export type PermissionKey =
  | 'POS_REPORTS_VIEW'
  | 'ACCOUNT_MANAGE'
  | 'ROLE_VIEW'
  | 'ROLE_MANAGE'
  | 'BUSINESS_VIEW'
  | 'BUSINESS_CREATE'
  | 'BUSINESS_UPDATE'
  | 'BRANCH_VIEW'
  | 'BRANCH_CREATE'
  | 'BRANCH_UPDATE'
  | 'MEMBER_VIEW'
  | 'MEMBER_MANAGE'
  | 'SHIFT_VIEW'
  | 'SHIFT_MANAGE'
  | 'ATTENDANCE_SELF'
  | 'ATTENDANCE_VIEW'
  | 'ATTENDANCE_MANAGE'
  | 'LEAVE_REQUEST'
  | 'LEAVE_APPROVE'
  | 'TASK_VIEW'
  | 'TASK_MANAGE'
  | 'REPORT_VIEW'
  | 'SALES_VIEW'
  | 'SALES_MANAGE'
  | 'PAYROLL_VIEW'
  | 'COUNT_SUBMIT'
  | 'COUNT_MANAGE'
  | 'STOCK_COUNT'
  | 'STOCK_TRANSFER'
  | 'STOCK_ENTRY'
  | 'BONUS_SELF'
  | 'BONUS_MANAGE'
  | 'DOC_ACK_MANAGE'
  | 'DOC_ACK_VIEW'
  | 'POS_HUB_MANAGE';

export const SCOPE_LABEL: Record<Scope, string> = {
  ACCOUNT: 'Bütün hesap',
  BUSINESS: 'Bağlı işletmeleri',
  BRANCH: 'Bağlı şubeleri',
  OWN: 'Yalnız kendisi',
};

export const SCOPE_ORDER: Scope[] = ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'];

export function can(access: MyAccess | undefined | null, key: PermissionKey): boolean {
  return !!access?.permissions[key];
}

export function scopeOf(access: MyAccess | undefined | null, key: PermissionKey): Scope | undefined {
  return access?.permissions[key];
}

/**
 * Yönetim paneline (V2) girebilir mi? Bir şeyi yönetebilen herkes girer;
 * yalnızca kendi işini gören personel V1 mobil görünüme yönlendirilir.
 */
const MANAGEMENT: PermissionKey[] = [
  'ACCOUNT_MANAGE',
  'ROLE_MANAGE',
  'BUSINESS_CREATE',
  'BUSINESS_UPDATE',
  'BRANCH_CREATE',
  'BRANCH_UPDATE',
  'MEMBER_VIEW',
  'MEMBER_MANAGE',
  'SHIFT_MANAGE',
  'ATTENDANCE_MANAGE',
  'LEAVE_APPROVE',
  'TASK_MANAGE',
];

export function isManager(access: MyAccess | undefined | null): boolean {
  if (!access) return false;
  if (access.role.isOwner) return true;
  return MANAGEMENT.some((k) => can(access, k));
}


/**
 * İzin başkaları üzerinde geçerli mi? "Yalnız kendisi" kapsamı yönetim
 * sayılmaz (ör. personelin kendi görevlerini görmesi).
 */
export function canManage(access: MyAccess | undefined | null, key: PermissionKey): boolean {
  const scope = scopeOf(access, key);
  return !!scope && scope !== 'OWN';
}

export type ManagerRoute = '/izin-onay' | '/vardiya-plani' | '/acik-vardiya-onay' | '/ekip-gorevleri' | '/satis' | '/durum' | '/personel' | '/duzeltme';

export interface ManagerTool {
  key: 'leaves' | 'shifts' | 'openShifts' | 'tasks' | 'sales' | 'live' | 'staff' | 'corrections';
  title: string;
  text: string;
  permission: PermissionKey;
  to: ManagerRoute;
}

/** Telefondaki yönetici ekranları; her biri ilgili izin (kendisi dışında) varsa görünür. */
export const MANAGER_TOOLS: ManagerTool[] = [
  { key: 'leaves', title: 'İzin onayları', text: 'Bekleyen talepleri onaylayın ya da reddedin.', permission: 'LEAVE_APPROVE', to: '/izin-onay' },
  { key: 'shifts', title: 'Vardiya planı', text: 'Şubenin haftalık planı, takas ve değişiklik talepleri.', permission: 'SHIFT_MANAGE', to: '/vardiya-plani' },
  { key: 'openShifts', title: 'Açık vardiya başvuruları', text: 'Açık vardiyaya başvuranlardan birini seçin.', permission: 'SHIFT_MANAGE', to: '/acik-vardiya-onay' },
  { key: 'tasks', title: 'Ekip görevleri', text: 'Personele görev verin, durumunu izleyin.', permission: 'TASK_MANAGE', to: '/ekip-gorevleri' },
  { key: 'sales', title: 'Günlük satış', text: 'Şube cirosu, dünle ve hedefle karşılaştırma.', permission: 'SALES_VIEW', to: '/satis' },
  { key: 'live', title: 'Canlı durum', text: 'Kim içeride, kim molada, kim gelmedi.', permission: 'ATTENDANCE_VIEW', to: '/durum' },
  { key: 'corrections', title: 'Mesai düzeltme', text: 'Unutulan giriş-çıkışı gerekçesiyle düzeltin.', permission: 'ATTENDANCE_MANAGE', to: '/duzeltme' },
  { key: 'staff', title: 'Personel', text: 'Ekip listesi ve kişi kartı.', permission: 'MEMBER_VIEW', to: '/personel' },
];

/** Hangi izin hangi modüle bağlı; modül kapalıyken sunucu bu izinleri hiç göndermez. */
const PERMISSION_MODULE: Partial<Record<PermissionKey, { key: string; label: string }>> = {
  SALES_VIEW: { key: 'SALES', label: 'Satış ve kasa' },
  SALES_MANAGE: { key: 'SALES', label: 'Satış ve kasa' },
};

/** İzin, hesapta kapalı bir modüle bağlıysa o modül (adıyla); değilse null. */
export function moduleOffFor(access: MyAccess | undefined | null, permission: PermissionKey): { key: string; label: string } | null {
  const m = PERMISSION_MODULE[permission];
  if (!m || !access) return null;
  return access.modules?.[m.key] === false ? m : null;
}

export function managerTools(access: MyAccess | undefined | null): ManagerTool[] {
  return MANAGER_TOOLS.filter((t) => canManage(access, t.permission));
}

/** Hesap sahibi mi? Abonelik ekranı yalnızca sahibe açık. */
export function isOwner(access: MyAccess | undefined | null): boolean {
  return !!access?.role.isOwner;
}

/** Salt okunur hesabın nedenini anlatan uyarı metni. */
export function readOnlyText(reason: MyAccess['account']['statusReason'], owner: boolean): string {
  const fix = owner ? ' Abonelik sayfasından devam edebilirsiniz.' : ' Hesap sahibi aboneliği başlatınca devam edebilirsiniz.';
  if (reason === 'CLOSING') {
    return owner
      ? 'Hesap kapatılıyor; silinene kadar salt okunur. Kapatma talebini Gizlilik sayfasından geri alabilirsiniz.'
      : 'Hesap sahibi hesabı kapatma talebinde bulundu. Hesap silinene kadar yalnızca görüntüleyebilirsiniz.';
  }
  if (reason === 'TRIAL_NOT_AVAILABLE') {
    return `Bu telefon ya da vergi numarasıyla daha önce ücretsiz deneme kullanıldı, bu yüzden hesap denemesiz açıldı. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.${fix}`;
  }
  if (reason === 'TRIAL_ENDED') return `Deneme süresi bitti. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.${fix}`;
  if (reason === 'SUBSCRIPTION_ENDED') return `Abonelik sona erdi. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.${fix}`;
  return 'Hesap salt okunur durumda. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.';
}

/** Hesap durumu için kısa açıklama. */
export function accountStatusText(status: MyAccess['account']['status'], trialEndsAt: string | null, now = new Date()) {
  switch (status) {
    case 'TRIAL': {
      if (!trialEndsAt) return 'Deneme sürümü';
      const days = Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / 86_400_000);
      if (days <= 0) return 'Deneme süresi bitti';
      return `Denemenin bitmesine ${days} gün var`;
    }
    case 'ACTIVE':
      return 'Abonelik etkin';
    case 'READ_ONLY':
      return 'Salt okunur: değişiklik yapılamaz';
    case 'SUSPENDED':
      return 'Hesap askıda';
  }
}
