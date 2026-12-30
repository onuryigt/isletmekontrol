/**
 * Salon krokisi tasarımcısının saf mantığı (POS-3): taslak, taşıma, boyut,
 * döndürme, çoğaltma, çakışma ve kayıt gövdesi. Izgara denetimi
 * `lib/posFloor.ts`'teki `layoutProblem` ile sunucuyla aynı kurallardadır.
 */
import {
  type AreaAdmin,
  FIXTURE_LABEL,
  type FixtureKind,
  footprint,
  freeSpot,
  GRID_MAX,
  layoutProblem,
  type LayoutFixture,
  type LayoutTable,
  overlaps,
} from '../../../lib/posFloor';
import { fixtureClash } from '../../../lib/posFloor';
import { t as translate } from '../../../i18n';

export type Rotation = 0 | 90 | 180 | 270;
export type Grid = { cols: number; rows: number };
/** Taslaktaki masa: `key` ekranda kimliktir (yeni masada `id` yoktur). */
export type DraftTable = LayoutTable & { key: string };
export interface Draft {
  tables: DraftTable[];
  fixtures: LayoutFixture[];
}
export type ItemKind = 'table' | 'fixture';
export type Sel = { kind: ItemKind; key: string };
type Box = { x: number; y: number; w: number; h: number };

/** Masa en çok 10×10 hücre (sunucudaki LayoutTableDto). */
export const TABLE_MAX_SIZE = 10;
export const SEATS_MAX = 40;
export const TABLE_NAME_MAX = 20;
export const FIXTURE_LABEL_MAX = 30;

/** Aksesuarın ilk boyutu. */
export const FIXTURE_SIZE: Record<FixtureKind, { w: number; h: number }> = {
  UMBRELLA: { w: 1, h: 1 },
  CASHIER: { w: 2, h: 1 },
  DOOR_OPEN: { w: 1, h: 1 },
  POOL: { w: 3, h: 2 },
  EXTINGUISHER: { w: 1, h: 1 },
  DOOR_CLOSED: { w: 1, h: 1 },
  PALLET: { w: 1, h: 1 },
  DIVIDER_H: { w: 3, h: 1 },
  DIVIDER_V: { w: 1, h: 3 },
  WC: { w: 1, h: 1 },
  BAR: { w: 3, h: 1 },
  KITCHEN: { w: 2, h: 2 },
  PLANT: { w: 1, h: 1 },
  STAIRS: { w: 1, h: 2 },
  WINDOW: { w: 2, h: 1 },
  LABEL: { w: 2, h: 1 },
};

const asRotation = (r: number): Rotation => (r === 90 || r === 180 || r === 270 ? r : 0);

export function draftOf(area: Pick<AreaAdmin, 'tables' | 'fixtures'>): Draft {
  return {
    tables: area.tables.map((t) => ({ id: t.id, key: t.id, name: t.name, shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: asRotation(t.rotation), seats: t.seats })),
    fixtures: area.fixtures.map((f) => ({ ...f, rotation: asRotation(f.rotation) })),
  };
}

/** PUT /pos/areas/:id/layout gövdesi. */
export function layoutBody(d: Draft, layoutVersion: number) {
  return {
    layoutVersion,
    tables: d.tables.map((t) => ({ ...(t.id ? { id: t.id } : {}), name: t.name.trim(), shape: t.shape, x: t.x, y: t.y, w: t.w, h: t.h, rotation: t.rotation, seats: t.seats })),
    fixtures: d.fixtures.map((f) => ({ id: f.id, kind: f.kind, x: f.x, y: f.y, w: f.w, h: f.h, rotation: f.rotation, ...(f.label?.trim() ? { label: f.label.trim() } : {}), ...(f.shape === 'ROUND' ? { shape: 'ROUND' as const } : {}) })),
  };
}

export const sameDraft = (a: Draft, b: Draft) => JSON.stringify(layoutBody(a, 0)) === JSON.stringify(layoutBody(b, 0));

export function getItem(d: Draft, sel: Sel | null): DraftTable | LayoutFixture | undefined {
  if (!sel) return undefined;
  return sel.kind === 'table' ? d.tables.find((t) => t.key === sel.key) : d.fixtures.find((f) => f.id === sel.key);
}

