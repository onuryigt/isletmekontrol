/**
 * Kurulum dosyaları bekçisi: kodda okunan her zamanlayıcı ortam değişkeni
 * (`*_INTERVAL_MINUTES`, `*_TICK_MS`) üç kurulum dosyasında da yazılı olmalı.
 * Yeni zamanlayıcı eklenip dosyalara yazılmazsa canlıda sessizce kapalı kalır;
 * bu test o durumda düşer.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const apiDir = resolve(__dirname, '..', '..');
const repoDir = resolve(apiDir, '..', '..');
const SETUP_FILES = ['deploy/docker-compose.yml', 'deploy/.env.example', 'apps/api/.env.example'];
const NAME = /[A-Z][A-Z0-9_]*(?:_INTERVAL_MINUTES|_TICK_MS)/;
const READ = new RegExp(`process\\.env\\.(${NAME.source})|process\\.env\\[['"](${NAME.source})['"]\\]|['"\`](${NAME.source})['"\`]`, 'g');

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (name.endsWith('.ts') && !name.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

function codeVariables(): string[] {
  const names = new Set<string>();
  for (const f of sources(join(apiDir, 'src'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(READ)) names.add(m[1] ?? m[2] ?? m[3]);
  }
  return [...names].sort();
}

/** Dosyada değişkenin yorum satırı olmayan bir ataması var mı (`AD=` ya da `AD: `). */
function defined(text: string, name: string): boolean {
  return text.split('\n').some((line) => {
    const t = line.trim();
    return !t.startsWith('#') && new RegExp(`^${name}\\s*[:=]`).test(t);
  });
}

describe('zamanlayıcı ortam değişkenleri kurulum dosyalarında', () => {
  const vars = codeVariables();

  it('kodda en az bilinen zamanlayıcılar bulunur (tarayıcı bozulmadı)', () => {
    expect(vars).toEqual(expect.arrayContaining(['BILLING_JOBS_INTERVAL_MINUTES', 'ACCOUNTING_TRANSFER_INTERVAL_MINUTES', 'PRINT_QUEUE_TICK_MS']));
  });

  it.each(SETUP_FILES)('%s bütün zamanlayıcıları içerir', (file) => {
    const text = readFileSync(join(repoDir, file), 'utf8');
    expect(vars.filter((v) => !defined(text, v))).toEqual([]);
  });
});
