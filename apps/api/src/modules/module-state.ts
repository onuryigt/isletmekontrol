import type { Tx } from '../db/prisma.service';
import { effectiveAccountState } from '../billing/account-state';
import { loadFreeRights } from '../billing/free-grants';
import { activeModules, enabledModules, entitledModules, ModuleEntitlement, ModuleKey } from './modules';

export interface ModuleState {
  /** Çalışan modüller (açık ve hakkı var). */
  active: ModuleKey[];
  /** Hesap sahibinin açtıkları (hakkı olmasa bile). */
  switchedOn: ModuleKey[];
  entitlement: ModuleEntitlement;
}

/**
 * Hesap bağlamındaki bir işlemde modüllerin durumu. Hesap ve abonelik
 * satırları satır düzeyi güvenlik altında okunur (yalnızca bu hesabınki).
 */
export async function loadModuleState(tx: Tx, accountId?: string, now: Date = new Date()): Promise<ModuleState> {
  // Hesap tablosunda kişi üyesi olduğu başka hesapları da okuyabilir; seçili hesabı açıkça seç.
  const id = accountId ?? (await tx.$queryRaw<{ id: string | null }[]>`SELECT app_current_account_id()::text AS id`)[0]?.id;
  if (!id) return { active: [], switchedOn: [], entitlement: { keys: [], basis: 'ACCOUNT' } };
  const [rows, account, subscription] = await Promise.all([
    tx.accountModule.findMany({ select: { module: true, enabled: true } }),
    tx.account.findUnique({ where: { id }, select: { status: true, trialEndsAt: true, accessEndsAt: true, trialDeniedReason: true, deletionScheduledFor: true, freeAccessFrom: true, freeAccessUntil: true, freeGrantsUntil: true } }),
    tx.subscription.findUnique({ where: { accountId: id }, select: { modules: true } }),
  ]);
  const status = account ? effectiveAccountState(account, now).status : 'SUSPENDED';
  const entitlement = entitledModules(status, subscription, account?.freeGrantsUntil && account.freeGrantsUntil > now ? await loadFreeRights(tx, id, now) : null);
  return { active: activeModules(rows, entitlement), switchedOn: enabledModules(rows), entitlement };
}

/**
 * Hesap bağlamındaki bir işlemde modül çalışıyor mu? Kimlik olmadan çalışan
 * yerler (kasa bağlantısı, zamanlanmış işler) için. İstek içinde
 * `Access.moduleEnabled` kullanılır.
 */
export async function isModuleEnabled(tx: Tx, module: ModuleKey): Promise<boolean> {
  return (await loadModuleState(tx)).active.includes(module);
}
