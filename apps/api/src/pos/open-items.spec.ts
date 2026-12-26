import { openItems } from './open-items';

describe('openItems', () => {
  const all = Array.from({ length: 1_800 }, (_, i) => ({ id: String(i).padStart(5, '0'), prices: i % 3 ? [] : [{ available: i >= 1_500 }] }));
  const open = all.filter((r) => !r.prices.some((p) => !p.available)).map((r) => r.id);
  const reader = (rows = all) => jest.fn(async (after: string | undefined, take: number) => rows.filter((r) => !after || r.id > after).slice(0, take));

  it('kapalı ürünü atlar; sayfalar birleşince eksik ve yineleme olmaz', async () => {
    const seen: string[] = [];
    for (let after: string | undefined; ;) {
      const page = await openItems(reader(), after, 201);
      seen.push(...page.slice(0, 200).map((r) => r.id));
      if (page.length <= 200) break;
      after = page[199].id;
    }
    expect(seen).toEqual(open);
  });

  it('bütün ürünler kapalıysa sona kadar okur ve boş döner', async () => {
    const read = reader(all.map((r) => ({ ...r, prices: [{ available: false }] })));
    await expect(openItems(read, undefined, 51)).resolves.toEqual([]);
    expect(read).toHaveBeenCalledTimes(4);
  });
});
