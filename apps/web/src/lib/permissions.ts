import type { MyAccess, Scope } from '../api/types';
import { t, tx } from '../i18n';

export type PermissionKey =
  | 'POS_ACCOUNT_MANAGE'
  | 'BOSS_VIEW'
  | 'PANO_VIEW'
  | 'POS_ORDER_NOTIFY'
  | 'POS_PAYMENT_NOTIFY'
  | 'STOCK_CRITICAL_NOTIFY'
  | 'STOCK_HANDOVER'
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
  | 'LEAVE_MANAGE'
  | 'TASK_VIEW'
  | 'TASK_MANAGE'
  | 'REPORT_VIEW'
  | 'SALES_VIEW'
  | 'SALES_MANAGE'
  | 'PAYROLL_VIEW'
  | 'PAYROLL_MANAGE'
  | 'COUNT_SUBMIT'
  | 'COUNT_MANAGE'
  | 'BONUS_SELF'
  | 'BONUS_MANAGE'
  | 'POS_HUB_MANAGE'
  | 'DOC_ACK_MANAGE'
  | 'DOC_ACK_VIEW'
  | 'ANNOUNCEMENT_MANAGE'
  | 'ANNOUNCEMENT_SEND'
  | 'ANNOUNCEMENT_EDIT'
  | 'ANNOUNCEMENT_DELETE'
  | 'HQ_MESSAGE_VIEW'
  | 'BRANCH_MESSAGE'
  | 'PERSONNEL_VIEW'
  | 'PERSONNEL_MANAGE'
  | 'PERSONNEL_SENSITIVE'
  | 'FINANCE_VIEW'
  | 'FINANCE_MANAGE'
  | 'FINANCE_APPROVE'
  | 'CASH_CLOSE_SUBMIT'
  | 'CASH_CLOSE_EDIT'
  | 'CASH_CLOSE_DELETE'
  | 'INVOICE_CREATE'
  | 'INVOICE_APPROVE'
  | 'INVOICE_DELETE'
  | 'STOCK_VIEW'
  | 'STOCK_MANAGE'
  | 'STOCK_ENTRY'
  | 'STOCK_WASTE'
  | 'STOCK_ADJUST'
  | 'INSPECTION_MANAGE'
  | 'INSPECTION_PERFORM'
  | 'INSPECTION_VIEW'
  | 'STOCK_COUNT'
  | 'STOCK_TRANSFER'
  | 'PRODUCTION_MANAGE'
  | 'PRODUCTION_APPROVE'
  | 'STOCK_REQUEST'
  | 'AUDIT_VIEW'
  | 'SUPPORT_CREATE'
  | 'LOYALTY_MANAGE'
  | 'LOYALTY_OPERATE'
  | 'MOBILE_CONTENT'
  | 'MOBILE_NOTIFY'
  | 'MOBILE_PAYMENT'
  | 'API_MANAGE'
  | 'AI_USE'
  | 'AI_MANAGE'
  | 'POS_SELL'
  | 'POS_MANAGE'
  | 'POS_WIFI'
  | 'POS_TABLE_TAKEOVER'
  | 'POS_STOCK_OUT'
  | 'POS_ASSIGN_WAITER'
  | 'POS_MOVE_TABLE'
  | 'POS_MERGE_TABLE'
  | 'POS_MOVE_LINES'
  | 'POS_TREAT'
  | 'POS_VOID'
  | 'POS_WASTE'
  | 'POS_DISCOUNT'
  | 'POS_PRICE_OVERRIDE'
  | 'POS_PRICE_INCREASE'
  | 'POS_APPROVE'
  | 'POS_REPORTS_VIEW'
  | 'POS_CASH_DRAWER'
  | 'POS_TICKET_CANCEL'
  | 'POS_REPRINT'
  | 'POS_RESERVATION'
  | 'POS_GUEST_HISTORY';

export const SCOPE_LABEL: Record<Scope, string> = {
  ACCOUNT: tx('Bütün hesap'),
  BUSINESS: tx('Bağlı işletmeleri'),
  BRANCH: tx('Bağlı şubeleri'),
  OWN: tx('Yalnız kendisi'),
};

export const SCOPE_ORDER: Scope[] = ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'];

export function can(access: MyAccess | undefined | null, key: PermissionKey): boolean {
  return !!access?.permissions[key];
}

/** Müşteri uygulaması sayfasını açan izinler. */
export const MOBILE_APP_PERMS: readonly PermissionKey[] = ['LOYALTY_MANAGE', 'MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT'];

/** İzinlerden en az biri var mı? (ör. kasa kapanışını giren ya da onaylayan) */
export function canAny(access: MyAccess | undefined | null, keys: readonly PermissionKey[]): boolean {
  return keys.some((k) => can(access, k));
}

export function scopeOf(access: MyAccess | undefined | null, key: PermissionKey): Scope | undefined {
  return access?.permissions[key];
}

