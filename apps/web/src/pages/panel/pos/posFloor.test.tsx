import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeAll, describe, expect, it } from 'vitest';

import type { MyAccess } from '../../../api/types';
import { type AreaAdmin, DEFAULT_SETTINGS, type FloorPlanAdmin } from '../../../lib/posFloor';
import { ACCOUNT_ID, BRANCH_ID, BUSINESS_ID, type FakeRequest, ownerAccess, reply, signedInRoutes } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';

const signedIn = { token: 'tok', accountId: ACCOUNT_ID };
const AREA = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PATH = '/panel/satis-ekrani/salon';

// jsdom'da PointerEvent yok: clientX/pointerId taşıyan bir sürüm.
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
  fixtures: [],
  layoutVersion: 1,
  archived: false,
  updatedByName: 'Ayşe Yılmaz',
  updatedAt: '2026-12-12T09:00:00.000Z',
  tables: [
    { id: 't1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4, openTickets: 0 },
    { id: 't2', name: 'Masa 2', shape: 'RECT', x: 2, y: 0, w: 1, h: 1, rotation: 0, seats: 2, openTickets: 2 },
  ],
  ...over,
});

const plan = (areas: AreaAdmin[] = [area()]): FloorPlanAdmin => ({ branch: { id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }, defaultColorRules: DEFAULT_SETTINGS.colorRules, areas });

