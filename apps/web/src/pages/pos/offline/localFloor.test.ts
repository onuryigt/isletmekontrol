import { describe, expect, it } from 'vitest';

import type { FloorView } from '../../../lib/posFloor';
import { withLocalTickets } from './localFloor';
import type { OutboxEntry } from './outbox';

const entry = (over: Partial<OutboxEntry>) => ({ opId: `${over.kind}-${over.ticketId}`, membershipId: 'm1', staffName: 'Ayşe', createdAt: '2026-12-23T09:00:00.000Z', ...over }) as OutboxEntry;
const open = (ticketId: string, tableId?: string) => entry({ kind: 'OPEN', ticketId, open: { tempNumber: 1, tableId } as OutboxEntry['open'] });
const pay = (ticketId: string, closes: boolean) => entry({ kind: 'COMMAND', ticketId, closes, cmd: { type: 'PAY', paymentMethodId: 'n', amount: 1000 } as OutboxEntry['cmd'] });
const floor = { quickTickets: [], areas: [{ id: 'a', tables: [{ id: 'm1', state: 'EMPTY', tickets: [], minutesOpen: null }] }] } as unknown as FloorView;

describe('masa planında kuyruktaki adisyonlar', () => {
  it('çevrimdışı açılıp ödenen satış listeye geri dönmez, masası boş kalır', () => {
    const view = withLocalTickets(floor, [open('h1'), pay('h1', true), open('h2', 'm1'), pay('h2', true)])!;
    expect(view.quickTickets).toEqual([]);
    expect(view.areas[0].tables[0]).toMatchObject({ state: 'EMPTY', tickets: [] });
  });

  it('ödenmemiş ya da kısmi ödenmiş çevrimdışı satış listede kalır', () => {
    const view = withLocalTickets(floor, [open('h1'), open('h2'), pay('h2', false)])!;
    expect(view.quickTickets.map((t) => t.id)).toEqual(['h1', 'h2']);
  });
});

const copy = (id: string, tableId: string | null = null) => ({
  id, tableId, label: id, version: 1, total: 1000, lockedBy: null,
  lines: [{ id: 'line', name: 'Çay', quantity: 1, note: null }],
});

it('ana kasanın geciken kopyası, cihazda kapanan masayı ve hızlı satışı geri getirmez', () => {
  const old = withLocalTickets(floor, [], [copy('masa', 'm1'), copy('hizli')]);
  const view = withLocalTickets(old, [pay('masa', true), pay('hizli', true)], [copy('masa', 'm1'), copy('hizli')])!;
  expect(view.areas[0].tables[0]).toMatchObject({ state: 'EMPTY', tickets: [], minutesOpen: null });
  expect(view.quickTickets).toEqual([]);
});

it('aynı masada kapanan adisyon gizlenir, kısmi ödeme ve yerel açılış korunur', () => {
  const view = withLocalTickets(floor, [pay('bitti', true), pay('kalan', false), open('yeni')], [
    copy('bitti', 'm1'), { ...copy('kalan', 'm1'), total: 2000 }, copy('yeni'),
  ])!;
  expect(view.areas[0].tables[0].tickets.map(t => t.id)).toEqual(['kalan']);
  expect(view.areas[0].tables[0].state).toBe('OPEN');
  expect(view.quickTickets).toHaveLength(1);
  expect(view.quickTickets[0].waiterMembershipId).toBe('m1');
});

it('ödeme eşitlenip kuyruk boşaldığında eski ana kasa ve salon kopyası kapalı hesabı geri getirmez', () => {
  const hub = [copy('masa', 'm1'), copy('hizli'), copy('diger')];
  const old = withLocalTickets(floor, [], hub);
  const paid = (id: string) => id === 'diger' ? undefined : { status: 'PAID' as const, version: 3 };
  const view = withLocalTickets(old, [], hub, paid)!;
  expect(view.areas[0].tables[0]).toMatchObject({ state: 'EMPTY', tickets: [] });
  expect(view.quickTickets.map(t => t.id)).toEqual(['diger']);
});

