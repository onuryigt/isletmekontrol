import type { Role } from '../../api/types';

// Hazır başlangıçlar. Rolü kaydeden kişi kapsamı gözden geçirir.
// Hiçbir şablon yönetici onayı ya da hesap genelinde izin vermez.
const presets: [string, string[]][] = [
  ['Barista', ['POS_SELL', 'POS_STOCK_OUT']],
  ['Şef', ['POS_SELL', 'POS_STOCK_OUT', 'STOCK_VIEW', 'STOCK_WASTE']],
  ['Garson', ['POS_SELL', 'POS_MOVE_TABLE', 'POS_MOVE_LINES']],
  ['Muhasebe Denetçisi', ['FINANCE_VIEW', 'SALES_VIEW', 'POS_REPORTS_VIEW']],
  ['Stok Denetçisi', ['STOCK_VIEW']],
  ['Kasiyer', ['POS_SELL', 'POS_TAKE_PAYMENT', 'POS_REPRINT']],
  ['Mesai', ['ATTENDANCE_SELF', 'ATTENDANCE_VIEW', 'SHIFT_VIEW']],
];

export const posRolePresets: Role[] = presets.map(([name, keys]) => ({
  id: 'pos-' + name, name, description: null, isOwner: false, templateKey: null,
  permissions: keys.map(permission => ({ permission, scope: name === 'Mesai' ? 'OWN' : 'BRANCH' })),
}));
