/**
 * Merkezin şubeler için modül kuralları: kim öder, onay gerekir mi, izinli mi,
 * zorunlu mu. Kural kullanım hakkı vermez ve modülü kendiliğinden açmaz.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { IsBoolean, IsIn, ValidateIf } from 'class-validator';

import { businessModelOf } from '../accounts/business-model';
import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { getModule, isModuleKey, MODULE_KEYS, type ModuleKey } from './modules';

export class Rule {
  @IsIn(['MASTER', 'BRANCH']) payer!: 'MASTER' | 'BRANCH';
  @IsBoolean() approvalRequired!: boolean;
  @IsBoolean() allowed!: boolean;
  /** Şube modülü kapatamaz. Gönderilmezse geçerli değer korunur; yanıtta yalnız zorunluysa bulunur. */
  @ValidateIf((_, value) => value !== undefined) @IsBoolean() mandatory?: boolean;
}

export const INITIAL_RULE: Rule = { payer: 'MASTER', approvalRequired: true, allowed: true };
export interface SavedRule {
  key: string;
  branchId: string | null;
  revision: number;
  payer: Rule['payer'] | null;
  approvalRequired: boolean | null;
  allowed: boolean | null;
  mandatory: boolean;
}

export function readRule(row?: SavedRule): Rule | null {
  if (!row?.payer || row.approvalRequired === null || row.allowed === null) return null;
  return { payer: row.payer, approvalRequired: row.approvalRequired, allowed: row.allowed, ...(row.mandatory ? { mandatory: true } : {}) };
}

export function readRows(tx: Tx, accountId: string, branchId: string | null) {
  return tx.$queryRaw<SavedRule[]>`SELECT branch_id AS "branchId", module AS "key", payer,
    approval_required AS "approvalRequired", allowed, mandatory, revision FROM franchise_module_rules
    WHERE account_id=${accountId}::uuid AND (branch_id IS NULL OR branch_id=${branchId}::uuid)`;
}

/** Only pass branches the caller may view. Inherited preferences never grant paid access. */
export async function franchiseRulesBatch(tx: Tx, accountId: string, branchIds: readonly string[]): Promise<Map<string, Record<ModuleKey, Rule>>> {
  const ids = [...new Set(branchIds.map(id => id.toLowerCase()))];
  if (!ids.length) return new Map();
  const rows = await tx.$queryRaw<SavedRule[]>`SELECT branch_id AS "branchId", module AS "key", payer,
    approval_required AS "approvalRequired", allowed, mandatory, revision FROM franchise_module_rules
    WHERE account_id=${accountId}::uuid AND (branch_id IS NULL OR branch_id=ANY(${ids}::uuid[]))`;
  const byScope = new Map(rows.map(r => [(r.branchId ?? '') + '/' + r.key, readRule(r)]));
  return new Map(ids.map(id => {
    const rules = Object.fromEntries(MODULE_KEYS.map(key => [key,
      byScope.get(id + '/' + key) ?? byScope.get('/' + key) ?? { ...INITIAL_RULE },
    ])) as Record<ModuleKey, Rule>;
    return [id, rules];
  }));
}

export async function franchiseRules(tx: Tx, accountId: string, branchId: string): Promise<Record<ModuleKey, Rule>> {
  return (await franchiseRulesBatch(tx, accountId, [branchId])).get(branchId.toLowerCase())!;
}

export async function franchiseRule(tx: Tx, accountId: string, branchId: string, key: ModuleKey): Promise<Rule> {
  return (await franchiseRules(tx, accountId, branchId))[key];
}

function stale(): never {
  throw new ConflictException('Kural değişti. Güncel ayarları açıp tekrar deneyin.');
}

