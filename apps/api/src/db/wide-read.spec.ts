import { CHUNK, isWide, wideRead } from './wide-read';

describe('isWide', () => {
  const include = { ticket: true };
  it('büyüyen tabloda ilişki isteyen sınırsız okuma bölünür', () => {
    expect(isWide('PosDelivery', { where: { branchId: 'b' }, include })).toBe(true);
    expect(isWide('PosDelivery', { select: { status: true, ticket: { select: { total: true } } } })).toBe(true);
    expect(isWide('PosDelivery', { include, take: CHUNK + 1 })).toBe(true);
    expect(isWide('PosDelivery', { include, where: { id: { in: Array(CHUNK + 1).fill('x') } } })).toBe(true);
  });
  it('ilişki istemeyen, sınırı belli ya da küçük tablodan okuma bölünmez', () => {
    expect(isWide('PosDelivery', { where: {} })).toBe(false);
    expect(isWide('PosDelivery', undefined)).toBe(false);
    expect(isWide('PosDelivery', { select: { status: true, ticket: false } })).toBe(false);
    expect(isWide('PosTicket', { include: { _count: true } })).toBe(false);
    expect(isWide('PosDelivery', { include, take: -50 })).toBe(false);
    expect(isWide('PosDelivery', { include, where: { id: 'x' } })).toBe(false);
    expect(isWide('PosDelivery', { include, where: { id: { in: ['x'] } } })).toBe(false);
    expect(isWide('Branch', { include: { business: true } })).toBe(false);
  });
});

describe('wideRead', () => {
  const all = Array.from({ length: CHUNK * 2 + 5 }, (_, i) => ({ id: `k${i}`, n: i }));
  const read = jest.fn(async (args: any) => (args.where.id?.in ? all.filter((r) => args.where.id.in.includes(r.id)).reverse() : all).map((r) => ({ ...r })));
  beforeEach(() => read.mockClear());

  it('önce aynı süzgeç ve sırayla kimlikler, sonra parça parça kayıtlar; sıra korunur', async () => {
    const rows = await wideRead({ where: { a: 1 }, orderBy: { n: 'asc' }, take: 9_000, include: { ticket: true } }, read, (x) => ({ ...x, scoped: true }));
    expect(rows.map((r) => r.n)).toEqual(all.map((r) => r.n));
    expect(read.mock.calls[0][0]).toEqual({ where: { a: 1 }, orderBy: { n: 'asc' }, take: 9_000, select: { id: true } });
    expect(read).toHaveBeenCalledTimes(4);
    expect(read.mock.calls[3][0]).toEqual({ where: { id: { in: all.slice(CHUNK * 2).map((r) => r.id) } }, include: { ticket: true }, scoped: true });
  });

  it('istenmeyen kimlik sonuca yazılmaz; arada silinen kayıt atlanır', async () => {
    read.mockImplementationOnce(async () => [{ id: 'k1', n: 0 }, { id: 'yok', n: 0 }]);
    expect(await wideRead({ where: {}, select: { n: true, ticket: true } }, read, (x) => x)).toEqual([{ n: 1 }]);
  });
});
