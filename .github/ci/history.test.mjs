import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collect, summarize } from './history.mjs';

const root = '/workspace';
const name = root + '/apps/web/src/view.test.ts';
const item = {fullName:'kişisel bilgi', status:'failed', duration:11, failureMessages:[
  'AssertionError: gizli çıktı ' + name + ':81:7'
]};
const report = {testResults:[{name,status:'failed',assertionResults:[item,item,
  {fullName:'atla',status:'pending'}, {fullName:'ok',status:'passed',duration:0}]}]};

test('kayıtlar tekrarlanabilir, sıra ve süre aynı adlı testleri karıştırmaz', () => {
  const data = summarize(report, root, 'web');
  const tests = data.files[0].tests;
  assert.notEqual(tests[0].id, tests[1].id);
  assert.equal(tests[0].id, summarize(report, root, 'web').files[0].tests[0].id);
  assert.deepEqual(tests[0].error, {category:'assertion',line:81,column:7});
  assert.equal(tests[2].status, 'pending');
  assert.equal(tests[2].ms, null);
  assert.equal(tests[3].ms, 0);
  assert.doesNotMatch(JSON.stringify(data), /kişisel|gizli|workspace|AssertionError/);
});

test('test başlamadan dosya çökerse yalnız sınıfı saklanır', () => {
  const suite = {name,status:'failed',message:'TypeError: gizli',assertionResults:[]};
  const data = summarize({testResults:[suite]},root,'web');
  assert.deepEqual(data.files[0].error, {category:'type'});
  assert.throws(() => summarize(report,root,'api'));
  assert.throws(() => summarize({testResults:[{...suite,name:'/untrusted/file.ts'}]},root,'web'));
});

for (const state of ['missing','invalid','available']) test('rapor ' + state + ' ve başarısız işlem', t => {
  const dir = mkdtempSync(join(tmpdir(),'history-'));
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const event = join(dir,'event');
  writeFileSync(event,JSON.stringify({pull_request:{head:{sha:'a'.repeat(40)},base:{sha:'b'.repeat(40)}}}));
  const path = join(dir,'roof-tests.json');
  if (state !== 'missing') writeFileSync(path,state === 'invalid' ? 'gizli' : JSON.stringify(report));
  collect({GITHUB_WORKSPACE:root,RUNNER_TEMP:dir,GITHUB_RUN_ID:'10',GITHUB_RUN_ATTEMPT:'2',
    GITHUB_EVENT_PATH:event,GITHUB_SHA:'c'.repeat(40),GITHUB_JOB:'web',HISTORY_SUITE:'1/6',HISTORY_OUTCOME:'failure'});
  const result = JSON.parse(readFileSync(join(dir,'roof-history.json'),'utf8'));
  assert.equal(result.head,'a'.repeat(40));
  assert.equal(result.tested,'c'.repeat(40));
  assert.equal(result.outcome,'failure');
  assert.equal(result.report,state);
  assert.equal(existsSync(path),false);
  assert.doesNotMatch(JSON.stringify(result),/gizli|kişisel/);
});
