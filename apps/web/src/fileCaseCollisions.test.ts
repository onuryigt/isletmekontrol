/**
 * Harf büyüklüğüne duyarsız dosya sistemlerinde (macOS, Windows) kırılan ad
 * çakışmalarını yakalar. Linux ve CI bunları görmez: `FloorDesigner.tsx` ile
 * `floorDesigner.ts` Linux'ta iki ayrı modüldür, macOS'ta `./floorDesigner`
 * içe aktarması `.tsx` dosyasına çözülür ve tür denetimi kırılır.
 *
 * İki kural:
 * 1. Aynı klasörde yalnız harf büyüklüğüyle ayrılan iki dosya/klasör olmaz.
 * 2. Aynı klasörde uzantısız adı yalnız harf büyüklüğüyle ayrılan iki
 *    TS/JS modülü olmaz (içe aktarma uzantısız yazıldığı için).
 */
import { readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(__dirname, '../../..');
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', '.pgtest', 'coverage', '.vite', '.turbo']);
const MODULE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;

function collisions(dir: string, out: string[]) {
  let entries: { name: string; isDirectory(): boolean }[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  const byName = new Map<string, string[]>();
  const byModule = new Map<string, string[]>();
  for (const e of entries) {
    if (SKIP.has(e.name)) continue;
    const lower = e.name.toLowerCase();
    byName.set(lower, [...(byName.get(lower) ?? []), e.name]);
    if (!e.isDirectory() && MODULE.test(e.name)) {
      const base = e.name.replace(MODULE, '');
      const key = base.toLowerCase();
      byModule.set(key, [...(byModule.get(key) ?? []), e.name]);
    }
    if (e.isDirectory()) collisions(join(dir, e.name), out);
  }
  const rel = relative(ROOT, dir) || '.';
  for (const names of byName.values()) if (names.length > 1) out.push(`${rel}: ${names.join(' ↔ ')}`);
  for (const names of byModule.values()) {
    const bases = new Set(names.map((n) => n.replace(MODULE, '')));
    // `x.ts` + `x.test.ts` gibi aynı taban sorun değil; yalnız harfi farklı tabanlar.
    if (bases.size > 1) out.push(`${rel}: ${names.join(' ↔ ')} (uzantısız içe aktarmada çakışır)`);
  }
}

describe('dosya adlarında harf büyüklüğü çakışması', () => {
  it('apps ve docs altında yalnız harf büyüklüğüyle ayrılan dosya ya da modül yok', () => {
    const out: string[] = [];
    for (const top of ['apps', 'docs', 'scripts', 'deploy']) collisions(join(ROOT, top), out);
    expect(out).toEqual([]);
  });
});
