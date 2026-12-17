// Local regression groups. No server, vendor account or live branch is required.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const groups = {
  product: { web: ['CatalogNavigation.test','site/site.test','design/design.test','NoteKeyboard.test', 'delivery/Delivery.test'] },
  operations: { web: ['FloorScreen.search.test', 'PosTicketOps.test'], api: ['pos/printing/'] },
  platform: { node: ['apps/windows-local/runtime-layout.test.mjs'] },
  franchise: { web: ['FranchiseRequestsPage.test','FranchisePage.test','accountFranchise.test'], api: ['modules/franchise-policy.spec'] },
  integrations: { api: ['pos/delivery/bridge.spec','pos-hub/adapters/gopos.spec'], node: ['scripts/pos-integrations.test.cjs','apps/kasa-ajani/test/agent.test.js','apps/kasa-ajani/test/yazdirma.test.js'] },
  finance: { api: ['billing/'], web: ['market/MarketPage.test','panel/billing.test'] },
  ai: { api: ['pos/onboarding/ai.spec'], web: ['SetupWizard.test'] },
  reliability: { api: ['pos/offline.spec'], web: ['pages/pos/offline/'] },
  support: { web: ['platformSupport.test','AccountPosHealth.test'] },
  quality: { api: ['pos/onboarding/readiness.spec'], web: ['PosSetupCenter.test'] },
};
const selected = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(groups);
for (const key of selected) {
  if (!Object.hasOwn(groups,key)) throw new Error('Birim seçin — '+Object.keys(groups).join(', '));
}
const tests = kind => [...new Set(selected.flatMap(key => groups[key][kind] ?? []))];
function run(dir, args) {
  const result = spawnSync(process.execPath,args,{cwd: resolve(root,dir),stdio:'inherit',env:{...process.env,NODE_ENV:'test'}});
  if (result.error) throw result.error;
  if (result.status !== 0) process.exitCode = 1;
}
console.log('Birim testleri — '+selected.join(', '));
if (tests('node').length) run('.', ['--test',...tests('node')]);
if (tests('api').length) run('apps/api', ['../../node_modules/jest/bin/jest.js','--runInBand','--selectProjects','unit','--testPathPattern',tests('api').join('|')]);
if (tests('web').length) run('apps/web', ['../../node_modules/vitest/vitest.mjs','run','--testTimeout=30000','--maxWorkers=2','--minWorkers=1',...tests('web')]);
