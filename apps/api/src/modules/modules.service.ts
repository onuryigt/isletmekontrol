import { Injectable } from '@nestjs/common';

import { Access } from '../access/access';
import { audit } from '../audit/audit';
import { PrismaService } from '../db/prisma.service';
import type { Tx } from '../db/prisma.service';
import { enabledModules, ModuleKey, MODULES } from './modules';

@Injectable()
export class ModulesService {
  constructor(private readonly db: PrismaService) {}

  async list(access: Access) {
    return this.db.run(access, (tx) => this.read(tx));
  }

  /** Modülü açar ya da kapatır. Değişmediyse kayıt yazılmaz. */
  async set(access: Access, key: ModuleKey, enabled: boolean) {
    return this.db.run(access, async (tx) => {
      const before = (await this.read(tx)).find((m) => m.key === key)!;
      if (before.enabled !== enabled) {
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
      return this.read(tx);
    });
  }

  private async read(tx: Tx) {
    const rows = await tx.accountModule.findMany({ select: { module: true, enabled: true, updatedAt: true } });
    const on = new Set<string>(enabledModules(rows));
    const saved = new Map(rows.map((r) => [r.module, r]));
    return MODULES.map((m) => ({
      key: m.key,
      label: m.label,
      description: m.description,
      enabled: on.has(m.key),
      defaultEnabled: m.defaultEnabled,
      updatedAt: saved.get(m.key)?.updatedAt ?? null,
    }));
  }
}