/** Serialize hierarchy changes with requests and approvals for this account and module. */
export async function lockFranchise(tx: Tx, accountId: string, key: ModuleKey) {
  const scope = 'franchise:' + accountId.toLowerCase() + ':' + key;
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${scope}, 0))`;
}

/** Caller must authorize, establish tenant context and record an audit event in the same transaction. */
export async function changeRule(tx: Tx, accountId: string, key: ModuleKey,
  branchId: string | null, revision: number, rule: Rule | null, expectedDefaultRevision?: number): Promise<number> {
  if (!isModuleKey(key)) throw new NotFoundException('Modül bulunamadı.');
  await lockFranchise(tx, accountId, key);
  if (branchId !== null && !(await tx.branch.findFirst({
    where: { id: branchId, accountId, archivedAt: null, business: { archivedAt: null } }, select: { id: true },
  }))) throw new NotFoundException('Şube bulunamadı.');
  const saved = (await readRows(tx, accountId, branchId)).filter(row => row.key === key);
  const base = saved.find(row => row.branchId === null);
  if (branchId && expectedDefaultRevision !== undefined) {
    if ((base?.revision ?? 0) !== expectedDefaultRevision) stale();
  }
  const payer = rule?.payer ?? null;
  const approval = rule?.approvalRequired ?? null;
  const allowed = rule?.allowed ?? null;
  // Alanı bilmeyen eski ekran merkezin zorunluluğunu silmesin; yasaklanan modül ise zorunlu kalamaz.
  const current = readRule(saved.find(row => row.branchId === branchId)) ?? readRule(base);
  const mandatory = rule ? rule.mandatory ?? (rule.allowed && !!current?.mandatory) : false;
  if (mandatory && !allowed) throw new BadRequestException({ statusCode: 400, code: 'FRANCHISE_RULE_CONFLICT', message: tmsg('Merkezin yasakladığı modül zorunlu olamaz.') });
  // Keep a tombstone on reset. Reverting to revision zero would allow stale creates.
  const written = revision === 0
    ? await tx.$executeRaw`INSERT INTO franchise_module_rules
        (account_id, branch_id, module, payer, approval_required, allowed, mandatory, revision)
        VALUES (${accountId}::uuid,${branchId}::uuid,${key},${payer},${approval},${allowed},${mandatory},1)
        ON CONFLICT DO NOTHING`
    : await tx.$executeRaw`UPDATE franchise_module_rules SET payer=${payer}, approval_required=${approval},
        allowed=${allowed}, mandatory=${mandatory}, revision=revision+1, updated_at=clock_timestamp()
        WHERE account_id=${accountId}::uuid AND branch_id IS NOT DISTINCT FROM ${branchId}::uuid
          AND module=${key} AND revision=${revision}`;
  if (written !== 1) stale();
  return revision + 1;
}

/**
 * Şubelerde merkezin zorunlu tuttuğu modüller (şube -> modüller). Kurallar yalnız
 * franchise hesapta geçerlidir: tür değişince kaldırılamayan eski kural kilit olmasın.
 */
export async function mandatoryModules(tx: Tx, accountId: string, branchIds: readonly string[]): Promise<Map<string, ModuleKey[]>> {
  if (!branchIds.length || (await businessModelOf(tx, accountId)) !== 'FRANCHISE') return new Map();
  const rules = await franchiseRulesBatch(tx, accountId, branchIds);
  return new Map([...rules].map(([id, rule]) => [id, MODULE_KEYS.filter(key => rule[key].allowed && rule[key].mandatory)]));
}

/** Kapatılmak istenen modüllerden biri bu şubelerde zorunluysa 409. Kural aynı anda değişemesin diye kilitler. */
export async function assertNotMandatory(tx: Tx, accountId: string, branchIds: readonly string[], closing: readonly ModuleKey[]) {
  if (!closing.length) return;
  for (const key of [...closing].sort()) await lockFranchise(tx, accountId, key);
  const mandatory = await mandatoryModules(tx, accountId, branchIds);
  const key = closing.find(k => [...mandatory.values()].some(keys => keys.includes(k)));
  if (!key) return;
  throw new ConflictException({ statusCode: 409, code: 'MODULE_MANDATORY', module: key,
    message: tmsg('Merkez "{modul}" modülünü şubede zorunlu tutuyor. Kapatmak için önce franchise kuralını değiştirin.', { modul: getModule(key)?.label ?? key }) });
}