export function updateItem(d: Draft, sel: Sel, patch: Partial<DraftTable> & Partial<LayoutFixture>): Draft {
  if (sel.kind === 'table') return { ...d, tables: d.tables.map((t) => (t.key === sel.key ? ({ ...t, ...patch } as DraftTable) : t)) };
  return { ...d, fixtures: d.fixtures.map((f) => (f.id === sel.key ? ({ ...f, ...patch } as LayoutFixture) : f)) };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Öğeyi (kapladığı alan ızgarada kalacak biçimde) bir hücreye taşır. */
export function moveTo(d: Draft, sel: Sel, x: number, y: number, grid: Grid): Draft {
  const it = getItem(d, sel);
  if (!it) return d;
  const f = footprint(it);
  const nx = clamp(x, 0, Math.max(0, grid.cols - f.w));
  const ny = clamp(y, 0, Math.max(0, grid.rows - f.h));
  if (nx === it.x && ny === it.y) return d;
  return updateItem(d, sel, { x: nx, y: ny });
}

export function moveBy(d: Draft, sel: Sel, dx: number, dy: number, grid: Grid): Draft {
  const it = getItem(d, sel);
  return it ? moveTo(d, sel, it.x + dx, it.y + dy, grid) : d;
}

export const maxSize = (kind: ItemKind) => (kind === 'table' ? TABLE_MAX_SIZE : GRID_MAX);

/**
 * Görünen genişlik/yüksekliği değiştirir (döndürülmüş öğede w ile h yer
 * değiştirir). Izgaraya sığmayan büyütme yapılmaz.
 */
export function resizeBy(d: Draft, sel: Sel, dw: number, dh: number, grid: Grid): Draft {
  const it = getItem(d, sel);
  if (!it) return d;
  const f = footprint(it);
  const max = maxSize(sel.kind);
  const vw = clamp(f.w + dw, 1, Math.min(max, grid.cols - it.x));
  const vh = clamp(f.h + dh, 1, Math.min(max, grid.rows - it.y));
  if (vw === f.w && vh === f.h) return d;
  const turned = it.rotation === 90 || it.rotation === 270;
  return updateItem(d, sel, turned ? { w: vh, h: vw } : { w: vw, h: vh });
}

/** Ölçüyü (döndürülmemiş w/h) doğrudan ayarlar. */
export function setSize(d: Draft, sel: Sel, w: number, h: number): Draft {
  const max = maxSize(sel.kind);
  return updateItem(d, sel, { w: clamp(Math.round(w) || 1, 1, max), h: clamp(Math.round(h) || 1, 1, max) });
}

/** Döndürür; yeni alan ızgaradan taşarsa öğe sola/yukarı kaydırılır. */
export function rotateTo(d: Draft, sel: Sel, rotation: Rotation, grid: Grid): Draft {
  const it = getItem(d, sel);
  if (!it || it.rotation === rotation) return d;
  const next = updateItem(d, sel, { rotation });
  const f = footprint({ ...it, rotation });
  return updateItem(next, sel, { x: clamp(it.x, 0, Math.max(0, grid.cols - f.w)), y: clamp(it.y, 0, Math.max(0, grid.rows - f.h)) });
}

export function rotate(d: Draft, sel: Sel, grid: Grid): Draft {
  const it = getItem(d, sel);
  return it ? rotateTo(d, sel, (((it.rotation + 90) % 360) as Rotation), grid) : d;
}

export function removeItem(d: Draft, sel: Sel): Draft {
  return sel.kind === 'table' ? { ...d, tables: d.tables.filter((t) => t.key !== sel.key) } : { ...d, fixtures: d.fixtures.filter((f) => f.id !== sel.key) };
}

const fold = (s: string) => s.trim().toLocaleLowerCase('tr');

/** "Masa 7" gibi: önekte kalınan numaradan devam eder, kullanılan adı atlar. */
export function nextTableName(names: string[], prefix = 'Masa'): string { // i18n-ignore kaydedilen masa adı öneki (veri)
  const esc = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^${esc}\\s*(\\d+)$`, 'i');
  const used = new Set(names.map(fold));
  let n = Math.max(0, ...names.map((x) => Number(re.exec(x.trim())?.[1] ?? 0)));
  let name: string;
  do name = `${prefix} ${++n}`;
  while (used.has(fold(name)));
  return name;
}

let seq = 0;
/** Yeni öğe kimliği (aksesuar kimliği sunucuda en çok 40 karakter). */
export function newKey(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}${seq.toString(36)}`;
}

const boxesOf = (d: Draft, withFixtures: boolean): Box[] => [...d.tables.map(footprint), ...(withFixtures ? d.fixtures.map(footprint) : [])];

/**
 * Boş yer: önce aksesuarlardan da uzak; aksesuar için olmazsa yalnız
 * masalardan uzak. Masa aksesuarın altına düşmez (aksesuar–masa çakışması).
 */
function spotFor(d: Draft, grid: Grid, w: number, h: number, near?: { x: number; y: number }, kind: ItemKind = 'fixture'): Box | null {
  if (near) {
    const candidates = [
      { x: near.x, y: near.y },
      { x: near.x + 1, y: near.y },
      { x: near.x, y: near.y + 1 },
    ];
    for (const c of candidates) {
      const b = { x: c.x, y: c.y, w, h };
      if (b.x >= 0 && b.y >= 0 && b.x + w <= grid.cols && b.y + h <= grid.rows && !boxesOf(d, true).some((t) => overlaps(t, b))) return b;
    }
  }
  return freeSpot(grid, boxesOf(d, true), w, h) ?? (kind === 'fixture' ? freeSpot(grid, boxesOf(d, false), w, h) : null);
}

export function addTable(d: Draft, grid: Grid, opts: { seats?: number; prefix?: string } = {}): { draft: Draft; sel: Sel } | null {
  const spot = spotFor(d, grid, 1, 1, undefined, 'table');
  if (!spot) return null;
  const key = newKey('t');
  const t: DraftTable = { key, name: nextTableName(d.tables.map((x) => x.name), opts.prefix), shape: 'RECT', x: spot.x, y: spot.y, w: 1, h: 1, rotation: 0, seats: opts.seats ?? 4 };
  return { draft: { ...d, tables: [...d.tables, t] }, sel: { kind: 'table', key } };
}

/** Aksesuar ekler: `at` verilirse o hücreye (taşarsa içeri çekilir), yoksa ilk boş yere. */
export function addFixture(d: Draft, grid: Grid, kind: FixtureKind, at?: { x: number; y: number }): { draft: Draft; sel: Sel } | null {
  const size = FIXTURE_SIZE[kind];
  const w = Math.min(size.w, grid.cols);
  const h = Math.min(size.h, grid.rows);
  const spot = at ? { x: clamp(at.x, 0, grid.cols - w), y: clamp(at.y, 0, grid.rows - h), w, h } : spotFor(d, grid, w, h);
  if (!spot) return null;
  const id = newKey('f');
  const f: LayoutFixture = { id, kind, x: spot.x, y: spot.y, w, h, rotation: 0, ...(kind === 'LABEL' ? { label: translate('Yazı') } : {}) };
  return { draft: { ...d, fixtures: [...d.fixtures, f] }, sel: { kind: 'fixture', key: id } };
}

/** Çoğaltır: kopya yanındaki (ya da ilk) boş yere, masada yeni adla. */
export function duplicateItem(d: Draft, sel: Sel, grid: Grid): { draft: Draft; sel: Sel } | null {
  const it = getItem(d, sel);
  if (!it) return null;
  const f = footprint(it);
  const spot = spotFor(d, grid, f.w, f.h, { x: it.x + f.w, y: it.y }, sel.kind);
  if (!spot) return null;
  if (sel.kind === 'table') {
    const src = it as DraftTable;
    const key = newKey('t');
    const prefix = /^(.*?)\s*\d+$/.exec(src.name.trim())?.[1] || 'Masa'; // i18n-ignore kaydedilen masa adı öneki (veri)
    const copy: DraftTable = { ...src, id: undefined, key, x: spot.x, y: spot.y, name: nextTableName(d.tables.map((x) => x.name), prefix) };
    delete copy.id;
    return { draft: { ...d, tables: [...d.tables, copy] }, sel: { kind: 'table', key } };
  }
  const id = newKey('f');
  return { draft: { ...d, fixtures: [...d.fixtures, { ...(it as LayoutFixture), id, x: spot.x, y: spot.y }] }, sel: { kind: 'fixture', key: id } };
}

/** Kırmızı gösterilecek öğeler: ızgaradan taşan ya da başka masayla çakışan masa, taşan aksesuar, aynı adlı masalar. */
export function conflictKeys(d: Draft, grid: Grid): Set<string> {
  const out = new Set<string>();
  const outside = (b: Box) => b.x < 0 || b.y < 0 || b.x + b.w > grid.cols || b.y + b.h > grid.rows;
  const boxes = d.tables.map((t) => ({ key: t.key, f: footprint(t), name: fold(t.name) }));
  boxes.forEach((a, i) => {
    if (outside(a.f) || !a.name) out.add(a.key);
    for (let j = i + 1; j < boxes.length; j++) {
      const b = boxes[j];
      if (overlaps(a.f, b.f) || (a.name && a.name === b.name)) {
        out.add(a.key);
        out.add(b.key);
      }
    }
  });
  for (const f of d.fixtures) if (outside(footprint(f))) out.add(f.id);
  // C·P3-04: masanın üstüne binen aksesuar ve altında kalan masa.
  for (const f of d.fixtures) {
    const fb = footprint(f);
    for (const b of boxes) {
      if (overlaps(fb, b.f)) {
        out.add(f.id);
        out.add(b.key);
      }
    }
  }
  return out;
}

export const draftProblem = (d: Draft, grid: Grid) => layoutProblem(grid, d.tables, d.fixtures) ?? fixtureClash(d.tables, d.fixtures);

/** İşaretçinin üstünde olduğu hücre (ızgara içine sıkıştırılmış). */
export function cellAt(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }, grid: Grid) {
  const cw = rect.width / grid.cols || 1;
  const ch = rect.height / grid.rows || 1;
  return { x: clamp(Math.floor((clientX - rect.left) / cw), 0, grid.cols - 1), y: clamp(Math.floor((clientY - rect.top) / ch), 0, grid.rows - 1) };
}