it('eski kapanış daha yeni sunucu planındaki açık adisyonu gizlemez', () => {
  const hub = [copy('yeni'), copy('eski'), copy('kismi')];
  const plan = withLocalTickets(floor, [], hub)!;
  plan.quickTickets = plan.quickTickets.map(t => ({ ...t, fromHub: false, version: t.id === 'yeni' ? 4 : 2 }));
  const view = withLocalTickets(plan, [], hub, id => ({
    status: id === 'kismi' ? 'OPEN' : 'PAID', version: 3,
  }))!;
  expect(view.quickTickets.map(t => t.id)).toEqual(['yeni', 'kismi']);
});

it('salon boşsa bile gecikmiş kopyadaki kapanmış adisyonu eklemez', () => {
  const view = withLocalTickets(floor, [], [copy('bitti')], () => ({ status: 'PAID', version: 2 }))!;
  expect(view.quickTickets).toEqual([]);
});

describe('sunucuda hâlâ açık olan ödeme çakışması', () => {
  const rejected = { ...pay('masa', true), state: 'conflict' as const };
  const plan = withLocalTickets(floor, [], [{ ...copy('masa', 'm1'), total: 8000 }])!;
  it('80 liralık masa 20 liralık ödeme reddedilince boş görünmez', () => {
    const view = withLocalTickets(plan, [{ ...rejected, cmd: { ...rejected.cmd!, amount: 2000 } as OutboxEntry['cmd'] }])!;
    expect(view.areas[0].tables[0]).toMatchObject({ state: 'OPEN', tickets: [{ id: 'masa', total: 8000, paymentConflict: true }] });
    expect(plan.areas[0].tables[0].tickets[0]).not.toHaveProperty('paymentConflict');
  });
  it('ana kasa kopyası ve yerel hızlı satış işaretlenir, diğer adisyona taşmaz', () => {
    const view = withLocalTickets(floor, [rejected, open('h'), { ...pay('h', false), state: 'conflict' }], [copy('masa', 'm1'), copy('b', 'm1')])!;
    expect(view.quickTickets[0]).toMatchObject({ id: 'h', paymentConflict: true });
    const [first, second] = view.areas[0].tables[0].tickets;
    expect(first).toMatchObject({ paymentConflict: true });
    expect(second).not.toHaveProperty('paymentConflict');
  });
  it('kesinleşmiş kapanışı geri açmaz, yeniden kuyruğa alınan kapanış da gizlenir', () => {
    expect(withLocalTickets(plan, [rejected], [], () => ({ status: 'PAID', version: 9 }))!.areas[0].tables[0].tickets).toEqual([]);
    expect(withLocalTickets(plan, [{ ...rejected, state: 'queued' }])!.areas[0].tables[0].tickets).toEqual([]);
  });
});

describe('ana kasadan öğrenilen yeniden açılış', () => {
  const paid = () => ({ status: 'PAID' as const, version: 3 });
  const stale = { ...copy('m', 'm1'), version: 10 };
  const newer = { ...stale, serverVersion: 4, total: 3000 };
  it('kuyrukla büyüyen sürüm kapanışı geçemez', () => {
    const old = withLocalTickets(floor, [], [stale])!;
    old.areas[0].tables[0].tickets[0].version = 10;
    expect(withLocalTickets(old, [], [stale], paid)!.areas[0].tables[0].state).toBe('EMPTY');
  });
  it('sunucudaki daha yeni açılış eski salon satırını değiştirir', () => {
    const old = withLocalTickets(floor, [], [stale])!;
    for (const plan of [floor, old]) {
      const view = withLocalTickets(plan, [], [newer], paid)!;
      expect(view.areas[0].tables[0]).toMatchObject({ state: 'OPEN', tickets: [{ id: 'm', total: 3000 }] });
    }
  });
  it('eski, kesirli ve yayın sürümünü aşan bilgi kapanışı geçemez', () => {
    for (const serverVersion of [2, 3, 3.5, 11]) {
      const h = { ...newer, serverVersion };
      expect(withLocalTickets(floor, [], [h], paid)!.areas[0].tables[0].state).toBe('EMPTY');
    }
  });
  it('birleştirme geri alınırsa açık masayı gösterir, iptali geri almaz', () => {
    for (const status of ['MERGED', 'CANCELLED'] as const) {
      const view = withLocalTickets(floor, [], [newer], () => ({ status, version: 3 }))!;
      expect(view.areas[0].tables[0].state).toBe(status === 'MERGED' ? 'OPEN' : 'EMPTY');
    }
  });
  it('bekleyen tam ödeme yeni yayından önce gelir', () => {
    expect(withLocalTickets(floor, [pay('m', true)], [newer], paid)!.areas[0].tables[0].state).toBe('EMPTY');
  });
});

