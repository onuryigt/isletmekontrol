import { DatabaseBusy, isBusy, isDeadlock, poolSize, Turns, withPoolSize } from './pool';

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
    expect((turns as unknown as { active: Map<string, number>; total: number })).toMatchObject({ active: new Map(), total: 0 });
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

  it('birkaç işletme birden kilitlenince payları küçülür, yeni gelene yer kalır', async () => {
    const turns = new Turns(15, 20); // 12'si sıraya açık, 3'ü iç işlemlere
    const g = gate();
    const started: string[] = [];
    const go = (name: string) => turns.run({ accountId: name, branchId: name }, async () => { started.push(name); await g.wait; }).catch(() => undefined);
    const held = (name: string) => started.filter(n => n === name).length;
    const stuck = ['A', 'B', 'C', 'D'];
    const all = stuck.flatMap(name => Array.from({ length: 10 }, () => go(name)));
    await tick();
    expect(stuck.map(held)).toEqual([5, 3, 2, 1]);
    all.push(go('yeni'));
    await tick();
    expect(held('yeni')).toBe(1);
    g.open();
    await Promise.all(all);
  });

  it('kilitte kalmış işletmeler bağlantıların son çeyreğini alamaz', async () => {
    const turns = new Turns(15, 20); // 12'si sıraya açık, 3'ü kilitlenmemişlere
    const names = Array.from({ length: 12 }, (_, i) => `K${i}`);
    for (const accountId of names) await turns.run({ accountId }, async () => { throw new Error('code: "55P03"'); }).catch(() => undefined);
    const g = gate();
    const started: string[] = [];
    const go = (accountId: string) => turns.run({ accountId }, async () => { started.push(accountId); await g.wait; }).catch(() => undefined);
    const all = [...names, 'sağlam'].map(go);
    await tick();
    expect(started).toEqual([...names.slice(0, 9), 'sağlam']);
    g.open();
    await Promise.all(all);
  });

  it('işlem içinden açılan işlem sıra beklemez, yer de çalmaz', async () => {
    const turns = new Turns(5, 1000); // 4'ü sıraya açık
    const order: string[] = [];
    const g = gate();
    const all = ['A', 'B', 'C', 'D', 'E'].map(accountId => turns.run({ accountId }, async () => {
      order.push(accountId);
      await g.wait;
      await turns.nested(async () => { order.push(accountId + ' iç'); });
    }));
    await tick();
    expect(order).toEqual(['A', 'B', 'C', 'D']);
    g.open();
    await Promise.all(all);
    expect(order).toHaveLength(10);
  });

  it('bir isteğin art arda işlemleri bekleme süresini paylaşır', async () => {
    const turns = new Turns(3, 100);
    const g = gate();
    const first = turns.run({ accountId: 'A', branchId: 'a' }, () => g.wait);
    const spent = { since: Date.now(), ms: 0 };
    const late = () => turns.run({ accountId: 'A', branchId: 'a' }, async () => undefined, spent).catch(e => e);
    expect(await late()).toBeInstanceOf(DatabaseBusy);
    const at = Date.now();
    expect(await late()).toBeInstanceOf(DatabaseBusy);
    expect(Date.now() - at).toBeLessThan(60);
    // Uzun süren istekte (içe aktarma) pay yenilenir.
    spent.since -= 11_000;
    const again = Date.now();
    await late();
    expect(Date.now() - again).toBeGreaterThan(80);
    g.open();
    await first;
  });

  it('yan yana bekleyen işlemler payı bir kez harcar', async () => {
    const turns = new Turns(3, 200); // şube 1
    const spent = { since: Date.now(), ms: 0 };
    const in80 = () => turns.run({ accountId: 'A', branchId: 'a' }, () => new Promise<void>(r => setTimeout(r, 80)));
    const read = (branchId: string) => turns.run({ accountId: 'A', branchId }, async () => 'ok', spent);
    const first = in80();
    expect(await Promise.all([read('a'), read('a'), read('a'), read('a')])).toEqual(Array(4).fill('ok'));
    await first;
    // Geçen süre 80 ms kadar; dört beklemenin toplamı (320 ms) sayılsaydı pay biterdi.
    const second = in80();
    expect(await read('a').catch(e => e)).toBe('ok');
    await second;
  });

  it('kilit, karşılıklı kilit ve sıra hataları yoğunluk sayılır', () => {
    for (const text of ['code: "55P03"', 'SqlState(E55P03)', 'Code: `40P01`', 'ERROR: deadlock detected']) expect(isBusy(new Error(text))).toBe(true);
    expect(isBusy(new Error('tutar 40001'))).toBe(false);
    expect(isDeadlock(new DatabaseBusy(new Error('Code: `40P01`')))).toBe(true);
    expect(isDeadlock(new DatabaseBusy())).toBe(false);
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