/** Sürüklemede işaretçinin kaç hücre kaydığı (yarım hücrede yapışır). */
export function cellDelta(dxPx: number, dyPx: number, rect: { width: number; height: number }, grid: Grid) {
  const cw = rect.width / grid.cols || 1;
  const ch = rect.height / grid.rows || 1;
  return { dx: Math.round(dxPx / cw) || 0, dy: Math.round(dyPx / ch) || 0 };
}

export const fixtureName = (f: Pick<LayoutFixture, 'kind' | 'label'>) => (f.kind === 'LABEL' && f.label?.trim() ? f.label.trim() : translate(FIXTURE_LABEL[f.kind]));

/** Ekran okuyucu adı: "Masa 3, 2. sütun 1. satır, 4 sandalye". */
export function itemLabel(it: DraftTable | LayoutFixture, kind: ItemKind, openTickets = 0): string {
  const f = footprint(it);
  const where = translate('{sutun}. sütun {satir}. satır', { sutun: it.x + 1, satir: it.y + 1 });
  const size = f.w > 1 || f.h > 1 ? translate(', {en}×{boy} hücre', { en: f.w, boy: f.h }) : '';
  const turned = it.rotation ? translate(', {derece}° döndürülmüş', { derece: it.rotation }) : '';
  if (kind === 'table') {
    const t = it as DraftTable;
    const open = openTickets ? translate(', {adisyon} açık adisyon', { adisyon: openTickets }) : '';
    return `${t.name.trim() || translate('Adsız masa')}, ${where}, ${translate('{sandalye} sandalye', { sandalye: t.seats })}${size}${turned}${open}`;
  }
  const x = it as LayoutFixture;
  const name = x.kind === 'LABEL' ? translate('Yazı: {yazi}', { yazi: x.label?.trim() || translate('boş') }) : translate(FIXTURE_LABEL[x.kind]);
  return `${name}, ${where}${size}${turned}`;
}

/** Izgara küçültülürken taşan öğe: hata metni ya da null. */
export const gridProblem = (grid: Grid, d: Draft) => layoutProblem(grid, d.tables, d.fixtures);