describe('kesintide masa taşıma', () => {
  const salon = { ...floor, areas: ['m1', 'm2', 'm3'].map(id => ({
    ...floor.areas[0], id, tables: [{ ...floor.areas[0].tables[0], id }],
  })) };
  const move = (fromTableId: string | null, tableId: string) => entry({
    kind: 'COMMAND', ticketId: 'a', offline: true, state: 'queued', cmd: { type: 'MOVE_TABLE', fromTableId, tableId },
  });
  function locations(entries: OutboxEntry[]) {
    const view = withLocalTickets(salon, entries)!;
    return [view.quickTickets, ...view.areas.map(a => a.tables[0].tickets)].map(rows => rows.map(t => [t.id, t.tableId]));
  }

  it('hızlı satış ve art arda taşıma tek adisyon gösterir, kapandıktan sonra geri gelmez', () => {
    const pending = [open('a'), move(null, 'm1'), move('m1', 'm2'), move('m2', 'm3')];
    expect(locations(pending)).toEqual([[], [], [], [['a', 'm3']]]);
    expect(locations([...pending, pay('a', true)])).toEqual([[], [], [], []]);
    expect(salon.areas[2].tables[0].tickets).toHaveLength(0);
    expect(withLocalTickets(salon, pending)!.areas[2].tables[0].tickets[0]).toMatchObject({ hidden: true, amountUnknown: true });
  });

  it('erişim kısıtlı hızlı satışı tutarı bilinmeyen adisyona dönüştürmez', () => {
    const quick = withLocalTickets(salon, [open('a')])!;
    const hidden = { ...quick.quickTickets[0], hidden: true };
    const view = withLocalTickets({ ...salon, quickTickets: [hidden] }, [move(null, 'm1')])!;
    expect(view.quickTickets).toEqual([hidden]);
    expect(view.areas[0].tables[0].tickets).toEqual([]);
  });

  it('aynı masadaki diğer adisyonları korur, boşalan masayı serbest bırakır', () => {
    const pending = [open('a', 'm1'), open('b', 'm1'), open('c', 'm2'), entry({ ticketId: 'a', cmd: { type: 'ADD_ITEM', menuItemId: 'cay' } }), move('m1', 'm2')];
    expect(locations(pending)).toEqual([[], [['b', 'm1']], [['c', 'm2'], ['a', 'm2']], []]);
    const view = withLocalTickets(salon, [...pending, pay('b', true)])!;
    expect(view.areas[0].tables[0]).toMatchObject({ state: 'EMPTY', tickets: [], minutesOpen: null });
    expect(view.areas[1].tables[0].state).toBe('OPEN');
  });

  it('yanlış kaynak, görünmeyen hedef ve çakışmada sonraki komut adisyonu kaybetmez', () => {
    for (const first of [move('m3', 'm2'), move('m1', 'yok'), { ...move('m1', 'm2'), state: 'conflict' as const }]) {
      expect(locations([open('a', 'm1'), first, move('m2', 'm3')])).toEqual([[], [['a', 'm1']], [], []]);
    }
  });
});

