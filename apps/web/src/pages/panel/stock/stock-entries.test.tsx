import { onlineManager } from '@tanstack/react-query';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BRANCH_ID, BUSINESS_ID, reply, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { cameraScanSupported, initialWarehouse } from './common';
import { WH_MAIN, WH_BAR, baseRoutes, branchManagerAccess, lookup, movement, signedIn, stockAccess, warehouses } from './fixtures';

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector;
});

describe('stok girişi', () => {
  const entries = {
    from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: ['Güven Toptan'], canCreate: true,
  };

  const openEntryDialog = async (user: ReturnType<typeof userEvent.setup>, filter = '', create: Route = { id: 'e-9' }) => {
    const utils = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}${filter}`, {
      ...signedIn,
      routes: {
        ...baseRoutes(branchManagerAccess()),
        'GET /stock/entries': entries,
        'GET /stock/products/lookup': lookup,
        'POST /stock/entries': create,
      },
    });
    expect(await screen.findByText(filter ? 'Süzgeçlere uyan giriş yok' : 'Bu aralıkta stok girişi yok')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Stok girişi yap' })[0]);
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi' });
    const first = await within(dialog).findByLabelText('1. ürün');
    return { ...utils, dialog, first };
  };

  const fillOne = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, first: HTMLElement) => {
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
  };
  const waitingOrder = {
    id: 'o-7', no: 'S-00007', status: 'APPROVED', statusLabel: 'Onaylandı', supplier: { id: 's-1', name: 'Güven Toptan' }, orderDate: '2026-12-10', expectedDate: null, matchedBy: ['PRODUCT'], canReceive: true, canMatch: true,
    lines: [
      { orderLineId: 'l-1', product: { id: 'p-un', name: 'Un' }, remaining: 25, unit: 'kg', entering: true },
      { orderLineId: 'l-2', product: { id: 'p-sut', name: 'Süt' }, remaining: 4, unit: 'adet', entering: false },
    ],
  };
  const openOrder = (over = {}) => reply(409, { statusCode: 409, code: 'OPEN_ORDER_EXISTS', message: 'Teslim bekleyen sipariş var.', count: 1, orders: [{ ...waitingOrder, ...over }] });
  const sent = (api: Awaited<ReturnType<typeof openEntryDialog>>['api']) => api.find('POST', '/stock/entries').map((c) => c.body as { clientRequestId: string; confirmOpenOrder?: boolean; confirmPriceDeviation?: boolean });

  it('teslim bekleyen siparişi sorar; bilerek devam edilince fiyat sorusunda da onay korunur', async () => {
    const user = userEvent.setup();
    const { api, dialog, first } = await openEntryDialog(user, '', (req: { body?: unknown }) => {
      const b = req.body as { confirmOpenOrder?: boolean; confirmPriceDeviation?: boolean };
      if (b.confirmOpenOrder === false) return openOrder();
      if (!b.confirmPriceDeviation) return reply(409, { statusCode: 409, code: 'PRICE_DEVIATION', message: 'Fiyat sapıyor.', deviations: [] });
      return { id: 'e-9' };
    });
    await fillOne(user, dialog, first);
    const ask = await screen.findByRole('dialog', { name: 'Teslim bekleyen sipariş var' });
    expect(within(ask).getByRole('listitem')).toHaveTextContent('S-00007 · Güven Toptan');
    expect(ask).toHaveTextContent('Un: 25 kg bekliyor');
    expect(ask).not.toHaveTextContent('Süt');
    await user.click(within(ask).getByRole('button', { name: 'Ayrı bir mal, yine de kaydet' }));
    await user.click(await screen.findByRole('button', { name: 'Doğru, kaydet' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(sent(api).map((b) => [b.confirmOpenOrder, b.confirmPriceDeviation])).toEqual([[false, undefined], [true, undefined], [true, true]]);
  });

  it('siparişten teslim almaya götürür; izin yoksa yalnız uyarır ve giriş açık kalır', async () => {
    const user = userEvent.setup();
    let canReceive = false;
    const { api, dialog, first } = await openEntryDialog(user, '', () => openOrder({ canReceive }));
    await fillOne(user, dialog, first);
    let ask = await screen.findByRole('dialog', { name: 'Teslim bekleyen sipariş var' });
    expect(within(ask).queryByRole('link')).not.toBeInTheDocument();
    await user.click(within(ask).getByRole('button', { name: 'Girişe dön' }));
    await waitFor(() => expect(ask).not.toBeInTheDocument());
    expect(within(dialog).getByLabelText('1. satır miktar')).toHaveValue('2');
    expect(sent(api)).toHaveLength(1);
    canReceive = true;
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    ask = await screen.findByRole('dialog', { name: 'Teslim bekleyen sipariş var' });
    expect(within(ask).getByRole('link', { name: 'S-00007 siparişinden teslim al' })).toHaveAttribute('href', '/panel/stok/satin-alma?sekme=teslim&siparis=o-7');
  });

  it('soruyu bilmeyen eski sunucuda giriş alansız ve bir kez kaydedilir', async () => {
    const user = userEvent.setup();
    const { api, dialog, first } = await openEntryDialog(user, '', (req: { body?: unknown }) =>
      'confirmOpenOrder' in (req.body as object) ? reply(400, { statusCode: 400, message: ['property confirmOpenOrder should not exist'] }) : { id: 'e-9' });
    await fillOne(user, dialog, first);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(sent(api).map((b) => 'confirmOpenOrder' in b)).toEqual([true, false]);
  });

  it('yanıt kaybında aynı isteği yollar, farklı içerikte de kimliği korur ve çakışmayı açıklar', async () => {
    const user = userEvent.setup();
    let posts = 0;
    const { api, dialog, first } = await openEntryDialog(user, '', () => {
      posts++;
      if (posts < 3) return reply(503, { message: 'Yanıt alınamadı ' + posts });
      if (posts === 3) return reply(409, { code: 'REQUEST_ID_REUSED', message: 'Önce listeyi kontrol edin.' });
      return { id: 'e-9' };
    });
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    const quantity = within(dialog).getByLabelText('1. satır miktar');
    await user.type(quantity, '2');
    const save = within(dialog).getByRole('button', { name: 'Girişi kaydet' });
    for (const n of [1, 2]) {
      await user.click(save);
      expect(await within(dialog).findByText(new RegExp('Yanıt alınamadı ' + n + '.*Kayıt yapılmış olabilir'))).toBeVisible();
    }
    await user.clear(quantity);
    await user.type(quantity, '3');
    const reads = api.find('GET', '/stock/entries').length;
    await user.click(save);
    expect(await within(dialog).findByText(/Bu formun ilk hali/)).toBeVisible();
    expect(api.find('GET', '/stock/entries').length).toBeGreaterThan(reads);
    expect(posts).toBe(3);
    await user.click(save);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const ids = api.find('POST', '/stock/entries').map(c => (c.body as { clientRequestId: string }).clientRequestId);
    expect(ids).toHaveLength(4);
    expect(ids[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).toBe(ids[0]);
    expect(ids[3]).not.toBe(ids[0]);
  });

  it('randomUUID olmadan kayıt sürerken kapanmaz, gizli fiyatı sıfır göstermez ve onayda aynı kimliği gönderir', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    const wait = new Promise<void>((resolve) => { release = resolve; });
    let posts = 0;
    const { api, first, dialog } = await openEntryDialog(user, '', async () => {
      if (++posts > 1) return { id: 'e-9' };
      await wait;
      return reply(409, { code: 'PRICE_DEVIATION', message: 'Kontrol edin.',
        deviations: [{ name: 'Un', unit: 'kg', productId: 'p-un', lastCost: 200, newCost: null, pct: 10 }] });
    });
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    const save = within(dialog).getByRole('button', { name: 'Girişi kaydet' });
    await user.click(save);
    expect(save).toBeDisabled();
    const quantity = within(dialog).getByLabelText('1. satır miktar');
    expect(quantity.closest('[inert]')).not.toBeNull();
    expect(first.closest('[inert]')).not.toBeNull();
    expect(within(dialog).getByRole('progressbar')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(dialog).toBeInTheDocument();
    release();
    const warning = await screen.findByRole('dialog', { name: 'Fiyat son alıştan sapıyor' });
    expect(quantity.closest('[inert]')).toBeNull();
    expect(within(warning).getByRole('listitem')).toHaveTextContent('Un · – / kg');
    await user.click(within(warning).getByRole('button', { name: 'Doğru, kaydet' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    const [a, b] = api.find('POST', '/stock/entries').map((c) => c.body as Record<string, unknown>);
    expect(a.clientRequestId).toMatch(/^[a-f0-9-]{36}$/);
    expect(b).toEqual({ ...a, confirmPriceDeviation: true });
  });

  it('çevrimdışı açılan kayıt isteğini bağlantı dönünce kendiliğinden göndermez', async () => {
    const user = userEvent.setup();
    const { api, first, dialog } = await openEntryDialog(user);
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    const save = within(dialog).getByRole('button', { name: 'Girişi kaydet' });
    onlineManager.setOnline(false);
    try {
      await user.click(save);
      await within(dialog).findByText(/İnternet bağlantınızı kontrol edin/);
      expect(save).toBeEnabled();
      expect(api.find('POST', '/stock/entries')).toHaveLength(0);
    } finally {
      onlineManager.setOnline(true);
    }
    await user.click(save);
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', '/stock/entries')).toHaveLength(1);
  });

  it('bağlantı kopunca listeyi yeniler ve çıkmadan önce sorar', async () => {
    const user = userEvent.setup();
    const { api, dialog, first } = await openEntryDialog(user, '', () => { throw new TypeError('offline'); });
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    const reads = api.find('GET', '/stock/entries').length;
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await within(dialog).findByText(/Kayıt yapılmış olabilir/);
    expect(api.find('GET', '/stock/entries').length).toBeGreaterThan(reads);
    await user.keyboard('{Escape}');
    const confirm = await screen.findByRole('dialog', { name: 'Sunucudan yanıt alınamadı.' });
    await user.click(within(confirm).getByRole('button', { name: 'Vazgeç' }));
    await waitFor(() => expect(confirm).not.toBeInTheDocument());
    await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
    await user.click(await screen.findByRole('button', { name: 'Kapat' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', '/stock/entries')).toHaveLength(1);
  });

  it('filtrelenen depoyu yeni kayda taşır', async () => {
    const { dialog } = await openEntryDialog(userEvent.setup(), '&depo=' + WH_BAR);
    expect(within(dialog).getByRole('combobox', { name: /Depo/ })).toHaveTextContent('Bar deposu');
  });

  it('şube dışında veya arşivde kalan depoyu seçmez, çok şubede ilk depoyu tahmin etmez', () => {
    const other = { ...warehouses.items[0], branchId: 'other', id: 'outside' };
    const scope = { branchId: BRANCH_ID, warehouses: [...warehouses.items, other, { ...other, branchId: BRANCH_ID, id: 'archived', archived: true }] };
    expect(initialWarehouse(scope, 'outside')).toBe('');
    expect(initialWarehouse(scope, 'archived')).toBe('');
    expect(initialWarehouse(scope, '')).toBe(WH_MAIN);
    expect(initialWarehouse({ ...scope, branchId: '' }, '')).toBe('');
    expect(initialWarehouse({ ...scope, branchId: '' }, 'outside')).toBe('outside');
    // Tek şubesi olan kişide şube seçilmemiş olsa da satış deposu hazır gelir.
    const own = scope.warehouses.filter((w) => w.branchId === scope.branchId);
    expect(own.length).toBeGreaterThan(1);
    expect(initialWarehouse({ warehouses: own, branchId: '' }, '')).toBe(WH_MAIN);
  });

  it('barkod okuyucu ürünü seçer ve yeni satır açar; bilinmeyen barkod uyarır', async () => {
    const user = userEvent.setup();
    const { api, dialog, first } = await openEntryDialog(user);
    // Seçili şubenin satış deposu hazır gelir; ürünler o deponun işletmesinden okunur.
    expect(api.find('GET', '/stock/products/lookup')[0].query.get('businessId')).toBe(BUSINESS_ID);

    // Barkod okuyucu klavye gibi yazar ve Enter gönderir: ürün seçilir, yeni satır açılır.
    await user.click(first);
    await user.paste('86900017');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));
    expect(within(dialog).getByLabelText('1. satır marka')).toHaveValue('Söke');

    // Bilinmeyen barkod ürün seçmez, uyarır.
    await user.click(within(dialog).getByLabelText('2. ürün'));
    await user.paste('869999');
    await user.keyboard('{Enter}');
    expect(within(dialog).getByText('"869999" barkodlu ürün bulunamadı.')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('3. ürün')).toBeNull();
  });

  it('birim çevrilir, satır tutarı hesaplanır ve giriş kaydedilir', async () => {
    const user = userEvent.setup();
    const { api, dialog, first } = await openEntryDialog(user);
    // Stok koduyla da seçilir (büyük küçük harf ayrımı yok).
    await user.click(first);
    await user.paste('stk-0001');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(first).toHaveValue('Un'));

    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    expect(within(dialog).getByText('Un: miktarı sıfırdan büyük bir sayı olarak girin.')).toBeInTheDocument();

    // Gösterim birimi (kg) hazır seçilidir; 25 kg x 30,00 TL = 750,00 TL.
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '25');
    await user.type(within(dialog).getByLabelText('1. satır birim fiyat'), '30');
    expect(within(dialog).getByLabelText('1. satır tutarı')).toHaveTextContent(/750,00/);
    // Son alış 0,025 TL/g = 25 TL/kg; yeni fiyat yüzde 20 fazla.
    expect(within(dialog).getByText('Son alışa göre +%20')).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('Fatura no'));
    await user.paste('A-779');

    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries')).toHaveLength(1));
    const body = api.find('POST', '/stock/entries')[0].body as Record<string, unknown>;
    expect(body).toMatchObject({
      warehouseId: WH_MAIN,
      supplierName: null,
      invoiceNo: 'A-779',
      note: null,
      lines: [{ productId: 'p-un', quantity: 25, unitId: 'u-kg', unitPrice: 3000, brand: 'Söke' }],
    });
    expect(body.entryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('giriş satırına tıklayınca ayrıntı açılır; iptal gerekçe ister', async () => {
    const user = userEvent.setup();
    const line = {
      id: 'l-1', entryId: 'e-1', entryDate: '2026-12-10', status: 'ACTIVE', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', brand: 'Söke', quantity: 25, unit: 'kg', baseQuantity: 25000, baseUnit: 'g',
      unitPrice: 2500, exactUnitPrice: 2500.000001, lineTotal: 62500, baseCost: 2.5, previousCost: null, warehouseId: WH_MAIN, warehouseName: 'Ana depo', branchId: BRANCH_ID, branchName: 'Kadıköy', supplierName: 'Güven Toptan', invoiceNo: 'A-778', note: null,
      createdByName: 'Ali Kaya', createdAt: '2026-12-10T08:00:00Z',
    };
    const detail = {
      id: 'e-1', entryDate: '2026-12-10', status: 'ACTIVE', branchId: BRANCH_ID, branchName: 'Kadıköy', warehouseId: WH_MAIN, warehouseName: 'Ana depo', supplierName: 'Güven Toptan', invoiceNo: 'A-778', note: null, totalAmount: 62500,
      createdByName: 'Ali Kaya', createdAt: '2026-12-10T08:00:00Z', cancelledAt: null, cancelledByName: null, cancelReason: null, canCancel: true, lines: [line],
    };
    const { api } = renderApp('/panel/stok/giris', {
      ...signedIn,
      routes: {
        ...baseRoutes(stockAccess()),
        'GET /stock/entries': { ...entries, count: 1, items: [line], total: { lineCount: 1, entryCount: 1, amount: 62500 } },
        'GET /stock/entries/e-1': detail,
        'POST /stock/entries/e-1/cancel': { ...detail, status: 'CANCELLED' },
      },
    });
    const table = await screen.findByRole('table', { name: 'Stok girişleri' });
    expect(within(screen.getByRole('region', { name: 'Giriş tutarı' })).getByText(/625,00/)).toBeInTheDocument();
    expect(table).toHaveTextContent('25,00000001');
    await user.click(within(table).getByText('Un'));
    const dialog = await screen.findByRole('dialog', { name: 'Stok girişi ayrıntısı' });
    expect(await within(dialog).findByText('25.000 g')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('25,00000001');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi iptal et' }));
    const confirm = await screen.findByRole('dialog', { name: 'Stok girişi iptal edilsin mi?' });
    expect(within(confirm).getByRole('button', { name: 'Girişi iptal et' })).toBeDisabled();
    await user.click(within(confirm).getByLabelText(/Gerekçe/));
    await user.paste('Yanlış depoya girildi');
    await user.click(within(confirm).getByRole('button', { name: 'Girişi iptal et' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries/e-1/cancel')).toHaveLength(1));
    expect(api.find('POST', '/stock/entries/e-1/cancel')[0].body).toEqual({ reason: 'Yanlış depoya girildi' });
  });
});

describe('stok hareketleri ve tanımlar', () => {
  it('hareket defteri tür sayılarıyla listelenir; tür süzgeci sorguya eklenir', async () => {
    const user = userEvent.setup();
    const list = {
      from: '2026-11-14', to: '2026-12-13', page: 1, pageSize: 100, count: 2,
      items: [movement(), movement({ id: 'm-2', type: 'ADJUSTMENT', typeLabel: 'Elle düzeltme', quantity: -500, balanceAfter: 27500, enteredQuantity: 500, enteredUnit: 'g', reasonCode: 'COUNT_DIFF', reasonLabel: 'Sayım farkı', note: 'Akşam sayımı', value: null })],
      byType: [
        { type: 'PURCHASE', label: 'Stok girişi', count: 1, quantity: 25000 },
        { type: 'ADJUSTMENT', label: 'Elle düzeltme', count: 1, quantity: -500 },
      ],
      types: [
        { type: 'PURCHASE', label: 'Stok girişi', reserved: false },
        { type: 'ADJUSTMENT', label: 'Elle düzeltme', reserved: false },
      ],
    };
    const { api } = renderApp('/panel/stok/hareketler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/movements': list } });
    const table = await screen.findByRole('table', { name: 'Stok hareketleri' });
    expect(within(table).getByText('-500 g')).toBeInTheDocument();
    expect(within(table).getByText('Sayım farkı · Akşam sayımı')).toBeInTheDocument();
    expect(within(table).getByText('27.500 g')).toBeInTheDocument();
    await user.click(screen.getByText('Elle düzeltme: 1'));
    await waitFor(() => expect(api.find('GET', '/stock/movements').some((c) => c.query.get('types') === 'ADJUSTMENT')).toBe(true));
    expect(screen.getByTestId('location').dataset.search).toContain('tur=ADJUSTMENT');
  });

  it('hareketler: tarih aralığı ve arama sorguya yazılır; ters aralık istenmez', async () => {
    const user = userEvent.setup();
    const list = { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 1, items: [movement()], byType: [], types: [] };
    const { api } = renderApp('/panel/stok/hareketler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/movements': list } });
    await screen.findByRole('table', { name: 'Stok hareketleri' });
    const last = () => Object.fromEntries(api.find('GET', '/stock/movements').at(-1)!.query);
    fireEvent.change(screen.getByLabelText('Başlangıç'), { target: { value: '2026-11-05' } });
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-11-05' }));
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '2026-11-20' } });
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-11-05', to: '2026-11-20' }));
    await user.type(screen.getByLabelText('Ara'), 'akşam sayımı');
    await waitFor(() => expect(last()).toMatchObject({ from: '2026-11-05', to: '2026-11-20', q: 'akşam sayımı' }));
    fireEvent.change(screen.getByLabelText('Bitiş'), { target: { value: '2026-11-01' } });
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(api.find('GET', '/stock/movements').some((c) => c.query.get('to') === '2026-11-01')).toBe(false);
  });

  it('tanımlar: satış deposu değiştirmek onay ister; şubede tek satış deposu olduğu anlatılır', async () => {
    const user = userEvent.setup();
    const { api } = renderApp('/panel/stok/tanimlar', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'PATCH /stock/warehouses/w-bar': { ...warehouses.items[1], isSales: true } } });
    const table = await screen.findByRole('table', { name: 'Depolar' });
    expect(screen.getByText(/Her şubede tam bir satış deposu bulunur/)).toBeInTheDocument();
    const main = within(table).getByText('Ana depo').closest('tr')!;
    // Satış deposu arşivlenemez ve yeniden satış deposu yapılamaz.
    expect(within(main).queryByRole('button', { name: 'Arşivle' })).toBeNull();
    const bar = within(table).getByText('Bar deposu').closest('tr')!;
    await user.click(within(bar).getByRole('button', { name: 'Satış deposu yap' }));
    const confirm = await screen.findByRole('dialog', { name: 'Satış deposu değişsin mi?' });
    expect(api.find('PATCH', '/stock/warehouses/w-bar')).toHaveLength(0);
    await user.click(within(confirm).getByRole('button', { name: 'Satış deposu yap' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/warehouses/w-bar')).toHaveLength(1));
    expect(api.find('PATCH', '/stock/warehouses/w-bar')[0].body).toEqual({ isSales: true });

    // Birimler sekmesi: hazır birim arşivlenemez, özel birim arşivlenebilir.
    await user.click(screen.getByRole('tab', { name: 'Birimler' }));
    const unitsTable = await screen.findByRole('table', { name: 'Stok birimleri' });
    expect(within(within(unitsTable).getByText('Gram').closest('tr')!).queryByRole('button', { name: 'Arşivle' })).toBeNull();
    expect(within(within(unitsTable).getByText('Koli').closest('tr')!).getByRole('button', { name: 'Arşivle' })).toBeInTheDocument();
    expect(screen.getByTestId('location').dataset.search).toBe('?sekme=birimler');
  });

  it('kamera ile barkod okutma yalnızca tarayıcı desteklediğinde sunulur', () => {
    expect(cameraScanSupported()).toBe(false);
    (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector = class {
      detect() {
        return Promise.resolve([]);
      }
    };
    // Kamera erişimi (mediaDevices) olmayan ortamda yine sunulmaz.
    expect(cameraScanSupported()).toBe(!!globalThis.navigator?.mediaDevices?.getUserMedia);
  });
});
