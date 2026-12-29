import { ForbiddenException } from '@nestjs/common';
import { effectiveAccountState } from '../billing/account-state';
import type { Tx } from '../db/prisma.service';
import { branchModuleEnabled } from '../modules/branch-policy';
import { moduleDisabled } from '../modules/errors';
import { loadModuleState } from '../modules/module-state';

// MODULE_DISABLED leaves unsynced operations retriable without erasing the device
// identity. No queued writes are accepted until the branch is enabled again.
export async function requirePosBranch(tx: Tx, accountId: string, branchId: string) {
  if (!await branchModuleEnabled(tx, accountId, branchId, 'POS')) {
    throw new ForbiddenException({ statusCode: 403, code: 'MODULE_DISABLED', module: 'POS',
      message: 'Bu şubede satış ekranı kapalı. Hesap sahibi şube modüllerini kontrol edebilir.' });
  }
}

/** Satış ekranının ek modülü (QR, yemek platformları, rezervasyon) hesapta ve bu şubede açık mı? */
export async function posAddonEnabled(tx: Tx, accountId: string, branchId: string, key: 'QR' | 'CHANNELS' | 'RESERVATION') {
  return (await loadModuleState(tx, accountId)).active.includes(key) && await branchModuleEnabled(tx, accountId, branchId, key);
}

export async function requirePosAddon(tx: Tx, accountId: string, branchId: string, key: 'QR' | 'CHANNELS' | 'RESERVATION') {
  if (!await posAddonEnabled(tx, accountId, branchId, key)) throw moduleDisabled(key);
}

// Pairing codes can outlive a subscription or branch setting. Verify the actual
// target again in the transaction that claims the code, including device pairing.
export async function requirePairingBranch(tx: Tx, accountId: string, branchId: string) {
  await requirePosBranch(tx, accountId, branchId);
  const account = await tx.account.findUnique({ where: { id: accountId } });
  if (!account || !['TRIAL', 'ACTIVE'].includes(effectiveAccountState(account).status)) {
    throw new ForbiddenException('Hesap terminal eşlemesine kapalı.');
  }
  const { active } = await loadModuleState(tx, accountId);
  if (!active.includes('POS')) throw moduleDisabled('POS');
  if (!active.includes('SALES')) throw moduleDisabled('SALES');
}
