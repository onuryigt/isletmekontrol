/** Yarım kalan yeni kayıt: pencere kapanınca yazılan kaybolmaz, yeniden açılınca sorulur. */
import { onlineManager } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { BRANCH_ID, BUSINESS_ID, gate, reply, signedInRoutes, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes as denetimRoutes, managerAccess } from '../inspections/fixtures';
import { baseRoutes, lookup, productList, signedIn, stockAccess, wasteList, WH_MAIN } from './fixtures';

afterEach(() => onlineManager.setOnline(true));

const KEPT = () => Object.keys(localStorage).filter((k) => k.startsWith('ik.formDraft.'));
const BANNER = /Yarım kalan kaydınız var/;
const user = userEvent.setup({ delay: null });

const entries = { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: [], canCreate: true };

async function openForm(button: string, title: string) {
  await user.click((await screen.findAllByRole('button', { name: button }))[0]);
  return screen.findByRole('dialog', { name: title });
}
async function shut(dialog: HTMLElement) {
  await user.click(within(dialog).getByRole('button', { name: 'Vazgeç' }));
  await waitFor(() => expect(dialog).not.toBeInTheDocument());
}
async function pickFlour(dialog: HTMLElement, label = '1. ürün') {
  const field = await within(dialog).findByLabelText(label);
  await user.click(field);
  await user.paste('stk-0001');
  await user.keyboard('{Enter}');
  await waitFor(() => expect(field).toHaveValue('Un'));
}