const routes = (extra: Record<string, unknown> = {}) => ({
  ...signedInRoutes(posAccess()),
  'GET /me/branches': [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe' }],
  'GET /pos/floor-plan': plan(),
  ...extra,
});

/** Izgara 10×5, hücre 50 px. */
async function openGrid() {
  const grid = await screen.findByRole('grid', { name: /Salon krokisi/ });
  grid.getBoundingClientRect = () => ({ left: 0, top: 0, width: 500, height: 250, right: 500, bottom: 250, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  return grid;
}

const cellNamed = (grid: HTMLElement, name: RegExp) => within(grid).getByRole('gridcell', { name });
const saveButton = () => screen.getByRole('button', { name: 'Kaydet' });

describe('salon ve masalar: kroki tasarımcısı', () => {
  it('masa ekler, sürükleyince hücreye yapışır ve kayıt gövdesini gönderir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PUT /pos/areas/${AREA}/layout`]: (r: FakeRequest) => area({ layoutVersion: 2, tables: r.body.tables.map((t: object, i: number) => ({ id: `n${i}`, openTickets: 0, ...t })) }) }) });
    const grid = await openGrid();
    expect(api.find('GET', '/pos/floor-plan')[0].query.get('archived')).toBe('true');
    expect(saveButton()).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Masa ekle' }));
    const added = cellNamed(grid, /^Masa 3, 2\. sütun 1\. satır, 4 sandalye/);
    expect(added).toHaveFocus();

    // 2,2 hücre sağa ve 1 hücre aşağı (yarım hücreyi geçen kayma yapışır).
    fireEvent.pointerDown(added, { clientX: 75, clientY: 25, pointerId: 1, button: 0, pointerType: 'mouse' });
    fireEvent.pointerMove(added, { clientX: 150, clientY: 40, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerMove(added, { clientX: 185, clientY: 80, pointerId: 1, pointerType: 'mouse' });
    fireEvent.pointerUp(added, { clientX: 185, clientY: 80, pointerId: 1, pointerType: 'mouse' });
    expect(cellNamed(grid, /^Masa 3, 4\. sütun 2\. satır/)).toBeInTheDocument();
    expect(screen.getByText('Kaydedilmemiş değişiklik var')).toBeInTheDocument();

    await user.click(saveButton());
    await waitFor(() => expect(api.find('PUT', `/pos/areas/${AREA}/layout`)).toHaveLength(1));
    const body = api.find('PUT', `/pos/areas/${AREA}/layout`)[0].body;
    expect(body).toEqual({
      layoutVersion: 1,
      tables: [
        { id: 't1', name: 'Masa 1', shape: 'RECT', x: 0, y: 0, w: 1, h: 1, rotation: 0, seats: 4 },
        { id: 't2', name: 'Masa 2', shape: 'RECT', x: 2, y: 0, w: 1, h: 1, rotation: 0, seats: 2 },
        { name: 'Masa 3', shape: 'RECT', x: 3, y: 1, w: 1, h: 1, rotation: 0, seats: 4 },
      ],
      fixtures: [],
    });
    expect(await screen.findByText('Yerleşim kaydedildi.')).toBeInTheDocument();
    await waitFor(() => expect(saveButton()).toBeDisabled());
  });

  it('klavyeyle taşır, R ile döndürür, Shift+ok ile büyütür ve Ctrl+Z ile geri alır', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    const grid = await openGrid();
    cellNamed(grid, /^Masa 1,/).focus();
    await user.keyboard('{ArrowRight}{ArrowDown}');
    const moved = cellNamed(grid, /^Masa 1, 2\. sütun 2\. satır, 4 sandalye$/);
    expect(moved).toHaveFocus();
    expect(moved).toHaveAttribute('aria-selected', 'true');
    // Duyuru ekran okuyucuya gider.
    expect(screen.getAllByRole('status').some((s) => s.textContent?.startsWith('Masa 1, 2. sütun 2. satır'))).toBe(true);

    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(cellNamed(grid, /^Masa 1, 2\. sütun 2\. satır, 4 sandalye, 2×1 hücre$/)).toBeInTheDocument();
    await user.keyboard('r');
    expect(cellNamed(grid, /^Masa 1, 2\. sütun 2\. satır, 4 sandalye, 1×2 hücre, 90° döndürülmüş$/)).toBeInTheDocument();

    await user.keyboard('{Control>}z{/Control}');
    expect(cellNamed(grid, /2×1 hücre$/)).toBeInTheDocument();
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(cellNamed(grid, /90° döndürülmüş$/)).toBeInTheDocument();

    // Ctrl+D çoğaltır ve kopyaya odaklanır; Delete siler.
    await user.keyboard('{Control>}d{/Control}');
    const copy = cellNamed(grid, /^Masa 3,/);
    await waitFor(() => expect(copy).toHaveFocus());
    await user.keyboard('{Delete}');
    expect(within(grid).queryByRole('gridcell', { name: /^Masa 3,/ })).not.toBeInTheDocument();

    // Esc seçimi bırakır.
    cellNamed(grid, /^Masa 1,/).focus();
    await user.keyboard('{Escape}');
    expect(cellNamed(grid, /^Masa 1,/)).toHaveAttribute('aria-selected', 'false');
  });

  it('açık adisyonlu masa silinmez; rozet ve uyarı görünür', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    const grid = await openGrid();
    const busy = cellNamed(grid, /^Masa 2, 3\. sütun 1\. satır, 2 sandalye, 2 açık adisyon$/);
    busy.focus();
    expect(await screen.findByText(/Bu masada 2 açık adisyon var/)).toBeInTheDocument();
    expect(within(screen.getByRole('complementary', { name: 'Seçili öğe' })).getByRole('button', { name: 'Sil' })).toBeDisabled();
    await user.keyboard('{Delete}');
    expect(cellNamed(grid, /^Masa 2,/)).toBeInTheDocument();
    expect(screen.getByText('"Masa 2" masasında açık adisyon var; adisyon kapanmadan silinemez.')).toBeInTheDocument();
  });

  it('çakışmada kaydet kapalıdır ve nedeni yazılır', async () => {
    const user = userEvent.setup();
    renderApp(PATH, { ...signedIn, routes: routes() });
    const grid = await openGrid();
    cellNamed(grid, /^Masa 1,/).focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(screen.getByText('Kaydedilemez: "Masa 2" ile "Masa 1" üst üste geliyor.')).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(cellNamed(grid, /^Masa 1,/)).toHaveAttribute('aria-invalid', 'true');
    await user.keyboard('{ArrowDown}');
    expect(screen.queryByText(/Kaydedilemez/)).not.toBeInTheDocument();
    expect(saveButton()).toBeEnabled();
  });

  it('aksesuar paletinden tıklayarak ya da sürükleyerek ekler; gövdede gider', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PUT /pos/areas/${AREA}/layout`]: area({ layoutVersion: 2 }) }) });
    const grid = await openGrid();
    await user.click(screen.getByRole('button', { name: 'Bitki ekle' }));
    expect(cellNamed(grid, /^Bitki, 2\. sütun 1\. satır$/)).toBeInTheDocument();

    // Bar: krokiye sürükleyip 5. sütun 4. satıra bırakılır.
    const bar = screen.getByRole('button', { name: 'Bar ekle' });
    fireEvent.pointerDown(bar, { clientX: 10, clientY: 400, pointerId: 2, button: 0, pointerType: 'touch' });
    fireEvent.pointerMove(bar, { clientX: 230, clientY: 170, pointerId: 2, pointerType: 'touch' });
    fireEvent.pointerUp(bar, { clientX: 230, clientY: 170, pointerId: 2, pointerType: 'touch' });
    expect(cellNamed(grid, /^Bar, 5\. sütun 4\. satır, 3×1 hücre$/)).toBeInTheDocument();

    await user.click(saveButton());
    await waitFor(() => expect(api.find('PUT', `/pos/areas/${AREA}/layout`)).toHaveLength(1));
    const { fixtures } = api.find('PUT', `/pos/areas/${AREA}/layout`)[0].body;
    expect(fixtures).toEqual([
      { id: expect.any(String), kind: 'PLANT', x: 1, y: 0, w: 1, h: 1, rotation: 0 },
      { id: expect.any(String), kind: 'BAR', x: 4, y: 3, w: 3, h: 1, rotation: 0 },
    ]);
  });

  it('409 POS_LAYOUT_VERSION: "başkası değiştirdi" penceresi güncel hali yükler', async () => {
    const user = userEvent.setup();
    let version = 1;
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        'GET /pos/floor-plan': () => (version === 1 ? plan() : plan([area({ layoutVersion: 2, tables: [{ id: 't9', name: 'Masa 9', shape: 'ROUND', x: 5, y: 2, w: 1, h: 1, rotation: 0, seats: 6, openTickets: 0 }] })])),
        [`PUT /pos/areas/${AREA}/layout`]: () => {
          version = 2;
          return reply(409, { statusCode: 409, code: 'POS_LAYOUT_VERSION', message: 'Bu bölümün yerleşimi başka biri tarafından değiştirildi.', layoutVersion: 2 });
        },
      }),
    });
    const grid = await openGrid();
    cellNamed(grid, /^Masa 1,/).focus();
    await user.keyboard('{ArrowDown}');
    await user.click(saveButton());
    const dialog = await screen.findByRole('dialog', { name: 'Yerleşim başka biri tarafından değiştirildi' });
    await user.click(within(dialog).getByRole('button', { name: 'Güncel hali yükle' }));
    expect(await within(grid).findByRole('gridcell', { name: /^Masa 9, 6\. sütun 3\. satır, 6 sandalye$/ })).toBeInTheDocument();
    expect(within(grid).queryByRole('gridcell', { name: /^Masa 1,/ })).not.toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    expect(api.find('GET', '/pos/floor-plan').length).toBeGreaterThanOrEqual(2);
  });

  it('toplu ekleme yanıtı kaybolunca planı yeniden okuyup kontrol edilene kadar ikinci gönderimi durdurur', async () => {
    const path = `/pos/areas/${AREA}/tables`;
    let saved = false;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({
      'GET /pos/floor-plan': () => saved ? plan([area({ layoutVersion: 2, tables: [
        ...area().tables, { ...area().tables[0], id: 't3', name: 'Yeni 3', x: 4 },
      ] })]) : plan(),
      [`POST ${path}`]: async () => { saved = true; await pending; throw new TypeError('Failed to fetch'); },
    }) });
    await openGrid();
    const add = () => screen.getByRole('button', { name: 'Toplu masa ekle' });
    await userEvent.click(add());
    const dialog = within(await screen.findByRole('dialog', { name: 'Toplu masa ekle' }));
    fireEvent.change(dialog.getByLabelText('Adet'), { target: { value: '1' } });
    const form = dialog.getByRole('button', { name: 'Masaları ekle' }).closest('form')!;
    act(() => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    try {
      await waitFor(() => expect(api.find('POST', path)).toHaveLength(1));
      fireEvent.submit(form);
      await act(async () => { await Promise.resolve(); });
      expect(api.find('POST', path)).toHaveLength(1);
    } finally {
      await act(async () => { release(); });
    }
    expect(await screen.findByText(/Masalar eklenmiş olabilir/)).toBeVisible();
    expect(await screen.findByRole('gridcell', { name: /^Yeni 3,/ })).toBeVisible();
    expect(add()).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Masaları kontrol ettim' }));
    expect(add()).toBeEnabled();
    expect(api.find('POST', path)).toHaveLength(1);
  });

  it('toplu yazma ve okumada bağlantı koparsa yalnız planı yeniden ister', async () => {
    const path = `/pos/areas/${AREA}/tables`;
    let down = false;
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({
      'GET /pos/floor-plan': () => down ? reply(503, { message: 'Plan okunamadı' }) : plan(),
      [`POST ${path}`]: () => { down = true; return reply(504, {}); },
    }) });
    await openGrid();
    await userEvent.click(screen.getByRole('button', { name: 'Toplu masa ekle' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Masaları ekle' }));
    const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
    expect(screen.queryByRole('button', { name: 'Toplu masa ekle' })).toBeNull();
    down = false;
    await userEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Masaları kontrol ettim' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Toplu masa ekle' })).toBeDisabled();
    expect(api.find('POST', path)).toHaveLength(1);
    // Açılış, pencerenin kendi kontrolü, kaybolan yanıttan sonra bütün kayıtlarda yapılan liste yenilemesi, "Tekrar dene".
    expect(api.find('GET', '/pos/floor-plan')).toHaveLength(4);
  });

  it('200 masa isteğini bir kez yollar ve sığan masa sayısını gösterir', async () => {
    const path = `/pos/areas/${AREA}/tables`;
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({
      [`POST ${path}`]: reply(201, { ...area({ layoutVersion: 2 }), created: ['Masa 3', 'Masa 4'] }),
    }) });
    await openGrid();
    await userEvent.click(screen.getByRole('button', { name: 'Toplu masa ekle' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Toplu masa ekle' }));
    const count = dialog.getByLabelText('Adet');
    const seats = dialog.getByLabelText('Sandalye');
    const submit = dialog.getByRole('button', { name: 'Masaları ekle' });
    const form = submit.closest('form')!;
    for (const value of ['0', '201', '2000', '-2', '1,5', '1e2']) {
      fireEvent.change(count, { target: { value } });
      expect(submit).toBeDisabled();
      fireEvent.submit(form);
    }
    fireEvent.change(count, { target: { value: '200' } });
    expect(submit).toBeEnabled();
    for (const value of ['', '-3', '400']) {
      fireEvent.change(seats, { target: { value } });
      expect(submit).toBeDisabled();
      fireEvent.submit(form);
    }
    expect(api.find('POST', path)).toHaveLength(0);
    fireEvent.change(seats, { target: { value: '0' } });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(await screen.findByText('Izgarada yer kalmadığı için 2 masa eklendi.')).toBeVisible();
    expect(api.find('POST', path).map(r => r.body)).toEqual([{ count: 200, seats: 0, prefix: 'Masa' }]);
  });

  it('toplu masa ekler (değişiklik varken kapalı) ve ızgara boyutunu değiştirir', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, {
      ...signedIn,
      routes: routes({
        [`POST /pos/areas/${AREA}/tables`]: reply(201, { ...area({ layoutVersion: 2 }), created: ['Masa 3', 'Masa 4'] }),
        [`PATCH /pos/areas/${AREA}`]: (r: FakeRequest) => area({ layoutVersion: 2, ...r.body }),
      }),
    });
    await openGrid();
    await user.click(screen.getByRole('button', { name: 'Toplu masa ekle' }));
    const dialog = await screen.findByRole('dialog', { name: 'Toplu masa ekle' });
    await user.clear(within(dialog).getByLabelText('Adet'));
    await user.type(within(dialog).getByLabelText('Adet'), '2');
    await user.clear(within(dialog).getByLabelText('Sandalye'));
    await user.type(within(dialog).getByLabelText('Sandalye'), '6');
    await user.click(within(dialog).getByRole('button', { name: 'Masaları ekle' }));
    await waitFor(() => expect(api.find('POST', `/pos/areas/${AREA}/tables`)).toHaveLength(1));
    expect(api.find('POST', `/pos/areas/${AREA}/tables`)[0].body).toEqual({ count: 2, seats: 6, prefix: 'Masa' });
    expect(await screen.findByText('2 masa eklendi: Masa 3 – Masa 4.')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '13 sütun, 8 satır' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/areas/${AREA}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/areas/${AREA}`)[0].body).toEqual({ gridCols: 13, gridRows: 8 });
  });

  it('kaydedilmemiş değişiklik varken bölüm değiştirmede ve sayfa kapanırken uyarır', async () => {
    const user = userEvent.setup();
    const garden = area({ id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', name: 'Bahçe', sortOrder: 1, tables: [] });
    renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/floor-plan': plan([area(), garden]) }) });
    const grid = await openGrid();
    cellNamed(grid, /^Masa 1,/).focus();
    await user.keyboard('{ArrowDown}');
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await user.click(within(screen.getByRole('list', { name: 'Etkin bölümler' })).getByRole('button', { name: /^Bahçe.*masa/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Kaydedilmemiş değişiklikler' });
    expect(screen.getByRole('grid', { name: /Salon krokisi/, hidden: true })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Değişiklikleri at' }));
    expect(await screen.findByRole('grid', { name: /Bahçe krokisi/ })).toBeInTheDocument();
    const after = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it('bölüm yoksa ilk bölümü eklemeye çağırır; bölüm ekler', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ 'GET /pos/floor-plan': plan([]), 'POST /pos/areas': reply(201, area({ id: 'new', name: 'Bahçe', tables: [] })) }) });
    expect(await screen.findByText('İlk bölümü ekleyin')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Bölüm ekle' })[1]);
    const dialog = await screen.findByRole('dialog', { name: 'Bölüm ekle' });
    await user.type(within(dialog).getByLabelText(/Bölüm adı/), 'Bahçe');
    await user.click(within(dialog).getByRole('button', { name: 'Bölümü ekle' }));
    await waitFor(() => expect(api.find('POST', '/pos/areas')).toHaveLength(1));
    expect(api.find('POST', '/pos/areas')[0].body).toEqual({ branchId: BRANCH_ID, name: 'Bahçe', gridCols: 10, gridRows: 5 });
  });

  it('bölüm ayarları: kroki anahtarı ve bölüme özel renk kuralı', async () => {
    const user = userEvent.setup();
    const { api } = renderApp(PATH, { ...signedIn, routes: routes({ [`PATCH /pos/areas/${AREA}`]: (r: FakeRequest) => area(r.body) }) });
    await openGrid();
    await user.click(screen.getByLabelText('Satış ekranında kroki göster'));
    await waitFor(() => expect(api.find('PATCH', `/pos/areas/${AREA}`)).toHaveLength(1));
    expect(api.find('PATCH', `/pos/areas/${AREA}`)[0].body).toEqual({ showPlan: false });

    expect(screen.getByLabelText(/İşletme kuralını kullan \(60 dk sarı, 120 dk kırmızı\)/)).toBeChecked();
    await user.click(screen.getByLabelText('Bu bölüme özel kural'));
    const minutes = screen.getByLabelText('1. kural: dakika');
    await user.clear(minutes);
    await user.type(minutes, '45');
    await user.click(screen.getByRole('button', { name: 'Renk kuralını kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/pos/areas/${AREA}`)).toHaveLength(2));
    expect(api.find('PATCH', `/pos/areas/${AREA}`)[1].body).toEqual({ colorRules: [{ minutes: 45, color: '#E6A700' }, { minutes: 120, color: '#D14343' }] });
  });
});
