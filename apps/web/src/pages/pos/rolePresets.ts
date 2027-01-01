import type { Role, Scope } from '../../api/types';
import { tx } from '../../i18n';

// Hazır başlangıçlar. Rolü kaydeden kişi kapsamı gözden geçirir.
// Adlar çizilirken ve role yazılırken çevrilir.
// Yazılmayan kapsam şubedir; `:OWN` yalnız kişinin kendisi içindir.
// Hiçbir şablon yönetici onayı ya da hesap genelinde izin vermez.
/** Kendi mesaisi, vardiyası ve izni: ofis ve depo çalışanı da ekipten biridir. */
const SELF = ['ATTENDANCE_SELF:OWN', 'SHIFT_VIEW:OWN', 'LEAVE_REQUEST:OWN'];
const presets: [string, string[]][] = [
  [tx('Barista'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_STOCK_OUT']],
  [tx('Şef'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_STOCK_OUT', 'STOCK_VIEW', 'STOCK_WASTE']],
  [tx('Garson'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_MOVE_TABLE', 'POS_MOVE_LINES']],
  [tx('Muhasebe Denetçisi'), ['FINANCE_VIEW', 'SALES_VIEW', 'POS_REPORTS_VIEW']],
  [tx('Stok Denetçisi'), ['STOCK_VIEW']],
  [tx('Kasiyer'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_TAKE_PAYMENT', 'POS_REPRINT']],
  [tx('Depo Sorumlusu'), ['BUSINESS_VIEW', 'BRANCH_VIEW', 'STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST', 'STOCK_HANDOVER', 'STOCK_CRITICAL_NOTIFY', ...SELF]],
  [tx('Muhasebe Görevlisi'), ['BUSINESS_VIEW', 'BRANCH_VIEW', 'FINANCE_VIEW', 'FINANCE_MANAGE', 'INVOICE_CREATE', 'SALES_VIEW', 'POS_REPORTS_VIEW', ...SELF]],
  [tx('İnsan Kaynakları'), ['BUSINESS_VIEW', 'BRANCH_VIEW', 'MEMBER_VIEW', 'PERSONNEL_VIEW', 'PERSONNEL_MANAGE', 'ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE', 'SHIFT_VIEW', 'LEAVE_MANAGE', 'REPORT_VIEW', 'ATTENDANCE_SELF:OWN', 'LEAVE_REQUEST:OWN']],
  [tx('Mesai'), ['ATTENDANCE_SELF:OWN', 'ATTENDANCE_VIEW:OWN', 'SHIFT_VIEW:OWN']],
];

export const posRolePresets: Role[] = presets.map(([name, keys]) => ({
  id: 'pos-' + name, name, description: null, isOwner: false, templateKey: null,
  permissions: keys.map((key) => {
    const [permission, scope] = key.split(':') as [string, Scope?];
    return { permission, scope: scope ?? 'BRANCH' };
  }),
}));
