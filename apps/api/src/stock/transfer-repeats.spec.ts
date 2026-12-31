import { type ReceivedLine, type RouteTotal, transferRepeats as repeatsOf } from './transfer-repeats';

let n = 0;
const l = (over: Partial<ReceivedLine> = {}): ReceivedLine => ({ transferId: `t${++n}`, day: `2027-01-${String((n % 28) + 1).padStart(2, '0')}`, productId: 'domates', sourceWarehouseId: 'merkez', sourceBranchId: 'merkez-sube', targetBranchId: 'kadikoy', sent: 10, short: 0, damaged: 0, loss: 0, ...over });

/** Sunucuda veritabanının saydığı toplamlar, aynı satırlardan. */
function transferRepeats(lines: ReceivedLine[], shown: (l: ReceivedLine) => boolean = () => true) {
  const of = new Map<string, RouteTotal & { all: Set<string>; some: Set<string> }>();
  for (const x of lines) {
    const key = `${x.productId}|${x.sourceWarehouseId}|${x.targetBranchId}`;
    const r = of.get(key) ?? { productId: x.productId, sourceWarehouseId: x.sourceWarehouseId, sourceBranchId: x.sourceBranchId, targetBranchId: x.targetBranchId, shipments: 0, shownShipments: 0, shownSent: 0, all: new Set<string>(), some: new Set<string>() };
    r.all.add(x.transferId);
    if (shown(x)) { r.some.add(x.transferId); r.shownSent += x.sent; }
    of.set(key, Object.assign(r, { shipments: r.all.size, shownShipments: r.some.size }));
  }
  return repeatsOf(lines.filter((x) => x.short > 0 || x.damaged > 0), [...of.values()], shown);
}

describe('sevkiyatta tekrar eden eksik', () => {
  it('en az iki sevkiyatta eksik ya da hasarlı gelen yönü sayar; tek sefer sorun değildir', () => {
    expect(transferRepeats([l({ short: 1 }), l(), l()])).toEqual([]);
    const [r] = transferRepeats([l({ day: '2027-01-01', short: 1, loss: 500 }), l(), l({ day: '2027-01-09', transferId: 'son', damaged: 0.5, loss: 250 })]);
    expect(r).toMatchObject({ shipments: 3, badShipments: 2, shortShipments: 1, damagedShipments: 1, sent: 30, short: 1, damaged: 0.5, loss: 750, lastDay: '2027-01-09', lastTransferId: 'son', origin: null });
  });

  it('aynı sevkiyattaki iki parti tek sevkiyattır', () => {
    expect(transferRepeats([l({ transferId: 'a', short: 1 }), l({ transferId: 'a', short: 2 })])).toEqual([]);
  });

  it('öteki şubelere de eksik gidiyorsa sorun gönderende, tam gidiyorsa yoldadır; kanıt azsa söylenmez', () => {
    const own = [l({ short: 1 }), l({ short: 1 })];
    const moda = (short: number) => l({ targetBranchId: 'moda', short });
    const originOf = (rest: ReceivedLine[]) => transferRepeats([...own, ...rest]).find((r) => r.targetBranchId === 'kadikoy')!.origin;
    expect(originOf([moda(0), moda(0)])).toBe('ROUTE');
    expect(originOf([moda(1), moda(0)])).toBe('SOURCE');
    expect(originOf([moda(0)])).toBeNull();
    expect(originOf([moda(1), moda(0), moda(0), moda(0)])).toBeNull();
    // Başka deponun ya da ürünün sevkiyatı kıyasa girmez.
    expect(originOf([l({ sourceWarehouseId: 'imalat' }), l({ productId: 'biber' }), l({ sourceWarehouseId: 'imalat' })])).toBeNull();
  });

  it('süzgeç dışındaki yön listelenmez ama kıyasa girer; fiyatı bilinmeyen kayıp toplanmaz', () => {
    const rows = [l({ short: 1, loss: null }), l({ short: 1 }), l({ targetBranchId: 'moda', short: 1 }), l({ targetBranchId: 'moda', short: 1 })];
    const out = transferRepeats(rows, (x) => x.targetBranchId === 'kadikoy');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ origin: 'SOURCE', loss: null, others: { shipments: 2, badShipments: 2 } });
  });

  it('şube içi aktarım kıyasa girmez; depo süzgecinde öteki deponun sorunu sayılmaz', () => {
    const own = [l({ short: 1 }), l({ short: 1 })];
    const inside = () => l({ targetBranchId: 'merkez-sube', short: 1 });
    expect(transferRepeats([...own, inside(), inside()]).find((r) => r.targetBranchId === 'kadikoy')).toMatchObject({ origin: null, others: { shipments: 0, badShipments: 0 } });
    const bar = l({ transferId: 'bar', short: 1 });
    expect(transferRepeats([...own, bar], (x) => x.transferId === 'bar')).toEqual([]);
    expect(transferRepeats([...own, bar], (x) => x.transferId !== 'bar')).toEqual([expect.objectContaining({ shipments: 2, badShipments: 2 })]);
  });
});
