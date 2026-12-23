import { DatabaseBusy, poolSize, Turns, withPoolSize } from './pool';

const gate = () => {
  let open!: () => void;
  const wait = new Promise<void>((r) => (open = r));
  return { open, wait };
};
const tick = () => new Promise((r) => setTimeout(r, 5));

describe('Bağlantı sırası', () => {
  it('bağlantı sayısı: adres, ortam değişkeni, varsayılan', () => {
    expect(poolSize('postgresql://x/y?connection_limit=7', '30')).toBe(7);
    expect(poolSize('postgresql://x/y', '30')).toBe(30);
    for (const bad of [undefined, '', '0', '-3', 'çok']) expect(poolSize('postgresql://x/y', bad)).toBe(15);
    expect(withPoolSize('postgresql://x/y')).toBe('postgresql://x/y?connection_limit=15');
    expect(withPoolSize('postgresql://x/y?sslmode=require')).toBe('postgresql://x/y?sslmode=require&connection_limit=15');
    expect(withPoolSize('postgresql://x/y?connection_limit=7')).toBe('postgresql://x/y?connection_limit=7');
  });

  it('şube ve hesap kendi payında kalır, sıra geliş sırasıdır', async () => {
    const turns = new Turns(6); // şube 2, hesap 4
    const g = gate();
    const started: string[] = [];
    const go = (name: string, accountId: string, branchId?: string) => turns.run({ accountId, branchId }, async () => { started.push(name); await g.wait; });
    const all = [go('a1', 'A', 'a'), go('a2', 'A', 'a'), go('a3', 'A', 'a'), go('b1', 'A', 'b'), go('p1', 'A'), go('p2', 'A'), go('x', 'B', 'x')];
    await tick();
    expect(started).toEqual(['a1', 'a2', 'b1', 'p1', 'x']);
    g.open();
    await Promise.all(all);
    expect([...started].sort()).toEqual(['a1', 'a2', 'a3', 'b1', 'p1', 'p2', 'x']);
    expect((turns as unknown as { lines: Map<string, unknown> }).lines.size).toBe(0);
  });

  it('şube ve hesap sırasının bekleme süresi ortaktır', async () => {
    const turns = new Turns(3, 300); // şube 1, hesap 2
    const own = gate(), rest = gate();
    const all = [turns.run({ accountId: 'A', branchId: 'a' }, () => own.wait), turns.run({ accountId: 'A' }, () => rest.wait), turns.run({ accountId: 'A' }, () => rest.wait)];
    const at = Date.now();
    const late = turns.run({ accountId: 'A', branchId: 'a' }, async () => undefined).catch(e => e);
    setTimeout(own.open, 200);
    expect(await late).toBeInstanceOf(DatabaseBusy);
    expect(Date.now() - at).toBeLessThan(420);
    rest.open();
    await Promise.all(all);
  });

  it('sırası gelmeyen iş hiç başlamaz; hata veren iş yerini bırakır', async () => {
    const turns = new Turns(3, 20); // şube 1
    const g = gate();
    const late = jest.fn(async () => undefined);
    const first = turns.run({ accountId: 'A', branchId: 'a' }, async () => { await g.wait; throw new Error('olmadı'); });
    await expect(turns.run({ accountId: 'A', branchId: 'a' }, late)).rejects.toBeInstanceOf(DatabaseBusy);
    expect(late).not.toHaveBeenCalled();
    g.open();
    await expect(first).rejects.toThrow('olmadı');
    await expect(turns.run({ accountId: 'A', branchId: 'a' }, async () => 'geçti')).resolves.toBe('geçti');
  });
});
