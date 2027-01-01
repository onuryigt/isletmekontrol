import { ForbiddenException } from '@nestjs/common';

import type { Access } from '../access/access';

/**
 * Kaydı okuyanın görebildiği şubeler. Yetkisi işletmede geçmeyen şube müdürü yalnız kendi şubelerini okur;
 * hiç şubesi yoksa ya da başka şubeyi isterse reddedilir. Kural ve ayar yazmak yine işletme yetkisi ister.
 */
export function readableBranches<T extends { id: string; businessId: string }>(access: Access, permission: string, businessId: string, branches: T[], branchId: string | undefined, denied: string): T[] {
  const own = branches.filter((b) => access.coversBranch(permission, b));
  if (!access.coversBusiness(permission, businessId) && !own.some((b) => !branchId || b.id === branchId)) throw new ForbiddenException(denied);
  return own;
}
