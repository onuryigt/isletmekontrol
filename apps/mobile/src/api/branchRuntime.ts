/** GET /modules/branches/:branchId/runtime. No cached authorization or provider credentials. */
const surfaceKeys = ['owner', 'waiter', 'cashier', 'courier'] as const;
const capabilityKeys = ['reports', 'sell', 'pay', 'deliver', 'manage', 'setupAi'] as const;
export type Surface = typeof surfaceKeys[number];
type Capability = typeof capabilityKeys[number];
export interface BranchScope { accountId: string; businessId: string; branchId: string }
export interface Runtime extends BranchScope {
  schemaVersion: 1;
  revision: string;
  modules: Record<string, boolean>;
  capabilities: Record<Capability, boolean>;
  surfaces: Surface[];
  checkedAt: string;
}
type JsonApi = { get<T>(path: string): Promise<T> };
export type Branch = { salesView: boolean; id: string; name: string; businessId: string; businessName: string };
const permissions = ['POS_SELL', 'POS_REPORTS_VIEW', 'POS_MANAGE', 'SALES_VIEW', 'ACCOUNT_MANAGE'] as const;
type Permission = typeof permissions[number];
export function runtimePermissions(scopes: Partial<Record<string, string>>): Permission[] {
  return permissions.filter(p => ['ACCOUNT','BUSINESS','BRANCH'].includes(scopes[p] ?? ''));
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Şube erişimi doğrulanamadı.');
}
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);

export function parseRuntime(value: unknown, scope: BranchScope, now = Date.now()): Runtime {
  check(record(value) && value.schemaVersion === 1);
  for (const k of ['accountId','businessId','branchId'] as const) check(uuid(scope[k]) && value[k] === scope[k]);
  check(typeof value.revision === 'string' && /^[a-f0-9]{64}$/.test(value.revision));
  check(typeof value.checkedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(value.checkedAt));
  check(Math.abs(now - Date.parse(value.checkedAt)) <= 60_000);
  check(record(value.modules) && typeof value.modules.POS === 'boolean');
  const modules: Record<string, boolean> = {};
  for (const [key, flag] of Object.entries(value.modules)) {
    check(/^[A-Z][A-Z_]{1,39}$/.test(key) && typeof flag === 'boolean');
    modules[key] = flag;
  }
  const grants = value.capabilities;
  check(record(grants));
  const capabilities = {} as Runtime['capabilities'];
  for (const key of capabilityKeys) {
    const flag = grants[key];
    check(typeof flag === 'boolean');
    capabilities[key] = flag;
  }
  const { reports, manage, sell, pay, deliver, setupAi } = capabilities;
  check(!pay || sell);
  check(!deliver || sell);
  check(!reports || modules.POS || modules.SALES);
  check(modules.POS || (!manage && !sell));
  check(!setupAi || (modules.AI && manage));
  const allowed = { owner: reports || manage, waiter: sell, cashier: sell && pay, courier: deliver };
  const surfaces = surfaceKeys.filter(k => allowed[k]);
  const sent = value.surfaces;
  check(Array.isArray(sent) && sent.length === surfaces.length && surfaces.every(k => sent.includes(k)));
  return {
    accountId: scope.accountId, businessId: scope.businessId, branchId: scope.branchId,
    schemaVersion: 1, revision: value.revision, checkedAt: value.checkedAt, modules, capabilities, surfaces,
  };
}

export async function getRuntime(api: JsonApi, scope: BranchScope): Promise<Runtime> {
  check(uuid(scope.branchId) && uuid(scope.accountId) && uuid(scope.businessId));
  const raw = await api.get<unknown>('/modules/branches/' + scope.branchId + '/runtime');
  return parseRuntime(raw, scope);
}

/** A different permission can cover a different set of branches. Do not infer rights from this list. */
export async function runtimeBranches(api: JsonApi, granted: Permission[]): Promise<Branch[]> {
  const branches = new Map<string, Branch>();
  // All-scope membership is not implied by account-level module activation.
  for (const p of granted) {
    check(permissions.includes(p));
    const list = await api.get<unknown>('/me/branches?permission=' + p);
    check(Array.isArray(list));
    for (const b of list) {
      check(record(b) && uuid(b.id) && uuid(b.businessId) && typeof b.name === 'string' && typeof b.businessName === 'string');
      const previous = branches.get(b.id);
      check(!previous || previous.businessId === b.businessId);
      branches.set(b.id, { salesView: p === 'SALES_VIEW' || previous?.salesView === true, id: b.id, businessId: b.businessId, name: b.name, businessName: b.businessName });
    }
  }
  return [...branches.values()];
}

/** POS_REPORTS_VIEW alone permits drawer summaries, not the sales report. */
export function canReadRevenue(accountId: string, branch: Branch, runtime: Runtime): boolean {
  return runtime.accountId === accountId && runtime.branchId === branch.id &&
    runtime.businessId === branch.businessId && branch.salesView &&
    runtime.capabilities.reports && runtime.surfaces.includes('owner') &&
    runtime.modules.SALES === true && runtime.modules.POS === true;
}

export type BusinessDay = { localFrom: string; localTo: string; revenue: number; receipts: number };

export async function readBusinessDay(api: JsonApi, accountId: string, branch: Branch, runtime: Runtime): Promise<BusinessDay> {
  check(canReadRevenue(accountId, branch, runtime));
  check(uuid(branch.id) && Math.abs(Date.now() - Date.parse(runtime.checkedAt)) <= 60_000);
  const response = await api.get<unknown>('/pos-admin/mobile/' + branch.id + '/summary');
  check(record(response));
  check(response.branchId === branch.id);
  check(response.accountId === accountId);
  check(response.businessId === branch.businessId);
  const { localFrom, localTo, revenue, receipts } = response;
  const local = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/;
  check(typeof localFrom === 'string' && local.test(localFrom) && typeof localTo === 'string' && local.test(localTo));
  const start = new Date(localFrom + ':00Z');
  check(Number.isFinite(start.getTime()) && start.toISOString().slice(0,16) === localFrom);
  check(new Date(start.getTime() + 86400000).toISOString().slice(0,16) === localTo);
  check(typeof revenue === 'number' && Number.isSafeInteger(revenue));
  check(typeof receipts === 'number' && Number.isSafeInteger(receipts) && receipts >= 0);
  // Never put the full POS report in application state.
  return { localFrom, localTo, revenue, receipts };
}
