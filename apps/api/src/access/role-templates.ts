/**
 * Yeni hesaba kayıtta gelen hazır roller. Müşteri bunları düzenleyebilir
 * (Hesap Sahibi hariç) ve kendi rollerini ekleyebilir.
 */
import { PermissionScope } from '@prisma/client';

import { PERMISSIONS, PermissionKey } from './permissions';

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  isOwner?: boolean;
  permissions: [PermissionKey, PermissionScope][];
}

/** İzni, izin verilen en geniş kapsamla verir (en fazla `max`). */
function widest(max: PermissionScope, keys: PermissionKey[]): [PermissionKey, PermissionScope][] {
  const order: PermissionScope[] = ['ACCOUNT', 'BUSINESS', 'BRANCH', 'OWN'];
  const start = order.indexOf(max);
  return keys.map((key) => {
    const def = PERMISSIONS.find((p) => p.key === key)!;
    const scopes = def.scopes as readonly PermissionScope[];
    const scope = order.slice(start).find((s) => scopes.includes(s));
    if (!scope) throw new Error(`${key} için ${max} veya daha dar kapsam yok`);
    return [key, scope];
  });
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'OWNER',
    name: 'Hesap Sahibi',
    description: 'Hesaptaki her şeye erişir. Düzenlenemez.',
    isOwner: true,
    permissions: PERMISSIONS.map((p) => [p.key, p.scopes[0]] as [PermissionKey, PermissionScope]),
  },
  {
    key: 'BUSINESS_MANAGER',
    name: 'İşletme Yöneticisi',
    description: 'Bağlı olduğu işletmeleri ve şubelerini yönetir.',
    permissions: [
      ['ROLE_VIEW', 'ACCOUNT'],
      ...widest('BUSINESS', [
        'BUSINESS_VIEW', 'BUSINESS_UPDATE', 'BRANCH_VIEW', 'BRANCH_CREATE', 'BRANCH_UPDATE',
        'MEMBER_VIEW', 'MEMBER_MANAGE', 'SHIFT_VIEW', 'SHIFT_MANAGE', 'ATTENDANCE_VIEW',
        'ATTENDANCE_MANAGE', 'LEAVE_APPROVE', 'LEAVE_MANAGE', 'TASK_VIEW', 'TASK_MANAGE', 'REPORT_VIEW',
        'SALES_VIEW', 'SALES_MANAGE', 'COUNT_MANAGE', 'BONUS_MANAGE', 'POS_HUB_MANAGE',
        'DOC_ACK_MANAGE',         'PERSONNEL_VIEW', 'PERSONNEL_MANAGE', 'DOC_ACK_VIEW', 'ANNOUNCEMENT_MANAGE', 'ANNOUNCEMENT_SEND', 'ANNOUNCEMENT_EDIT', 'ANNOUNCEMENT_DELETE',
        'FINANCE_VIEW', 'FINANCE_MANAGE', 'FINANCE_APPROVE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE',
        'INVOICE_CREATE', 'INVOICE_APPROVE', 'INVOICE_DELETE',
        'PRODUCTION_MANAGE', 'PRODUCTION_APPROVE',
        'STOCK_VIEW', 'STOCK_MANAGE', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_ADJUST', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST',
        'INSPECTION_MANAGE', 'INSPECTION_PERFORM', 'INSPECTION_VIEW',
        'AI_USE', 'AI_CONNECT',
        'SUPPORT_CREATE',
        'LOYALTY_MANAGE', 'LOYALTY_OPERATE', 'MOBILE_CONTENT', 'MOBILE_NOTIFY', 'MOBILE_PAYMENT',
      ]),
      ['PANO_VIEW', 'ACCOUNT'], ['BOSS_VIEW', 'ACCOUNT'],
      ...widest('BUSINESS', ['POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'STOCK_CRITICAL_NOTIFY', 'STOCK_HANDOVER']),
      ...widest('BUSINESS', ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_MANAGE', 'POS_WIFI']),
      ...widest('BUSINESS', ['POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER']),
      ...widest('BUSINESS', ['POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MERGE_AREAS', 'POS_MOVE_LINES', 'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE', 'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_APPROVE']),
      ...widest('BUSINESS', ['POS_REPORTS_VIEW']),
      ...widest('BUSINESS', ['POS_CASH_DRAWER', 'POS_REPRINT']),
      ...widest('BUSINESS', ['POS_RESERVATION', 'POS_GUEST_HISTORY']),
      ...widest('BUSINESS', ['POS_TAKE_PAYMENT', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND', 'POS_UNPAID', 'POS_LOYALTY', 'POS_ACCOUNT_MANAGE', 'POS_REOPEN']),
      ['AUDIT_VIEW', 'ACCOUNT'],
      ['ATTENDANCE_SELF', 'OWN'],
      ['COUNT_SUBMIT', 'OWN'],
      ['BONUS_SELF', 'OWN'],
      ['LEAVE_REQUEST', 'OWN'],
    ],
  },
  {
    key: 'BRANCH_MANAGER',
    name: 'Şube Müdürü',
    description: 'Bağlı olduğu şubeleri yönetir.',
    permissions: [
      ...widest('BRANCH', [
        'BUSINESS_VIEW', 'BRANCH_VIEW', 'BRANCH_UPDATE', 'MEMBER_VIEW', 'MEMBER_MANAGE',
        'SHIFT_VIEW', 'SHIFT_MANAGE', 'ATTENDANCE_VIEW', 'ATTENDANCE_MANAGE', 'LEAVE_APPROVE', 'LEAVE_MANAGE',
        'TASK_VIEW', 'TASK_MANAGE', 'REPORT_VIEW', 'SALES_VIEW', 'COUNT_MANAGE', 'POS_HUB_MANAGE',
        'DOC_ACK_MANAGE',         'PERSONNEL_VIEW', 'PERSONNEL_MANAGE', 'DOC_ACK_VIEW', 'ANNOUNCEMENT_MANAGE', 'ANNOUNCEMENT_SEND', 'ANNOUNCEMENT_EDIT', 'ANNOUNCEMENT_DELETE',
        'FINANCE_VIEW', 'FINANCE_MANAGE', 'CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'INVOICE_CREATE',
        'PRODUCTION_MANAGE',
        'STOCK_VIEW', 'STOCK_ENTRY', 'STOCK_WASTE', 'STOCK_COUNT', 'STOCK_TRANSFER', 'STOCK_REQUEST',
        'INSPECTION_MANAGE', 'INSPECTION_PERFORM', 'INSPECTION_VIEW',
        'AI_USE', 'AI_CONNECT',
        'SUPPORT_CREATE',
        'LOYALTY_MANAGE', 'LOYALTY_OPERATE',
      ]),
      ['PANO_VIEW', 'ACCOUNT'], ['BOSS_VIEW', 'ACCOUNT'],
      ...widest('BRANCH', ['POS_ORDER_NOTIFY', 'POS_PAYMENT_NOTIFY', 'STOCK_CRITICAL_NOTIFY', 'STOCK_HANDOVER']),
      ...widest('BRANCH', ['POS_SELL', 'POS_VIEW_ALL_TICKETS', 'POS_VIEW_CLOSED_TICKETS', 'POS_VIEW_PAST_TICKETS', 'POS_MANAGE', 'POS_WIFI']),
      ...widest('BRANCH', ['POS_TABLE_TAKEOVER', 'POS_STOCK_OUT', 'POS_ASSIGN_WAITER']),
      ...widest('BRANCH', ['POS_MOVE_TABLE', 'POS_MERGE_TABLE', 'POS_MERGE_AREAS', 'POS_MOVE_LINES', 'POS_TREAT', 'POS_VOID', 'POS_TICKET_CANCEL', 'POS_WASTE', 'POS_DISCOUNT', 'POS_PRICE_OVERRIDE', 'POS_PRICE_INCREASE', 'POS_APPROVE']),
      ...widest('BRANCH', ['POS_REPORTS_VIEW']),
      ...widest('BRANCH', ['POS_CASH_DRAWER', 'POS_REPRINT']),
      ...widest('BRANCH', ['POS_RESERVATION', 'POS_GUEST_HISTORY']),
      ...widest('BRANCH', ['POS_TAKE_PAYMENT', 'POS_PAYMENT_VOID', 'POS_PAYMENT_EDIT', 'POS_REFUND', 'POS_UNPAID', 'POS_LOYALTY', 'POS_ACCOUNT_MANAGE', 'POS_REOPEN']),
      ['ATTENDANCE_SELF', 'OWN'],
      ['COUNT_SUBMIT', 'OWN'],
      ['BONUS_SELF', 'OWN'],
      ['LEAVE_REQUEST', 'OWN'],
    ],
  },
  {
    key: 'SHIFT_LEAD',
    name: 'Vardiya Sorumlusu',
    description: 'Şubedeki vardiyayı ve görevleri takip eder.',
    permissions: [
      ...widest('BRANCH', [
        'BUSINESS_VIEW', 'BRANCH_VIEW', 'MEMBER_VIEW', 'SHIFT_VIEW', 'ATTENDANCE_VIEW',
        'TASK_VIEW', 'TASK_MANAGE', 'CASH_CLOSE_SUBMIT',
        'STOCK_WASTE', 'STOCK_COUNT', 'STOCK_REQUEST', 'LOYALTY_OPERATE', 'AI_USE', 'AI_CONNECT',
      ]),
      ['POS_SELL', 'BRANCH'],
      ['POS_VIEW_ALL_TICKETS', 'BRANCH'],
      ['POS_VIEW_CLOSED_TICKETS', 'BRANCH'],
      ['POS_VIEW_PAST_TICKETS', 'BRANCH'],
      ['POS_TABLE_TAKEOVER', 'BRANCH'],
      ['POS_STOCK_OUT', 'BRANCH'],
      ['POS_ASSIGN_WAITER', 'BRANCH'],
      ['POS_RESERVATION', 'BRANCH'],
      // POS-4: taşıma, birleştirme, ürün taşıma varsayılan açık (Kardo'daki gibi); ikram/iptal/indirim yöneticinin onayıyla.
      ['POS_MOVE_TABLE', 'BRANCH'],
      ['POS_MERGE_TABLE', 'BRANCH'],
      ['POS_MERGE_AREAS', 'BRANCH'],
      ['POS_MOVE_LINES', 'BRANCH'],
      // POS-5: ödeme alma ve sadakat; ödeme silme, iade, ödenmez ve cari yöneticinin onayıyla.
      ['POS_TAKE_PAYMENT', 'BRANCH'],
      ['POS_LOYALTY', 'BRANCH'],
      // POS-6: vardiya sorumlusu çekmeceyi elle açabilir (her açılış kayıtlı).
      ['POS_REPORTS_VIEW', 'BRANCH'],
      ['POS_CASH_DRAWER', 'BRANCH'],
      ['POS_REPRINT', 'BRANCH'],
      ['ATTENDANCE_SELF', 'OWN'],
      ['COUNT_SUBMIT', 'OWN'],
      ['BONUS_SELF', 'OWN'],
      ['LEAVE_REQUEST', 'OWN'],
      ['INSPECTION_PERFORM', 'OWN'],
    ],
  },
  {
    key: 'AUDITOR',
    name: 'Denetçi',
    description: 'Bağlı olduğu işletmelerin şubelerinde operasyon denetimi yapar ve sonuçları görür.',
    permissions: [
      ...widest('BUSINESS', ['BUSINESS_VIEW', 'BRANCH_VIEW', 'INSPECTION_PERFORM', 'INSPECTION_VIEW']),
      ['ATTENDANCE_SELF', 'OWN'],
      ['LEAVE_REQUEST', 'OWN'],
    ],
  },
  {
    key: 'STAFF',
    name: 'Personel',
    description: 'Kendi vardiyasını, görevlerini ve mesaisini görür.',
    permissions: [
      ['BUSINESS_VIEW', 'BRANCH'],
      ['BRANCH_VIEW', 'BRANCH'],
      ['SHIFT_VIEW', 'OWN'],
      ['ATTENDANCE_SELF', 'OWN'],
      ['ATTENDANCE_VIEW', 'OWN'],
      ['LEAVE_REQUEST', 'OWN'],
      ['TASK_VIEW', 'OWN'],
      ['COUNT_SUBMIT', 'OWN'],
      ['BONUS_SELF', 'OWN'],
      ['LOYALTY_OPERATE', 'BRANCH'],
      ['POS_SELL', 'BRANCH'],
      ['POS_VIEW_ALL_TICKETS', 'BRANCH'],
      ['POS_VIEW_CLOSED_TICKETS', 'BRANCH'],
      ['POS_VIEW_PAST_TICKETS', 'BRANCH'],
      ['POS_TAKE_PAYMENT', 'BRANCH'],
      ['POS_REPRINT', 'BRANCH'],
    ],
  },
];
