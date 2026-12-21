/**
 * POS-3 geriye dönük düzeltmeler, panel (Kardo çizelgesi §2.5): masa listesi
 * ve sıralama, arşivli masa geri alma (409 nedeni), "Bölümler (n)", salon turu
 * (D3-1, D3-5); kroki boyut tutamağı, aksesuar şekli ve aksesuar–masa
 * çakışması, boş ızgara (D3-2, C·P3-04); özel renk (D3-3); renk tabanı
 * (D3-13); yazdırma ayarları (D3-6); tükenen ürünler sayfası (D3-8).
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { type AreaAdmin, DEFAULT_SETTINGS, type FloorPlanAdmin, type PosSettingsAdmin } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { parseHex } from './ColorRulesEditor';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const AREA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PATH = '/panel/satis-ekrani/salon';

beforeAll(() => {
  if (!('PointerEvent' in window)) {
    class PE extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? 'mouse';
      }
    }
    (window as unknown as { PointerEvent: typeof PE }).PointerEvent = PE;
  }
});

function posAccess(): MyAccess {
  const a = ownerAccess();
  return { ...a, permissions: { ...a.permissions, POS_MANAGE: 'ACCOUNT', POS_SELL: 'ACCOUNT' }, modules: { POS: true } } as MyAccess;
}

const area = (over: Partial<AreaAdmin> = {}): AreaAdmin => ({
  id: AREA,
  name: 'Salon',
  sortOrder: 0,
  gridCols: 10,
  gridRows: 5,
  showPlan: true,
  colorRules: null,
  colorBase: null,
  fixtures: [],
  layoutVersion: 1,
  archived: false,
  updatedByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-12T09:00:00.000Z',
  tables: [
    { id: 't1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4, openTickets: 0, dirty: false },
    { id: 't2', name: 'Masa 2', shape: 'RECT', x: 2, y: 0, w: 1, h: 1, rotation: 0, seats: 2, openTickets: 2, dirty: false },
    { id: 't3', name: 'Masa 3', shape: 'ROUND', x: 4, y: 0, w: 1, h: 1, rotation: 0, seats: 6, openTickets: 0, dirty: true },
  ],
  archivedTables: [{ id: 't9', name: 'Masa 9', seats: 4, archivedAt: '2026-12-10T09:00:00.000Z' }],
  ...over,
});

const plan = (areas: AreaAdmin[] = [area()]): FloorPlanAdmin => ({ branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }, defaultColorRules: DEFAULT_SETTINGS.colorRules, defaultColorBase: 'LAST_ORDER', areas });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/floor-plan': plan(),
  ...extra,
});

async function openGrid() {
  const grid = await screen.findByRole('grid', { name: /Salon krokisi/ });
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 250, right: 500, bottom: 250, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return grid;
}
const cellNamed = (grid: HTMLElement, name: RegExp) => within(grid).getByRole('gridcell', { name });
const saveButton = () => screen.getByRole('button', { name: 'Kaydet' });

describe('salon: masa listesi, sayaç ve rehber (D3-1, D3-5)', () => {
  it('"Bölümler (n)" ve "Masalar (n)": ad, durum (Boş/Dolu/Temizlenecek), sandalye', async () => {
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/floor-plan': plan([area(), area({ id: 'a2', name: 'Bahçe', tables: [], archivedTables: [] }), area({ id: 'a3', name: 'Eski', archived: true, tables: [] })]) }) });
    expect(await screen.findByRole('heading', { name: 'Bölümler (2)' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Salon masaları' });
    expect(screen.getByText('Masalar (3)')).toBeInTheDocument();
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['1. Masa 1, Boş, 4 sandalye', '2. Masa 2, Dolu · 2 adisyon, 2 sandalye', '3. Masa 3, Temizlenecek, 6 sandalye']);
  });

  it('klavyeyle masa sırası değişir: PUT /pos/areas/:id/tables/order', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PUT /pos/areas/${AREA}/tables/order`]: { ok: true } }) });
    const list = await screen.findByRole('list', { name: 'Salon masaları' });
    act(() => within(list).getByRole('button', { name: 'Masa 3: sırasını değiştir' }).focus());
    await user.keyboard(' {ArrowUp}{ArrowUp} ');
    await waitFor(() => expect(api.find('PUT', `/pos/areas/${AREA}/tables/order`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/areas/${AREA}/tables/order`)[0].body).toEqual({ ids: ['t3', 't1', 't2'] });
  });

  it('arşivli masalar listelenir; geri alma 409 ise nedeni gösterilir, olursa PATCH gider', async () => {
    const user = userEvent.setup();
    let clash = true;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'PATCH /pos/tables/t9': () => (clash ? reply(409, { statusCode: 409, code: 'POS_TABLE_NAME_TAKEN', message: 'Şubede "Masa 9" adlı etkin bir masa var. Önce o masanın adını değiştirin.' }) : area()),
      }),
    });
    await user.click(await screen.findByLabelText('Arşivdeki masalar (1)'));
    await user.click(screen.getByRole('button', { name: 'Masa 9 masasını arşivden geri al' }));
    expect(await screen.findByText(/Şubede "Masa 9" adlı etkin bir masa var/)).toBeInTheDocument();
    clash = false;
    await user.click(screen.getByRole('button', { name: 'Masa 9 masasını arşivden geri al' }));
    await waitFor(() => expect(api.find('PATCH', '/pos/tables/t9')).toHaveLength(2));
    expect(api.find('PATCH', '/pos/tables/t9')[1].body).toEqual({ archived: false });
  });

  it('rehber turu üç adımı sırayla gösterir: bölüm ekle → masa ekle → kroki kaydet', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    await openGrid();
    await user.click(screen.getByRole('button', { name: 'Rehber · 3 adım' }));
    const balloon = await screen.findByRole('dialog', { name: '1. Bölüm ekleyin' });
    expect(within(balloon).getByText('Salon ve masalar · Adım 1 / 3')).toBeInTheDocument();
    await user.click(within(balloon).getByRole('button', { name: 'İleri' }));
    expect(await screen.findByRole('dialog', { name: '2. Masa ekleyin' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'İleri' }));
    const last = await screen.findByRole('dialog', { name: '3. Krokiyi kaydedin' });
    expect(within(last).getByText('Salon ve masalar · Adım 3 / 3')).toBeInTheDocument();
    await user.click(within(last).getByRole('button', { name: 'Bitir' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '3. Krokiyi kaydedin' })).not.toBeInTheDocument());
    // Hedefler sayfada var.
    expect(document.querySelector('[data-tour="salon-add-area"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="salon-add-table"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="salon-save"]')).not.toBeNull();
  });
});

describe('kroki: boyut tutamağı, aksesuar şekli ve çakışma (D3-2, C·P3-04)', () => {
  it('tutamakla sürükleyince boyut değişir; klavyeyle (Shift+ok) boyutlandırma da çalışır', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    const grid = await openGrid();
    const m1 = cellNamed(grid, /^Masa 1,/);
    act(() => m1.focus());
    await waitFor(() => expect(grid.querySelector('[data-resize-handle="t1"]')).not.toBeNull());
    const handle = grid.querySelector('[data-resize-handle="t1"]') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 50, clientY: 50, pointerId: 7, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(handle, { clientX: 100, clientY: 100, pointerId: 7, pointerType: 'touch' });
    fireEvent.pointerUp(handle, { clientX: 100, clientY: 100, pointerId: 7, pointerType: 'touch' });
    expect(cellNamed(grid, /^Masa 1, 1\. sütun 1\. satır, 4 sandalye, 2×2 hücre$/)).toBeInTheDocument();
    act(() => cellNamed(grid, /^Masa 1,/).focus());
    await user.keyboard('{Shift>}{ArrowLeft}{/Shift}');
    expect(cellNamed(grid, /^Masa 1, 1\. sütun 1\. satır, 4 sandalye, 1×2 hücre$/)).toBeInTheDocument();
    await user.keyboard('{Control>}z{/Control}');
    expect(cellNamed(grid, /^Masa 1, 1\. sütun 1\. satır, 4 sandalye, 2×2 hücre$/)).toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('aksesuar masanın üstüne binince uyarı ve kaydet kapalı; daire görünümü gövdede gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PUT /pos/areas/${AREA}/layout`]: area({ layoutVersion: 2 }) }) });
    const grid = await openGrid();
    await user.click(screen.getByRole('button', { name: 'Bitki ekle' }));
    const plant = cellNamed(grid, /^Bitki, 2\. sütun 1\. satır$/);
    act(() => plant.focus());
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByText('Kaydedilemez: "Bitki" aksesuarı "Masa 1" masasının üstüne biniyor.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(cellNamed(grid, /^Masa 1,/)).toHaveAttribute('aria-invalid', 'true');
    await user.keyboard('{ArrowRight}');
    expect(screen.queryByText(/Kaydedilemez/)).not.toBeInTheDocument();
    const inspector = screen.getByRole('complementary', { name: 'Seçili öğe' });
    await user.click(within(inspector).getByRole('button', { name: 'Daire' }));
    await user.click(saveButton());
    await waitFor(() => expect(api.find('PUT', `/pos/areas/${AREA}/layout`)).toHaveLength(1));
    expect(api.find('PUT', `/pos/areas/${AREA}/layout`)[0].body.fixtures).toEqual([{ id: expect.any(String), kind: 'PLANT', x: 1, y: 0, w: 1, h: 1, rotation: 0, shape: 'ROUND' }]);
  });

  it('masasız bölümde açıklamalı boş durum ve ekleme düğmesi', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/floor-plan': plan([area({ tables: [], archivedTables: [] })]) }) });
    const grid = await openGrid();
    expect(screen.getByText('Henüz masa yok')).toBeInTheDocument();
    expect(screen.getByText('Bu bölümde masa yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Masa ekle' })[1]);
    expect(cellNamed(grid, /^Masa 1,/)).toBeInTheDocument();
    expect(screen.queryByText('Henüz masa yok')).not.toBeInTheDocument();
  });
});

describe('renk: özel renk ve taban (D3-3, D3-13)', () => {
  it('hex ayrıştırma', () => {
    expect(parseHex('#12ab9f')).toBe('#12AB9F');
    expect(parseHex('12AB9F')).toBe('#12AB9F');
    expect(parseHex('#12AB9')).toBeNull();
    expect(parseHex('#GGGGGG')).toBeNull();
    expect(parseHex('red')).toBeNull();
  });

  it('bölüme özel kuralda geçersiz hex reddedilir, geçerli hex kaydedilir; renk tabanı seçilir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PATCH /pos/areas/${AREA}`]: (r: FakeRequest) => area(r.body) }) });
    await openGrid();
    await user.click(screen.getByLabelText('Bu bölüme özel kural'));
    const hex = screen.getByRole('textbox', { name: '1. kural: renk: renk kodu (#RRGGBB)' });
    await user.clear(hex);
    await user.type(hex, '#12XY{Enter}');
    expect(await screen.findByText('#RRGGBB biçiminde yazın')).toBeInTheDocument();
    expect(hex).toHaveAttribute('aria-invalid', 'true');
    await user.clear(hex);
    await user.type(hex, '3a7bd5{Enter}');
    await waitFor(() => expect(screen.queryByText('#RRGGBB biçiminde yazın')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Renk kuralını kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/areas/${AREA}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/areas/${AREA}`)[0].body).toEqual({ colorRules: [{ minutes: 60, color: '#3A7BD5' }, { minutes: 120, color: '#D14343' }] });

    await user.click(screen.getByLabelText('Renk zamanlayıcısı neye göre saysın'));
    await user.click(await screen.findByRole('option', { name: 'Masa açılışından' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/areas/${AREA}`)).toHaveLength(2));
    expect(api.find('PATCH', `/pos/areas/${AREA}`)[1].body).toEqual({ colorBase: 'OPENED' });
  });
});

describe('ayarlar: renk tabanı ve yazdırma bağlantıları (D3-6, D3-13)', () => {
  const admin = (): PosSettingsAdmin => ({
    business: { id: BUSINESS_ID, name: 'Yılmaz Kafe' },
    settings: {},
    effective: DEFAULT_SETTINGS,
    defaults: DEFAULT_SETTINGS,
    keys: Object.keys(DEFAULT_SETTINGS) as PosSettingsAdmin['keys'],
    updatedByName: null,
    updatedAt: null,
    roles: [],
    profiles: [],
  });

  it('adisyon kapanışı etkin, zil ve renk doğrudan yazdırma ayarlarına bağlı; renk tabanı değişince yalnız o anahtar gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/satis-ekrani/ayarlar', { ...signedIn, routes: { ...routes(), 'GET /pos/settings': admin(), 'GET /me/businesses': [{ id: BUSINESS_ID, name: 'Yılmaz Kafe' }], 'PUT /pos/settings': (r: FakeRequest) => ({ ...admin(), settings: r.body.settings }) } });
    const closeTicket = await screen.findByRole('switch', { name: 'Ödeme tamamlanınca adisyonu kapat' });
    expect(closeTicket).toBeEnabled();
    for (const name of [/Sipariş zil numarası tanımla/, /Hesap yazdırılınca masa rengi/]) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/panel/satis-ekrani/yazdirma-ayarlari');
    }
    expect(screen.queryByText('Yakında · POS-5')).not.toBeInTheDocument();
    expect(screen.queryByText('Yakında · POS-6')).not.toBeInTheDocument();

    await user.click(screen.getByLabelText('Sayım tabanı'));
    await user.click(await screen.findByRole('option', { name: 'Masa açılışından' }));
    await user.click(screen.getByRole('button', { name: 'Ayarları kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/pos/settings')).toHaveLength(1));
    expect(api.find('PUT', '/pos/settings')[0].body.settings).toEqual({ colorBase: 'OPENED' });
  });
});

describe('tükenen ürünler sayfası (D3-8)', () => {
  afterEach(() => { vi.useRealTimers(); });
  // Sayfa artık bütün kataloğu kategori kartlarında gösterir; tükendi işaretleri panodan gelir.
  const board = (marks: unknown[]) => ({
    branch: { id: BRANCH_ID, name: 'Kadıköy', timezone: 'Europe/Istanbul' },
    categories: [],
    items: [
      { id: 'i1', name: 'Tost', categoryId: null, saleUnit: 'PIECE', groupIds: ['g1'] },
      { id: 'i2', name: 'Ayran', categoryId: null, saleUnit: 'PIECE', groupIds: [] },
    ],
    optionGroups: [{ id: 'g1', name: 'Süt', options: [{ id: 'o1', name: 'Yulaf' }] }],
    marks,
  });
  const marks = [
    { id: 's1', kind: 'ITEM', menuItemId: 'i1', optionId: null, name: 'Tost', remaining: null, soldOut: true, setByName: 'Selin Sorumlu', createdAt: '2026-12-13T22:15:00Z' },
    { id: 's2', kind: 'OPTION', menuItemId: null, optionId: 'o1', name: 'Süt: Yulaf', remaining: null, soldOut: true, setByName: 'Ali Garson', createdAt: '2026-12-10T08:15:00.000Z' },
    { id: 's3', kind: 'ITEM', menuItemId: 'i2', optionId: null, name: 'Ayran', remaining: 3, soldOut: false, setByName: 'Selin Sorumlu', createdAt: '2026-12-13T22:15:00Z' },
  ];
  const row = (name: string) => within(screen.getByRole('list', { name: 'Kategorisiz' })).getAllByRole('listitem').find((li) => li.textContent?.startsWith(name))!;

  it('kim/ne zaman listelenir; "Satışa aç" onayla açar', async () => {
    const user = userEvent.setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T01:00:00Z'));
    let rows = marks;
    const { api } = renderApp('/panel/satis-ekrani/tukenenler', {
      ...signedIn,
      routes: routes({
        'GET /pos/branch-stock-outs/board': () => board(rows),
        'PUT /pos/branch-stock-outs': () => {
          rows = rows.filter((r) => r.id !== 's1');
          return { ok: true };
        },
      }),
    });
    await screen.findByRole('list', { name: 'Kategorisiz' });
    const tost = row('Tost');
    expect(within(tost).getByText('Tükendi')).toBeInTheDocument();
    expect(tost).toHaveTextContent('Selin Sorumlu · Bugün 01:15');
    expect(row('Ayran')).toHaveTextContent('3 kaldı');
    await user.click(within(tost).getByRole('button', { name: 'Tost: satışa aç' }));
    const dlg = await screen.findByRole('dialog', { name: 'Satışa aç' });
    await user.click(within(dlg).getByRole('button', { name: 'Satışa aç' }));
    await waitFor(() => expect(api.find('PUT', '/pos/branch-stock-outs')).toHaveLength(1));
    expect(api.find('PUT', '/pos/branch-stock-outs')[0].body).toEqual({ branchId: BRANCH_ID, out: false, menuItemId: 'i1' });
    expect(await screen.findByRole('button', { name: 'Tost: satışa kapat' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Seçenekler/ }));
    const yulaf = within(screen.getByRole('list', { name: 'Süt' })).getAllByRole('listitem')[0];
    expect(yulaf).toHaveTextContent('Tükendi');
    expect(yulaf).toHaveTextContent('Ali Garson · 10 Aralık 11:15');
  });

  it('boş liste açıklamalı', async () => {
    const user = userEvent.setup();
    renderApp('/panel/satis-ekrani/tukenenler', { ...signedIn, routes: routes({ 'GET /pos/branch-stock-outs/board': board([]) }) });
    await user.click(await screen.findByRole('switch', { name: 'Yalnız satışa kapalılar' }));
    expect(screen.getByText('Satışa kapalı ürün yok')).toBeInTheDocument();
    expect(screen.getByText('Kadıköy şubesinde her şey satışta.')).toBeInTheDocument();
  });
});
