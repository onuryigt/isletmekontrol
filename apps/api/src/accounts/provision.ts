/**
 * Yeni bir hesabı kurar: hesap, ilk işletme, işletmenin adını taşıyan ilk
 * şube, hazır roller, satış modülleri ve hesap sahibinin üyeliği. Çağıran, `run({ userId, accountId })` ile
 * açılmış işlemin içinde olmalı (satır düzeyi güvenlik yeni hesabın
 * kimliğini bekler).
 */
import { audit } from '../audit/audit';
import type { Tx } from '../db/prisma.service';
import { ROLE_TEMPLATES } from '../access/role-templates';

import { DEFAULT_PRICING } from '../billing/pricing';
import type { ModuleKey } from '../modules/modules';
import type { BusinessModel } from './business-model';

export interface ProvisionInput {
  accountId: string;
  ownerUserId: string;
  accountName: string;
  businessName: string;
  sector?: string;
  city?: string;
  district?: string;
  /** Verilmezse şube işletmenin adını alır (tek şubeli işletme şube sormadan kurulur). */
  branchName?: string;
  /** İşletme türü; verilmezse tek işletme. */
  businessModel?: BusinessModel;
  /** Deneme süresi (gün); fiyat ayarından gelir. */
  trialDays?: number;
  /** Kaydın geldiği kampanya. */
  signupSource?: Record<string, string>;
  now?: Date;
}

/** Yeni hesapta açık gelen modüller. Yapay zekâ kendiliğinden açılmaz, kurulumda sorulur. */
const STARTING_MODULES: readonly ModuleKey[] = ['SALES', 'POS'];

export async function provisionAccount(tx: Tx, input: ProvisionInput) {
  const now = input.now ?? new Date();
  const account = await tx.account.create({
    data: {
      id: input.accountId,
      name: input.accountName,
      status: 'TRIAL',
      businessModel: input.businessModel ?? 'SINGLE',
      signupSource: input.signupSource,
      trialEndsAt: new Date(now.getTime() + (input.trialDays ?? DEFAULT_PRICING.trialDays) * 24 * 60 * 60 * 1000),
    },
  });
  const accountId = input.accountId;
  const business = await tx.business.create({
    data: { accountId, name: input.businessName, sector: input.sector, city: input.city, district: input.district },
  });
  const branch = await tx.branch.create({
    data: { accountId, businessId: business.id, name: input.branchName ?? input.businessName },
  });

  await tx.accountModule.createMany({ data: STARTING_MODULES.map((module) => ({ accountId, module, enabled: true })) });

  let ownerRoleId = '';
  for (const t of ROLE_TEMPLATES) {
    const role = await tx.role.create({
      data: { accountId, name: t.name, description: t.description, templateKey: t.key, isOwner: !!t.isOwner },
    });
    await tx.rolePermission.createMany({
      data: t.permissions.map(([permission, scope]) => ({ accountId, roleId: role.id, permission, scope })),
    });
    if (t.isOwner) ownerRoleId = role.id;
  }

  const membership = await tx.membership.create({
    data: { accountId, userId: input.ownerUserId, roleId: ownerRoleId },
  });
  await audit(tx, { accountId: input.accountId, userId: input.ownerUserId }, { action: 'account.created', entityType: 'Account', entityId: input.accountId, meta: { businessModel: input.businessModel ?? 'SINGLE' } });
  return { account, business, branch, membership };
}
