import type { Access, BranchRef } from './access';
import type { Tx } from '../db/prisma.service';
import { loadModuleState } from '../modules/module-state';
import { memberAccesses } from '../notifications/recipients';

type Notice = 'POS_ORDER_NOTIFY' | 'POS_PAYMENT_NOTIFY' | 'STOCK_CRITICAL_NOTIFY';

export function acceptsNotice(access: Access, accountId: string, branch: BranchRef, permission: Notice) {
  return access.accountId === accountId && access.coversBranch(permission, branch)
    && (permission !== 'STOCK_CRITICAL_NOTIFY' || access.coversBranch('STOCK_VIEW', branch));
}

export async function noticeRecipients(tx: Tx, accountId: string, branch: BranchRef, permission: Notice) {
  const { active } = await loadModuleState(tx, accountId);
  if (!active.includes(permission === 'STOCK_CRITICAL_NOTIFY' ? 'STOCK' : 'POS')) return [];
  const members = await memberAccesses(tx, accountId, true);
  return members.filter((a) => acceptsNotice(a, accountId, branch, permission)).map((a) => a.membershipId);
}