describe('yarım kalan stok girişi', () => {
  const start = (create: Route = { id: 'e-9' }) =>
    renderApp(`/panel/stok/giris?sube=${BRANCH_ID}`, {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/entries': entries, 'GET /stock/products/lookup': lookup, 'POST /stock/entries': create },
    });
  const open = () => openForm('Stok girişi yap', 'Stok girişi');

  it('kapanan pencerede yazılanlar sürdürülür; kaydedilince taslak kalmaz', async () => {
    const { api } = start();
    let dialog = await open();
    expect(within(dialog).queryByText(BANNER)).not.toBeInTheDocument();
    expect(KEPT()).toHaveLength(0);
    await pickFlour(dialog);
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    await user.type(within(dialog).getByLabelText('Fatura no'), 'A-77');
    await shut(dialog);
    expect(KEPT()).toHaveLength(1);

    dialog = await open();
    expect(await within(dialog).findByText(BANNER)).not.toHaveTextContent('Gönderilmişti');
    expect(within(dialog).getByLabelText('Fatura no')).toHaveValue('');
    await user.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(within(dialog).queryByText(BANNER)).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Fatura no')).toHaveValue('A-77');
    expect(within(dialog).getByLabelText('1. ürün')).toHaveValue('Un');
    expect(within(dialog).getByLabelText('1. satır miktar')).toHaveValue('2');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', '/stock/entries')[0].body).toMatchObject({ warehouseId: WH_MAIN, invoiceNo: 'A-77', lines: [{ productId: 'p-un', quantity: 2 }] });
    expect(KEPT()).toHaveLength(0);
  });

  it('karar verilmeden yazılan eskisini ezmez; Sil deyince yenisi saklanır', async () => {
    start();
    let dialog = await open();
    await user.type(within(dialog).getByLabelText('Fatura no'), 'ESKI');
    await shut(dialog);
    dialog = await open();
    await user.type(within(dialog).getByLabelText('Fatura no'), 'YENI');
    expect(within(dialog).getByText(BANNER)).toHaveTextContent('Karar verene kadar yeni yazdıklarınız saklanmaz');
    expect(localStorage.getItem(KEPT()[0])).toContain('ESKI');
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }));
    expect(localStorage.getItem(KEPT()[0])).toContain('YENI');
    await user.clear(within(dialog).getByLabelText('Fatura no'));
    expect(KEPT()).toHaveLength(0);
  });

  it('gönderilip yanıtı gelmeyen kayıtta önce listeye bakması söylenir; reddedilende söylenmez', async () => {
    const held = gate(reply(400, { statusCode: 400, message: 'Miktar hatalı.' }));
    start(held.route);
    const dialog = await open();
    await pickFlour(dialog);
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    // Yanıt beklenirken sekme kapanabilir: taslak "gönderildi" diye saklıdır.
    await waitFor(() => expect(localStorage.getItem(KEPT()[0])).toContain('"sent":true'));
    held.open();
    expect(await within(dialog).findByText('Miktar hatalı.')).toBeInTheDocument();
    expect(localStorage.getItem(KEPT()[0])).not.toContain('"sent":true');
    localStorage.setItem(KEPT()[0], localStorage.getItem(KEPT()[0])!.replace(/}$/, ',"sent":true}'));
    await shut(dialog);
    expect(within(await open()).getByText(BANNER)).toHaveTextContent('önce listede olup olmadığına bakın');
  });

  it('yanıtı kaybolan kayıt sürdürülünce aynı istek kimliğiyle gider; uyarı ve kimlik yenilemede de kalır', async () => {
    const first = start(() => reply(503, { message: 'Yanıt yok' }));
    let dialog = await open();
    await pickFlour(dialog);
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await within(dialog).findByText(/Yanıt yok/);
    const id = (first.api.find('POST', '/stock/entries')[0].body as { clientRequestId: string }).clientRequestId;
    first.unmount();
    // İki kez yenilenir: sürdürmek de sonraki ret de uyarıyı ve kimliği silmez.
    for (const last of [false, true]) {
      const again = start(reply(403, { statusCode: 403, message: 'Yetkiniz yok.' }));
      dialog = await open();
      expect(within(dialog).getByText(BANNER)).toHaveTextContent('önce listede olup olmadığına bakın');
      await user.click(within(dialog).getByRole('button', { name: 'Devam et' }));
      expect(within(dialog).getByText(/önce listede olup olmadığına bakın/)).toBeVisible();
      if (last) {
        await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
        await within(dialog).findByText('Yetkiniz yok.');
        expect(again.api.find('POST', '/stock/entries')[0].body).toMatchObject({ clientRequestId: id });
      }
      expect(JSON.parse(localStorage.getItem(KEPT()[0])!)).toMatchObject({ sent: true, id });
      again.unmount();
    }
  });

  it('bağlantı yokken form kilitlenmez; kayıt gitmediği için "gönderilmişti" denmez', async () => {
    const { api } = start();
    const dialog = await open();
    await pickFlour(dialog);
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    onlineManager.setOnline(false);
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await within(dialog).findByText(/Sunucuya ulaşılamadı/);
    expect(api.find('POST', '/stock/entries')).toHaveLength(0);
    expect(localStorage.getItem(KEPT()[0])).not.toContain('"sent":true');
    await shut(dialog);
  });

  it('başka sekmede gönderilip sonucu beklenen taslak ezilmez; yazılan gün saklanır', async () => {
    start();
    const dialog = await open();
    await user.type(within(dialog).getByLabelText('Fatura no'), 'A');
    const own = JSON.parse(localStorage.getItem(KEPT()[0])!);
    expect(own.v.entryDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const other = JSON.stringify({ ...own, sent: true });
    localStorage.setItem(KEPT()[0], other);
    await user.type(within(dialog).getByLabelText('Fatura no'), 'B');
    expect(localStorage.getItem(KEPT()[0])).toBe(other);
  });

  it('bir haftadan eski ya da bozuk taslak sorulmaz', async () => {
    start();
    let dialog = await open();
    await user.type(within(dialog).getByLabelText('Fatura no'), 'A-77');
    await shut(dialog);
    const key = KEPT()[0];
    localStorage.setItem(key, localStorage.getItem(key)!.replace(/"at":"[^"]+"/, `"at":"${new Date(Date.now() - 8 * 86_400_000).toISOString()}"`));
    dialog = await open();
    expect(within(dialog).queryByText(BANNER)).not.toBeInTheDocument();
    expect(KEPT()).toHaveLength(0);
    await shut(dialog);
    localStorage.setItem(key, '{bozuk');
    expect(within(await open()).queryByText(BANNER)).not.toBeInTheDocument();
  });
});

