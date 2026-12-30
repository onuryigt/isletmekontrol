import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { entityTypeName, entityTypeOptions } from './entity-names';

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.spec.ts') ? [join(dir, e.name)] : []));

describe('işlem kaydında kayıt türü', () => {
  it('yazımı farklı aynı tür tek ad alır; tanınmayan tür uydurulmaz', () => {
    expect(['OPEN_SHIFT', 'OpenShift', 'openshift'].map(entityTypeName)).toEqual(['Açık vardiya', 'Açık vardiya', 'Açık vardiya']);
    expect(entityTypeName('BilinmeyenTur')).toBeUndefined();
    expect(entityTypeName(null)).toBeUndefined();
  });

  it('süzgeçte aynı ad tek seçenektir, sayılar toplanır', () => {
    const rows = [
      { entityType: 'Task', count: 2 },
      { entityType: 'TASK', count: 3 },
      { entityType: 'OPEN_SHIFT', count: 1 },
      { entityType: 'OpenShift', count: 1 },
      { entityType: 'Yeni', count: 4 },
    ];
    expect(entityTypeOptions(rows, (n) => n)).toEqual([
      { entityType: 'Task', label: 'Görev', count: 5 },
      { entityType: 'OPEN_SHIFT,OpenShift', label: 'Açık vardiya', count: 2 },
      { entityType: 'Yeni', label: 'Yeni', count: 4 },
    ]);
  });

  it('kodda yazılan her kayıt türünün adı vardır', () => {
    const codes = new Set(files(join(__dirname, '..')).flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/entityType: '([A-Za-z_]+)'/g)].map((m) => m[1])));
    expect(codes.size).toBeGreaterThan(100);
    expect([...codes].filter((c) => !entityTypeName(c))).toEqual([]);
  });
});