/** İzin yalnız kişinin kendi kaydı için değil, ekip için de geçerli mi? */
export function canTeam(access: MyAccess | undefined | null, key: PermissionKey): boolean {
  const scope = scopeOf(access, key);
  return !!scope && scope !== 'OWN';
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
  'LEAVE_MANAGE',
  'TASK_MANAGE',
  'SALES_VIEW',
  'SALES_MANAGE',
  'PAYROLL_VIEW',
  'PAYROLL_MANAGE',
  'COUNT_MANAGE',
  'BONUS_MANAGE',
  'POS_HUB_MANAGE',
  'DOC_ACK_MANAGE',
  'DOC_ACK_VIEW',
  'ANNOUNCEMENT_MANAGE',
  'ANNOUNCEMENT_SEND',
  'ANNOUNCEMENT_EDIT',
  'ANNOUNCEMENT_DELETE',
  'HQ_MESSAGE_VIEW',
  'PERSONNEL_VIEW',
  'PERSONNEL_MANAGE',
  'FINANCE_VIEW',
  'FINANCE_MANAGE',
  'FINANCE_APPROVE',
  'CASH_CLOSE_SUBMIT',
  'CASH_CLOSE_EDIT',
  'CASH_CLOSE_DELETE',
  'INVOICE_CREATE',
  'INVOICE_APPROVE',
  'INVOICE_DELETE',
  'STOCK_VIEW',
  'STOCK_MANAGE',
  'STOCK_ENTRY',
  'STOCK_WASTE',
  'STOCK_ADJUST',
  'INSPECTION_MANAGE',
  'INSPECTION_VIEW',
  'STOCK_COUNT',
  'STOCK_TRANSFER',
  'PRODUCTION_MANAGE',
  'PRODUCTION_APPROVE',
  'LOYALTY_MANAGE',
  'MOBILE_CONTENT',
  'MOBILE_NOTIFY',
  'MOBILE_PAYMENT',
  'API_MANAGE',
  'AUDIT_VIEW',
  'POS_MANAGE',
  'POS_WIFI',
];

export function isManager(access: MyAccess | undefined | null): boolean {
  if (!access) return false;
  if (access.role.isOwner) return true;
  return MANAGEMENT.some((k) => can(access, k));
}

/** Kişinin hesaptaki ilk ekranı. */
export function homePath(access: MyAccess | undefined | null): string {
  return isManager(access) ? '/panel' : '/m';
}

/** Hesap sahibi mi? Abonelik ekranı yalnızca sahibe açık. */
export function isOwner(access: MyAccess | undefined | null): boolean {
  return !!access?.role.isOwner;
}

/** Salt okunur hesabın nedenini anlatan uyarı metni. */
export function readOnlyText(reason: MyAccess['account']['statusReason'], owner: boolean): string {
  const fix = owner ? t(' Abonelik sayfasından devam edebilirsiniz.') : t(' Hesap sahibi aboneliği başlatınca devam edebilirsiniz.');
  if (reason === 'CLOSING') {
    return owner
      ? t('Hesap kapatılıyor; silinene kadar salt okunur. Kapatma talebini Gizlilik sayfasından geri alabilirsiniz.')
      : t('Hesap sahibi hesabı kapatma talebinde bulundu. Hesap silinene kadar yalnızca görüntüleyebilirsiniz.');
  }
  if (reason === 'TRIAL_NOT_AVAILABLE') {
    return t('Bu telefon ya da vergi numarasıyla daha önce ücretsiz deneme kullanıldı, bu yüzden hesap denemesiz açıldı. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.{fix}', { fix });
  }
  if (reason === 'TRIAL_ENDED') return t('Deneme süresi bitti. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.{fix}', { fix });
  if (reason === 'SUBSCRIPTION_ENDED') return t('Abonelik sona erdi. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.{fix}', { fix });
  return t('Hesap salt okunur durumda. Bilgileri görebilirsiniz ama değişiklik yapamazsınız.');
}

/** Deneme ve abonelik bilgisi hesabı yönetene söylenir; işi durduran durum herkese. */
export function statusTextFor(access: MyAccess): string {
  const { status, trialEndsAt } = access.account;
  return can(access, 'ACCOUNT_MANAGE') || (status !== 'TRIAL' && status !== 'ACTIVE') ? accountStatusText(status, trialEndsAt) : '';
}

/** Hesap durumu için kısa açıklama. */
export function accountStatusText(status: MyAccess['account']['status'], trialEndsAt: string | null, now = new Date()) {
  switch (status) {
    case 'TRIAL': {
      if (!trialEndsAt) return t('Deneme sürümü');
      const days = Math.ceil((new Date(trialEndsAt).getTime() - now.getTime()) / 86_400_000);
      if (days <= 0) return t('Deneme süresi bitti');
      return t('Denemenin bitmesine {days} gün var', { days });
    }
    case 'ACTIVE':
      return t('Abonelik etkin');
    case 'READ_ONLY':
      return t('Salt okunur: değişiklik yapılamaz');
    case 'SUSPENDED':
      return t('Hesap askıda');
  }
}
