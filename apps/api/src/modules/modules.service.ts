import { marketTariff } from '../billing/market-tariff';
import { Inject, Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { BILLING_PRICING } from '../billing/branch-limit';
import type { PricingConfig } from '../billing/pricing';
import { PrismaService } from '../db/prisma.service';
import type { Tx } from '../db/prisma.service';
import { moduleNotPurchased } from './errors';
import { loadModuleState } from './module-state';
import { ModuleKey, moduleCategoryLabel, MODULES } from './modules';

@Injectable()
export class ModulesService {
  constructor(
    private readonly db: PrismaService,
    @Inject(BILLING_PRICING) private readonly pricing: PricingConfig,
  ) {}

  async list(access: Access) {
    return this.db.run(access, (tx) => this.read(tx, access.accountId));
  }

  /**
   * Modülü açar ya da kapatır. Değişmediyse kayıt yazılmaz. Satın alınmamış
   * modül açılamaz (aboneliği olmayan hesapta, denemede, hepsi açılabilir).
   */
  async set(access: Access, key: ModuleKey, enabled: boolean) {
    return this.db.run(access, async (tx) => {
      const state = await loadModuleState(tx, access.accountId);
      if (enabled && !state.entitlement.keys.includes(key)) throw moduleNotPurchased(key);
      if (state.switchedOn.includes(key) !== enabled) {
        await tx.accountModule.upsert({
          where: { accountId_module: { accountId: access.accountId, module: key } },
          create: { accountId: access.accountId, module: key, enabled, updatedById: access.userId },
          update: { enabled, updatedById: access.userId },
        });
        await audit(tx, access, {
          action: enabled ? 'module.enabled' : 'module.disabled',
          entityType: 'MODULE',
          entityId: key,
        });
      }
      return this.read(tx, access.accountId);
    });
  }

  private async read(tx: Tx, accountId: string) {
    const state = await loadModuleState(tx, accountId);
    const { pricing, closed } = await marketTariff(tx, this.pricing);
    const rows = await tx.accountModule.findMany({ select: { module: true, updatedAt: true } });
    const saved = new Map(rows.map((r) => [r.module, r]));
    const entitled = new Set<string>(state.entitlement.keys);
    const active = new Set<string>(state.active);
    const on = new Set<string>(state.switchedOn);
    return MODULES.map((m) => ({
      key: m.key,
      label: m.label,
      category: m.category,
      categoryLabel: moduleCategoryLabel(m.category),
      description: m.description,
      /** Çalışıyor mu (açık ve hakkı var). */
      enabled: active.has(m.key),
      /** Hesap sahibi açmış mı (hakkı olmasa bile; abonelikten çıkınca kapalı görünür ama ayar saklıdır). */
      switchedOn: on.has(m.key),
      /** Hesabın bu modüle hakkı var mı (satın alınmış ya da denemede). */
      available: entitled.has(m.key),
      /** Hakkın kaynağı: SUBSCRIPTION (satın alındı), TRIAL (deneme), ACCOUNT (aboneliksiz hesap). */
      basis: entitled.has(m.key) ? state.entitlement.basis : null,
      purchased: state.entitlement.basis === 'SUBSCRIPTION' && entitled.has(m.key),
      requires: [...m.requires],
      open: !closed.includes(m.key),
      monthlyPerBranchKurus: pricing.modulePricesKurus[m.key],
      defaultEnabled: m.defaultEnabled,
      updatedAt: saved.get(m.key)?.updatedAt ?? null,
    }));
  }
}
