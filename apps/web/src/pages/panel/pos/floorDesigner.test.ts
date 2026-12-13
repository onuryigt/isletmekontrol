import { describe, expect, it } from 'vitest';

import { DEFAULT_SETTINGS } from '../../../lib/posFloor';
import {
  addFixture,
  addTable,
  cellAt,
  cellDelta,
  conflictKeys,
  type Draft,
  draftOf,
  duplicateItem,
  itemLabel,
  layoutBody,
  moveBy,
  nextTableName,
  resizeBy,
  rotate,
  sameDraft,
} from './floorDesigner';
import { colorRulesProblem, dropKey, effectiveOf, rulesText, setKey, valueText } from './settingsLayers';

const grid = { cols: 5, rows: 4 };
const area = {
  tables: [
    { id: 't1', name: 'Masa 1', shape: 'RECT' as const, x: 0, y: 0, w: 1, h: 1, rotation: 0 as const, seats: 4, openTickets: 0 },
    { id: 't2', name: 'Masa 2', shape: 'ROUND' as const, x: 2, y: 0, w: 2, h: 1, rotation: 0 as const, seats: 2, openTickets: 1 },
  ],
  fixtures: [{ id: 'f1', kind: 'BAR' as const, x: 0, y: 3, w: 3, h: 1, rotation: 0 as const }],
};

describe('kroki tasarımcısı (saf)', () => {
  it('taslak ve kayıt gövdesi: yeni masada kimlik yok, aksesuarın boş yazısı gönderilmez', () => {
    const d = draftOf(area);
    const r = addTable(d, grid)!;
    const body = layoutBody(r.draft, 7);
    expect(body.layoutVersion).toBe(7);
    expect(body.tables[2]).toEqual({ name: 'Masa 3', shape: 'RECT', x: 1, y: 0, w: 1, h: 1, rotation: 0, seats: 4 });
    expect(body.tables[0]).toMatchObject({ id: 't1' });
    expect(body.fixtures).toEqual([{ id: 'f1', kind: 'BAR', x: 0, y: 3, w: 3, h: 1, rotation: 0 }]);
    expect(sameDraft(d, draftOf(area))).toBe(true);
    expect(sameDraft(d, r.draft)).toBe(false);
  });

  it('taşıma ızgarada kalır; boyut döndürülmüş öğede görünen ölçüye göre değişir', () => {
    const d = draftOf(area);
    const t2 = { kind: 'table' as const, key: 't2' };
    expect(moveBy(d, t2, 5, 0, grid).tables[1]).toMatchObject({ x: 3, y: 0 });
    expect(moveBy(d, t2, -9, 9, grid).tables[1]).toMatchObject({ x: 0, y: 3 });
    const turned = rotate(d, t2, grid);
    expect(turned.tables[1]).toMatchObject({ rotation: 90, w: 2, h: 1 });
    // Görünen genişlik 1 → 2: döndürülmüşte h büyür.
    expect(resizeBy(turned, t2, 1, 0, grid).tables[1]).toMatchObject({ w: 2, h: 2 });
    // Sağ kenarda döndürülünce içeri çekilir.
    const atEdge = moveBy(d, { kind: 'table', key: 't1' }, 4, 0, grid);
    const wide = resizeBy(moveBy(atEdge, { kind: 'table', key: 't1' }, -1, 0, grid), { kind: 'table', key: 't1' }, 0, 1, grid);
    expect(wide.tables[0]).toMatchObject({ x: 3, w: 1, h: 2 });
  });

  it('çakışma ve ad tekrarı işaretlenir', () => {
    const d = draftOf(area);
    const hit = moveBy(d, { kind: 'table', key: 't1' }, 2, 0, grid);
    expect([...conflictKeys(hit, grid)].sort()).toEqual(['t1', 't2']);
    const dup: Draft = { ...d, tables: d.tables.map((t) => ({ ...t, name: 'Masa 1' })) };
    expect(conflictKeys(dup, grid).size).toBe(2);
    expect(conflictKeys(d, grid).size).toBe(0);
  });

  it('çoğaltma yanına ve yeni adla; aksesuar ilk boş yere ya da verilen hücreye', () => {
    const d = draftOf(area);
    const c = duplicateItem(d, { kind: 'table', key: 't1' }, grid)!;
    expect(c.draft.tables[2]).toMatchObject({ name: 'Masa 3', x: 1, y: 0 });
    expect(c.draft.tables[2].id).toBeUndefined();
    const f = addFixture(d, grid, 'PLANT')!;
    expect(f.draft.fixtures[1]).toMatchObject({ kind: 'PLANT', x: 1, y: 0, w: 1, h: 1 });
    const at = addFixture(d, grid, 'DIVIDER_H', { x: 4, y: 2 })!;
    expect(at.draft.fixtures[1]).toMatchObject({ x: 2, y: 2, w: 3 });
    expect(at.draft.fixtures[1].id.length).toBeLessThanOrEqual(40);
  });

  it('ad, hücre ve ekran okuyucu adı', () => {
    expect(nextTableName(['Masa 1', 'Masa 4', 'Bahçe 9'])).toBe('Masa 5');
    expect(nextTableName(['B1', 'B 2'], 'B')).toBe('B 3');
    expect(cellAt(130, 70, { left: 0, top: 0, width: 500, height: 400 }, grid)).toEqual({ x: 1, y: 0 });
    expect(cellDelta(160, -40, { width: 500, height: 400 }, grid)).toEqual({ dx: 2, dy: 0 });
    const d = draftOf(area);
    expect(itemLabel(d.tables[0], 'table')).toBe('Masa 1, 1. sütun 1. satır, 4 sandalye');
    expect(itemLabel(d.tables[1], 'table', 1)).toBe('Masa 2, 3. sütun 1. satır, 2 sandalye, 2×1 hücre, 1 açık adisyon');
  });
});

describe('ayar katmanları (saf)', () => {
  it('üstle aynı değer saklanmaz; bırakınca anahtar silinir', () => {
    const inherited = effectiveOf(DEFAULT_SETTINGS, { autoLockSec: 60 });
    expect(setKey({}, 'autoLockSec', 60, inherited)).toEqual({});
    expect(setKey({}, 'autoLockSec', 30, inherited)).toEqual({ autoLockSec: 30 });
    expect(dropKey({ autoLockSec: 30, multiTicket: true }, 'autoLockSec')).toEqual({ multiTicket: true });
  });

  it('tutarlılık kuralları sunucuyla aynı', () => {
    const v = effectiveOf(DEFAULT_SETTINGS, { tableSales: false }, { quickSales: false });
    expect(v.quickSales).toBe(true);
    expect(v.startPage).toBe('QUICK');
    expect(effectiveOf(DEFAULT_SETTINGS, { guestCountRequired: true, askGuestCount: false }).askGuestCount).toBe(true);
  });

  it('renk kuralları ve okunur değerler', () => {
    expect(colorRulesProblem([{ minutes: 30, color: '#E6A700' }, { minutes: 30, color: '#D14343' }])).toMatch(/iki renk/);
    expect(colorRulesProblem([{ minutes: 2000, color: '#E6A700' }])).toMatch(/1440/);
    expect(colorRulesProblem(DEFAULT_SETTINGS.colorRules)).toBeNull();
    expect(rulesText(DEFAULT_SETTINGS.colorRules)).toBe('60 dk sarı, 120 dk kırmızı');
    expect(valueText('autoLockSec', 90)).toBe('1 dk 30 sn');
    expect(valueText('startPage', 'QUICK')).toBe('Hızlı satış');
    expect(valueText('multiTicket', false)).toBe('Kapalı');
  });
});
