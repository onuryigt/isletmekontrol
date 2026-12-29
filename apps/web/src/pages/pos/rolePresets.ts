import type { Role } from '../../api/types';
import { tx } from '../../i18n';

// Hazır başlangıçlar. Rolü kaydeden kişi kapsamı gözden geçirir.
// Adlar çizilirken ve role yazılırken çevrilir.
// Hiçbir şablon yönetici onayı ya da hesap genelinde izin vermez.
const presets: [string, string[]][] = [
  [tx('Barista'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_STOCK_OUT']],
  [tx('Şef'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_STOCK_OUT', 'STOCK_VIEW', 'STOCK_WASTE']],
  [tx('Garson'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_MOVE_TABLE', 'POS_MOVE_LINES']],
  [tx('Muhasebe Denetçisi'), ['FINANCE_VIEW', 'SALES_VIEW', 'POS_REPORTS_VIEW']],
  [tx('Stok Denetçisi'), ['STOCK_VIEW']],
  [tx('Kasiyer'), ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_TAKE_PAYMENT', 'POS_REPRINT']],
  [tx('Mesai'), ['ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'SHIFT_VIEW']],
];

export const posRolePresets: Role[] = presets.map(([name, keys]) => ({
  id: 'pos-' + name, name, description: null, isOwner: false, templateKey: null,
  permissions: keys.map(permission => ({ permission, scope: name === 'Mesai' ? 'OWN' : 'BRANCH' })),
}));
