import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const hash = data => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const statuses = new Set(['passed', 'failed', 'pending', 'skipped', 'todo', 'disabled']);
const errors = [
  [/timed? out|exceeded timeout/i, 'timeout'],
  [/out of memory|SIGKILL/i, 'resource'],
  [/TestingLibraryElementError/, 'element'],
  [/ReferenceError/, 'reference'],
  [/TypeError/, 'type'],
  [/AssertionError|expect\(|expected \d+ .+ got \d+/i, 'assertion'],
];

function diagnostic(messages, file) {
  // Yalnız sabit sınıf adı ve bu teste ait satır numarası çıkabilir.
  const text = messages.filter(x => typeof x === 'string').join('\n');
  const category = errors.find(([pattern]) => pattern.test(text))?.[1] ?? 'unknown';
  const frame = text.split(file + ':')[1]?.match(/^(\d{1,7}):(\d{1,5})/);
  return frame ? {category, line:Number(frame[1]), column:Number(frame[2])} : {category};
}

export function summarize(report, root, app) {
  if (!Array.isArray(report.testResults) || !['api','web','mobile'].includes(app)) throw Error('format');
  const counts = new Map();
  const files = report.testResults.map(suite => {
    const file = relative(root, suite.name).replaceAll('\\', '/');
    if (!file.startsWith('apps/' + app + '/') || !/^[\w./-]+\.[cm]?[jt]sx?$/.test(file) || file.includes('..')) throw Error('path');
    const tests = suite.assertionResults.map(item => {
      if (typeof item.fullName !== 'string' || !statuses.has(item.status)) throw Error('test');
      const key = hash([file, item.fullName]);
      const index = counts.get(key) ?? 0;
      counts.set(key, index + 1);
      const test = {id:hash([key,index]), status:item.status,
        ms:Number.isFinite(item.duration) && item.duration >= 0 ? item.duration : null};
      if (item.status === 'failed') test.error = diagnostic(item.failureMessages ?? [], file);
      return test;
    });
    const result = {file, tests, status:statuses.has(suite.status) ? suite.status : 'unknown'};
    if (suite.status === 'failed' && !tests.some(t => t.error)) result.error = diagnostic([suite.message], file);
    return result;
  });
  return {started:Number.isSafeInteger(report.startTime) ? report.startTime : null, files};
}

export function collect(env) {
  const raw = join(env.RUNNER_TEMP, 'roof-tests.json');
  const output = join(env.RUNNER_TEMP, 'roof-history.json');
  const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  const data = {
    version:1, run:env.GITHUB_RUN_ID, attempt:env.GITHUB_RUN_ATTEMPT,
    tested:env.GITHUB_SHA, head:event.pull_request?.head?.sha ?? env.GITHUB_SHA,
    base:event.pull_request?.base?.sha ?? event.before ?? null,
    app:env.GITHUB_JOB, suite:env.HISTORY_SUITE, outcome:env.HISTORY_OUTCOME,
  };
  if (![data.tested,data.head,data.base ?? data.head].every(s => /^[0-9a-f]{40}$/.test(s)) ||
      ![data.run,data.attempt].every(n => /^\d+$/.test(n)) ||
      !['api','web','mobile'].includes(data.app) || !/^(unit|mobile|[1-8]\/[68])$/.test(data.suite) ||
      !['success','failure','cancelled','skipped'].includes(data.outcome)) throw Error('context');
  try {
    const report = JSON.parse(readFileSync(raw, 'utf8'));
    Object.assign(data, summarize(report, env.GITHUB_WORKSPACE, data.app));
    data.report = 'available';
  } catch (err) {
    data.report = err.code === 'ENOENT' ? 'missing' : 'invalid';
    console.warn('::warning::Test ayrıntısı eksik, yalnız işlem sonucu saklanıyor.');
  } finally {
    rmSync(raw, {force:true});
  }
  writeFileSync(output, JSON.stringify(data) + '\n', {flag:'wx', mode:0o600});
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) collect(process.env);