describe('öteki uzun formlar', () => {
  const range = { from: '2026-12-01', to: '2026-12-13' };
  const supplier = { id: 's-1', name: 'Güven Toptan', businessId: BUSINESS_ID, email: null, schedule: null };
  const forms: { ad: string; path: string; routes: Record<string, unknown>; button: string; title: string; product?: string; qty?: string }[] = [
    {
      ad: 'satın alma siparişi', path: '/panel/stok/satin-alma?sekme=siparisler', button: 'Yeni sipariş', title: 'Yeni sipariş',
      routes: {
        'GET /purchasing/meta': {
          businesses: [{ id: BUSINESS_ID, name: 'Yılmaz Kafe', settings: { approvalLimit: null, coverDays: 7, historyDays: 28, priceTolerance: 20 }, canManage: true }],
          warehouses: [{ id: WH_MAIN, name: 'Ana depo', branchId: BRANCH_ID, businessId: BUSINESS_ID, isSales: true, branchName: 'Kadıköy' }],
          suppliers: [supplier], branches: [{ id: BRANCH_ID, name: 'Kadıköy', businessId: BUSINESS_ID }], statuses: { request: {}, order: {}, source: {} }, can: { request: true, manage: true, receive: true, prices: true },
        },
        'GET /purchasing/summary': {
          range: { from: '2026-09-21', to: '2026-12-20' }, orderedAmount: 0, receivedAmount: 0, openOrders: 0, overdueOrders: 0, unmatchedOrders: 0, pendingRequests: 0, approvedRequests: 0, draftOrders: 0, topSuppliers: [], attention: [],
        },
        'GET /purchasing/orders': { items: [], counts: { open: 0, overdue: 0, unmatched: 0, drafts: 0 } },
      },
    },
    {
      ad: 'depo transferi', path: `/panel/stok/transfer?sube=${BRANCH_ID}`, button: 'Transfer yap', title: 'Depo transferi',
      routes: { 'GET /stock/transfers': { ...range, items: [], groups: null, total: { count: 0, amount: 0, inTransit: 0 }, canCreate: true }, 'GET /stock/transfers/targets': { items: [], financeActive: false } },
    },
    {
      ad: 'ürün talebi', path: `/panel/stok/urun-talepleri?sube=${BRANCH_ID}`, button: 'Yeni talep', title: 'Yeni ürün talebi',
      routes: { 'GET /stock/product-requests': { ...range, items: [], total: { count: 0, pending: 0, approved: 0, shipped: 0 }, canCreate: true, canSupply: false }, 'GET /stock/product-requests/sources': { items: [] } },
    },
    {
      ad: 'zayi', path: `/panel/stok/zayi?sube=${BRANCH_ID}`, button: 'Zayi kaydet', title: 'Zayi kaydı', product: '1. ürün', qty: '1. satır miktar',
      routes: { 'GET /stock/wastes': wasteList({ items: [], count: 0 }), 'GET /stock/waste-reasons': { canManage: false, items: [] } },
    },
    {
      ad: 'reçete', path: '/panel/stok/receteler', button: 'Reçete ekle', title: 'Menü ürünü reçetesi', product: 'Ana malzemeler: 1. malzeme', qty: 'Ana malzemeler: 1. satır miktar',
      routes: { 'GET /stock/recipes': { items: [], total: { count: 0, withRecipe: 0, missing: 0, ignored: 0 }, canManage: true }, 'GET /stock/recipes/sale-products': { items: [] } },
    },
  ];
  it.each(forms)('$ad: kapanınca yazılan kalır, sürdürülür', async ({ path, routes, button, title, product, qty }) => {
    renderApp(path, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products/lookup': lookup, ...routes } });
    let dialog = await openForm(button, title);
    if (product) {
      await pickFlour(dialog, product);
      await user.type(within(dialog).getByLabelText(qty!), '3');
    } else await user.type(await within(dialog).findByLabelText('Not'), 'Cuma sabahına');
    await shut(dialog);
    dialog = await openForm(button, title);
    await user.click(await within(dialog).findByRole('button', { name: 'Devam et' }));
    if (product) {
      expect(await within(dialog).findByLabelText(product)).toHaveValue('Un');
      expect(within(dialog).getByLabelText(qty!)).toHaveValue('3');
    } else expect(within(dialog).getByLabelText('Not')).toHaveValue('Cuma sabahına');
  });

  it('stok kartı: kapanınca yazılan kalır, sürdürülür', async () => {
    renderApp('/panel/stok/urunler', { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList({ items: [] }), 'GET /stock/categories': { canManage: true, items: [] } } });
    let dialog = await openForm('Ürün ekle', 'Ürün kartı ekle');
    await user.type(within(dialog).getByRole('textbox', { name: /Ürün adı/ }), 'Badem sütü');
    await shut(dialog);
    dialog = await openForm('Ürün ekle', 'Ürün kartı ekle');
    await user.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(within(dialog).getByRole('textbox', { name: /Ürün adı/ })).toHaveValue('Badem sütü');
  });

  it('yanıtı kaybolan sipariş sayfa yenilendikten sonra da aynı istek kimliğiyle gider', async () => {
    const order = forms[0];
    const ids: string[] = [];
    for (const again of [false, true]) {
      const view = renderApp(order.path, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products/lookup': lookup, ...order.routes, 'POST /purchasing/orders': reply(503, { message: 'Yanıt yok' }) } });
      const dialog = await openForm(order.button, order.title);
      if (again) await user.click(await within(dialog).findByRole('button', { name: 'Devam et' }));
      else {
        await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
        await user.click(await screen.findByRole('option', { name: /Güven Toptan/ }));
        await pickFlour(dialog);
        await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
      }
      await user.click(within(dialog).getByRole('button', { name: 'Taslak sipariş oluştur' }));
      await within(dialog).findByText(/ikinci kayıt açılmaz/);
      ids.push((view.api.find('POST', '/purchasing/orders')[0].body as { clientRequestId: string }).clientRequestId);
      view.unmount();
    }
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
  });

  it('sipariş bağlantı yokken kilitlenmez', async () => {
    const order = forms[0];
    renderApp(order.path, { ...signedIn, routes: { ...baseRoutes(stockAccess()), 'GET /stock/products/lookup': lookup, ...order.routes } });
    const dialog = await openForm(order.button, order.title);
    await user.click(within(dialog).getByRole('combobox', { name: /Tedarikçi/ }));
    await user.click(await screen.findByRole('option', { name: /Güven Toptan/ }));
    await pickFlour(dialog);
    await user.type(within(dialog).getByLabelText('1. satır miktar'), '2');
    onlineManager.setOnline(false);
    await user.click(within(dialog).getByRole('button', { name: 'Taslak sipariş oluştur' }));
    await within(dialog).findByText(/Sunucuya ulaşılamadı/);
    await shut(dialog);
  });

  it('şubelere mesaj: yazı geri gelir, gönderilince taslak kalmaz', async () => {
    const { api } = renderApp('/panel/sube-yazismalari?yeni=1', {
      ...signedIn,
      routes: {
        ...signedInRoutes(stockAccess()),
        'GET /hq-messages': { items: [], counts: { open: 0, unread: 0, waitingOnMe: 0, overdue: 0 }, sides: ['HQ'] },
        'GET /hq-messages/branches': { items: [{ id: BRANCH_ID, name: 'Kadıköy', side: 'HQ' }] },
        'POST /hq-messages': { items: [], count: 2 },
      },
    });
    let dialog = await screen.findByRole('dialog', { name: 'Şubelere yazın' });
    await user.type(within(dialog).getByRole('textbox', { name: /Konu/ }), 'Hafta sonu');
    await user.type(within(dialog).getByRole('textbox', { name: /Mesaj/ }), 'Afişleri asın.');
    await shut(dialog);
    dialog = await openForm('Yeni yazışma', 'Şubelere yazın');
    await user.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(within(dialog).getByRole('textbox', { name: /Mesaj/ })).toHaveValue('Afişleri asın.');
    await user.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(api.find('POST', '/hq-messages')).toHaveLength(1);
    expect(KEPT()).toHaveLength(0);
  });

  it('denetim formu: kapanınca yazılan kalır, sürdürülür', async () => {
    renderApp('/panel/denetimler/formlar', { ...signedIn, routes: { ...denetimRoutes(managerAccess()), 'GET /inspections/forms': { canEdit: true, items: [] }, 'GET /inspections/questions': { items: [] } } });
    let dialog = await openForm('Yeni form', 'Yeni denetim formu');
    await user.type(within(dialog).getByRole('textbox', { name: /Form adı/ }), 'Açılış');
    await shut(dialog);
    dialog = await openForm('Yeni form', 'Yeni denetim formu');
    await user.click(within(dialog).getByRole('button', { name: 'Devam et' }));
    expect(within(dialog).getByRole('textbox', { name: /Form adı/ })).toHaveValue('Açılış');
  });
});