it('ana kasada kesintide açılan masanın süresi gerçek açılış saatinden sayılır; eski ana kasa saat bildirmezse şimdiden', () => {
  const openedAt = '2026-12-23T09:00:00.000Z';
  const view = withLocalTickets(floor, [], [{ ...copy('masa', 'm1'), openedAt }, copy('eski')])!;
  expect(view.areas[0].tables[0].tickets[0].openedAt).toBe(openedAt);
  expect(Date.now() - Date.parse(view.quickTickets[0].openedAt)).toBeLessThan(60_000);
});

it('kesintide açılan masa planda hesaplanan tutarla görünür; tutar kesin değilse eskisi gibi kalır', () => {
  const totals: Record<string, number | undefined> = { h1: 16_500, h2: undefined };
  const view = withLocalTickets(floor, [open('h1', 'm1'), open('h2')], [], undefined, id => totals[id])!;
  expect(view.areas[0].tables[0].tickets[0].total).toBe(16_500);
  expect(view.quickTickets[0].total).toBe(0);
});

it('açık masanın tutarı kesintideki değişiklikle güncellenir: ana kasanın yayını, yoksa cihazın kendi kuyruğu; gizli tutar gizli kalır', () => {
  const row = (id: string, over = {}) => ({ id, number: 1, version: 3, tableId: null, total: 1000, itemCount: 1, ...over });
  const plan = { ...floor, quickTickets: [row('yayin'), row('kuyruk'), row('gizli', { hidden: true, total: 0, itemCount: 0 }), row('yeni', { version: 9 }), row('ayni'), row('islendi')] } as unknown as FloorView;
  const hub = (id: string) => ({ ...copy(id), serverVersion: 3, version: 5, total: 2500, net: 2500, lines: [{ id: 'l', name: 'Çay', quantity: 3, note: null }] });
  const add = entry({ kind: 'COMMAND', ticketId: 'kuyruk', cmd: { type: 'ADD_ITEM', menuItemId: 'x' } as OutboxEntry['cmd'] });
  const view = withLocalTickets(plan, [add], [hub('yayin'), hub('gizli'), hub('yeni'), { ...hub('ayni'), version: 3, net: 9999 }, { ...hub('islendi'), serverVersion: 5 }], undefined, id => (id === 'kuyruk' ? 1800 : 7777))!;
  expect(view.quickTickets.map(t => [t.id, t.total, t.itemCount])).toEqual([['yayin', 2500, 3], ['kuyruk', 1800, 1], ['gizli', 0, 0], ['yeni', 1000, 1], ['ayni', 1000, 1], ['islendi', 2500, 3]]);
});

it('eldeki kopya planın gerisindeyken masa eski tutara düşmez; kopya güncelse kuyruktaki ekleme sayılır', () => {
  const row = (id: string, version: number) => ({ id, number: 1, version, tableId: null, total: 40_000, itemCount: 4 });
  const plan = { ...floor, quickTickets: [row('eski', 6), row('guncel', 6), row('bilinmiyor', 6)] } as unknown as FloorView;
  const add = (ticketId: string) => entry({ kind: 'COMMAND', ticketId, cmd: { type: 'ADD_ITEM', menuItemId: 'x' } as OutboxEntry['cmd'] });
  const known = (id: string) => (id === 'bilinmiyor' ? undefined : { id, status: 'OPEN', version: id === 'eski' ? 3 : 6 }) as never;
  const eskiYayin = { ...copy('bilinmiyor'), serverVersion: 3, version: 4 };
  const view = withLocalTickets(plan, ['eski', 'guncel', 'bilinmiyor'].map(add), [eskiYayin], known, id => (id === 'guncel' ? 42_000 : 12_000))!;
  expect(view.quickTickets.map(t => [t.id, t.total])).toEqual([['eski', 40_000], ['guncel', 42_000], ['bilinmiyor', 40_000]]);
});
