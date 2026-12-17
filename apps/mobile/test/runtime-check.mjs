// Node 24. No Expo device or server required.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readBusinessDay, parseRuntime, getRuntime, runtimeBranches, runtimePermissions } from '../src/api/branchRuntime.ts';

const scope = {
  accountId: '11111111-1111-4111-8111-111111111111', businessId: '22222222-2222-4222-8222-222222222222',
  branchId: '33333333-3333-4333-8333-333333333333',
};
const valid = {
  ...scope, schemaVersion: 1, revision: 'a'.repeat(64), modules: { AI: true, POS: true },
  capabilities: { reports: true, sell: true, pay: true, deliver: true, manage: true, setupAi: true },
  checkedAt: new Date().toISOString(), surfaces: ['owner', 'waiter', 'cashier', 'courier'],
};

test('uses only the selected branch and discards unrecognized response details', async () => {
  const data = await getRuntime({ get: async path => {
    assert.equal(path, '/modules/branches/' + scope.branchId + '/runtime');
    return { ...valid, extra: 'omit', capabilities: { ...valid.capabilities, unknown: true } };
  } }, scope);
  assert.deepEqual(data, valid);
});

test('rejects unexpected rights, stale data, other accounts, malformed modules and versions', () => {
  for (const bad of [
    { schemaVersion: 2 }, { accountId: scope.branchId }, { branchId: scope.businessId }, { businessId: scope.accountId },
    { revision: '1' }, { modules: { POS: false, AI: true } }, { modules: { POS: true, AI: 'yes' } },
    { modules: { POS: true, AI: false } }, { checkedAt: 'unknown' }, { checkedAt: new Date(0).toISOString() },
    { capabilities: null }, { capabilities: { ...valid.capabilities, sell: false } },
    { capabilities: { ...valid.capabilities, reports: 1 } }, { surfaces: ['owner','waiter','courier','courier'] },
    { surfaces: ['owner','waiter','cashier','other'] }, { surfaces: [] },
  ]) assert.throws(() => parseRuntime({ ...valid, ...bad }, scope));
});

test('empty permissions never grant screens, sell alone only grants waiter', () => {
  const capabilities = { sell: false, pay: false, deliver: false, setupAi: false, manage: false, reports: false };
  assert.deepEqual(parseRuntime({ ...valid, capabilities, surfaces: [] }, scope).surfaces, []);
  const sale = { ...valid, capabilities: { ...capabilities, sell: true } };
  assert.deepEqual(parseRuntime({ ...sale, surfaces: ['waiter'] }, scope).surfaces, ['waiter']);
  assert.throws(() => parseRuntime({ ...sale, surfaces: ['waiter','cashier'] }, scope));
});

test('never interpolates invalid branch IDs and never falls back on a failed check', async () => {
  let attempts = 0;
  const offline = { get: async () => { attempts++; throw new Error('offline'); } };
  await assert.rejects(getRuntime(offline, { ...scope, branchId: '../' }));
  assert.equal(attempts, 0);
  await assert.rejects(getRuntime(offline, scope), /offline/);
  await assert.rejects(runtimeBranches(offline, ['POS_MANAGE']), /offline/);
  assert.equal(attempts, 2);
});

test('filters eligible role scopes, combines authorized picker branches once', async () => {
  const grants = runtimePermissions({ POS_SELL: 'BRANCH', POS_MANAGE: 'BUSINESS', POS_REPORTS_VIEW: 'OWN', OTHER: 'ACCOUNT' });
  assert.deepEqual(grants, ['POS_SELL','POS_MANAGE']);
  const b = { id: scope.branchId, name: 'A', businessId: scope.businessId, businessName: 'B' };
  const paths = [];
  const result = await runtimeBranches({ get: async p => { paths.push(p); return [{ ...b, unnecessary: true }]; } }, grants);
  assert.deepEqual(result, [{ ...b, salesView: false }]);
  assert.deepEqual(paths, grants.map(k => '/me/branches?permission=' + k));
});

test('sales-only report viewers may see management without POS or transactional privileges', () => {
  const capabilities = { sell: false, pay: false, deliver: false, setupAi: false, manage: false, reports: true };
  const report = { ...valid, capabilities, modules: { SALES: true, POS: false }, surfaces: ['owner'] };
  assert.deepEqual(parseRuntime(report, scope).surfaces, ['owner']);
  assert.throws(() => parseRuntime({ ...report, capabilities: { ...capabilities, pay: true } }, scope));
  assert.throws(() => parseRuntime({ ...report, modules: { SALES: false, POS: false } }, scope));
});


test('sales authorization is branch-specific, linked to the account and independent of drawer rights', async () => {
  const b = { id: scope.branchId, name: 'A', businessId: scope.businessId, businessName: 'B' };
  const salesBranch = { ...b, id: '44444444-4444-4444-8444-444444444444' };
  const api = { get: async path => path.endsWith('SALES_VIEW') ? [salesBranch] : [b, salesBranch] };
  const [a, s] = await runtimeBranches(api, ['POS_REPORTS_VIEW', 'SALES_VIEW']);
  assert.equal(a.salesView, false);
  assert.equal(s.salesView, true);
  const ready = { ...valid, modules: { ...valid.modules, SALES: true } };
  let calls = 0;
  const summary = { localFrom: '2026-12-17T04:30', localTo: '2026-12-18T04:30', receipts: 1, revenue: 123456 };
  const reader = { get: async path => {
    calls++;
    assert.equal(path, '/pos-admin/mobile/' + s.id + '/summary');
    return { ...scope, branchId: s.id, ...summary, payments: [{ amount: 10 }], orders: [{ note: 'skip' }] };
  } };
  await assert.rejects(readBusinessDay(reader, scope.accountId, a, ready));
  await assert.rejects(readBusinessDay(reader, scope.accountId, s, ready));
  const matching = { ...ready, branchId: s.id };
  await assert.rejects(readBusinessDay(reader, scope.branchId, s, matching));
  await assert.rejects(readBusinessDay(reader, scope.accountId, s, { ...matching, modules: { POS: false, SALES: true } }));
  assert.equal(calls, 0);
  assert.deepEqual(await readBusinessDay(reader, scope.accountId, s, matching), summary);
  assert.equal(calls, 1);
  for (const bad of [{ branchId: undefined }, { businessId: a.id }, { branchId: a.id }, { accountId: a.id }, { localTo: summary.localFrom }, { receipts: -1 }, { revenue: null }, { revenue: '0' }]) {
    await assert.rejects(readBusinessDay({ get: async () => ({ ...scope, branchId: s.id, ...summary, ...bad }) }, scope.accountId, s, matching));
  }
});
