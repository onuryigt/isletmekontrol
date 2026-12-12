import type { Tx } from '../db/prisma.service';
import { enabledModules, ModuleKey } from './modules';

/**
 * Hesap bağlamındaki bir işlemde modül açık mı? Kimlik olmadan çalışan
 * yerler (kasa bağlantısı, zamanlanmış işler) için. İstek içinde
 * `Access.moduleEnabled` kullanılır.
 */
export async function isModuleEnabled(tx: Tx, module: ModuleKey): Promise<boolean> {
  const rows = await tx.accountModule.findMany({ where: { module }, select: { module: true, enabled: true } });
  return enabledModules(rows).includes(module);
}
