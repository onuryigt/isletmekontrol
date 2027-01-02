import { ApiError } from '../../../api/client';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { PosApi } from '../posApi';
import { OrderForm } from './OrderForm';
import type { Board } from './types';

const customersWithAddress = [{ id: 'client1', name: 'Ece', phone: '905000000000', addresses: [{ id: 'home', address: 'Ev adresi' }] }];
async function selectAddress() {
  fireEvent.click(await screen.findByRole('button', { name:'Bu adrese gönder' }));
}

function mount(customers: unknown[] = customersWithAddress, done = vi.fn(), get: unknown = async () => [], phone = '') {
  const post = vi.fn(async (path: string, _data?: { clientOpId?: string }) => path === '/customers' ? customers : { id: 'order', duplicate: false });
  const menu = {
    items: [{ id: 'tea', name: 'Çay', code:'C-01', barcode:'123456', barcodes:['987654'], price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' },
      { id: 'coffee', name: 'Kahve', price: 10000, groupIds: ['size'], kind: 'ITEM', saleUnit: 'PIECE' }],
    categories: [], notePresets: [],
    optionGroups: [{ id: 'size', name: 'Boy', kind: 'SINGLE', minSelect: 1, maxSelect: 1, allowRepeat: false,
      options: [{ id: 'big', name: 'Büyük', priceDelta: 2500, isDefault: false }] }],
  };
  const api = { menu: async () => menu, post, get } as unknown as PosApi['delivery'];
  const b = { platforms: [], branch: { phone: true } } as unknown as Board;
  render(<OrderForm api={api} b={b} phone={phone} remote={false} done={done} />);
  return post;
}

it('ürünü doğrudan ekler, yalnız dokunulan satırın notunu değiştirir', async () => {
  const post = mount();
  await selectAddress();
  const tea = await screen.findByRole('button', { name: /Çay/ });
  fireEvent.click(tea);
  fireEvent.click(tea);
  expect(screen.queryByRole('dialog')).toBeNull();
  const lines = screen.getAllByRole('button', { name: /1 × Çay/ });
  expect(lines).toHaveLength(2);
  fireEvent.click(lines[1]);
  const dialog = within(await screen.findByRole('dialog'));
  fireEvent.change(dialog.getByRole('textbox', { name: 'Kalem notu' }), { target: { value: 'Açık' } });
  fireEvent.click(dialog.getByRole('button', { name: /Kaydet/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(lines[1]).toHaveTextContent('Açık');
  fireEvent.click(screen.getByRole('button', { name: /Siparişi aç/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ items: [
    { menuItemId: 'tea', quantity: 1 }, expect.objectContaining({ menuItemId: 'tea', note: 'Açık', quantity: 1 })
  ] })));
});

it('zorunlu ürün seçimini sorar, not düzenlenirken fiyat farkını korur', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: /Kahve/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('button', { name: /Ekle/ })).toBeDisabled();
  fireEvent.click(dialog.getByText('Büyük'));
  fireEvent.click(dialog.getByRole('button', { name: /Ekle/ }));
  const line = await screen.findByRole('button', { name: /1 × Kahve/ });
  expect(line).toHaveTextContent('125');
  fireEvent.click(line);
  const edit = within(await screen.findByRole('dialog'));
  fireEvent.change(edit.getByRole('textbox', { name: 'Kalem notu' }), { target: { value: 'Sıcak' } });
  fireEvent.click(edit.getByRole('button', { name: /Kaydet/ }));
  expect(line).toHaveTextContent('Sıcak');
  expect(line).toHaveTextContent('125');
});

it('kendi kurye ataması kapalıyken bağlı dış servisi bağımsız seçer', async () => {
  const post = vi.fn(async (path: string) => path === '/customers' ? customersWithAddress : { id: 'new' });
  const api = { post, get: vi.fn(), menu: async () => ({
    items: [{ id: 'tea', name: 'Çay', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }],
    notePresets: [], optionGroups: [],
  }) } as unknown as PosApi['delivery'];
  const b = { platforms: [{ platform: 'MAXIJETT', state: 'OPEN' }], branch: { phone: true, assign: false, scheduledOrders: false } } as unknown as Board;
  render(<OrderForm api={api} b={b} phone="" remote={false} done={vi.fn()} />);
  await selectAddress();
  expect(screen.queryByLabelText('Teslim saati')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Teslim saati ekle' })).toBeNull();
  fireEvent.change(screen.getByLabelText(/Teslimatı yapan/), { target: { value: 'MAXIJETT' } });
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  fireEvent.click(screen.getByRole('button', { name: /Siparişi aç/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ courier: 'MAXIJETT' })));
});

it.each(['gizli', 'boş', 'seçili', 'kaldırıldı'])('telefon siparişi teslim saati %s', async state => {
  const post = mount();
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  expect(screen.queryByLabelText('Teslim saati')).toBeNull();
  const time = '2030-05-14T18:30';
  if (state !== 'gizli') {
    fireEvent.click(screen.getByRole('button', { name: 'Teslim saati ekle' }));
    const field = screen.getByLabelText('Teslim saati');
    expect(field).not.toBeRequired();
    if (state !== 'boş') fireEvent.change(field, { target: { value: time } });
    if (state === 'kaldırıldı') fireEvent.click(screen.getByRole('button', { name: 'Teslim saatini kaldır' }));
  }
  fireEvent.click(screen.getByRole('button', { name: /Siparişi aç/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({
    promisedLocal: state === 'seçili' ? time : undefined,
  })));
});

it('telefon siparişinde kilogramı zorunlu alır, düzenleyince kuruşa yuvarlar', async () => {
  const post = vi.fn(async (path: string) => path === '/customers' ? customersWithAddress : { id: 'order' });
  const api = { post, menu: async () => ({
    items: [{ id: 'kg', name: 'Baklava', price: 10001, groupIds: [], kind: 'ITEM', saleUnit: 'KG' }],
    optionGroups: [], notePresets: [], categories: [],
  }) } as unknown as PosApi['delivery'];
  const b = { platforms: [], branch: { phone: true } } as unknown as Board;
  render(<OrderForm api={api} b={b} phone="" remote={false} done={vi.fn()} />);
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /Baklava/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('button', { name: /^Ekle/ })).toBeDisabled();
  fireEvent.change(dialog.getByLabelText('Miktar (kg)'), { target: { value: '1.500' } });
  expect(dialog.getByRole('button', { name: /^Ekle/ })).toBeDisabled();
  expect(screen.queryByText('1500 kg')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1,500 kg' }));
  expect(dialog.getByLabelText('Miktar (kg)')).toHaveValue('1,500');
  fireEvent.change(dialog.getByLabelText('Miktar (kg)'), { target: { value: '0,250' } });
  fireEvent.click(dialog.getByRole('button', { name: /^Ekle/ }));
  const row = await screen.findByRole('button', { name: /0,250 kg × Baklava/ });
  fireEvent.click(row);
  const edit = within(await screen.findByRole('dialog'));
  fireEvent.change(edit.getByLabelText('Miktar (kg)'), { target: { value: '500 g' } });
  fireEvent.click(edit.getByRole('button', { name: /Kaydet/ }));
  const submit = await screen.findByRole('button', { name: /Siparişi aç/ });
  expect(submit).toHaveTextContent('50,01');
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({
    items: [expect.objectContaining({ menuItemId: 'kg', quantity: 0.5 })],
  })));
});

it('tekrarda eski çevrimiçi tahsilat yeni siparişe taşınmaz', async () => {
  const post = mount([{ id: 'customer', name: 'Örnek', addresses: [], last: {
    paymentChannel: 'ONLINE', ticket: { orderType: 'TAKEAWAY', total: 3000 },
    items: [{ menuItemId: 'tea', quantity: 1 }],
  } }]);
  fireEvent.click(await screen.findByText('Aynısını tekrarla'));
  const submit = await screen.findByRole('button', { name: /Siparişi aç.*30,00/ });
  expect(submit).toBeDisabled();
  expect(screen.getByText(/Önceki ödeme aktarılmadı/)).toBeVisible();
  fireEvent.submit(submit.closest('form')!);
  expect(post).not.toHaveBeenCalledWith('/orders', expect.anything());
  fireEvent.change(screen.getByRole('combobox', { name: 'Ödeme' }), { target: { value: 'CARD' } });
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ paymentChannel: 'CARD' })));
});

it('geçmişteki bir siparişi seçip tekrarlar; kasadaki adisyonda tekrar düğmesi çıkmaz', async () => {
  const old = { ticketId: 't2', number: 7, at: '2026-12-01T10:00:00Z', status: 'PAID', total: 6000, items: [{ name: 'Çay', quantity: 2 }],
    repeat: { items: [{ menuItemId: 'tea', quantity: 2 }], addressId: 'home', paymentChannel: 'CASH', note: 'Zile basma', ticket: { orderType: 'DELIVERY', total: 6000 } } };
  const get = vi.fn(async (path: string) => path.startsWith('/customers/') ? { history: path.includes('page=1')
    ? { page: 1, pageSize: 5, count: 6, orders: [old] }
    : { page: 0, pageSize: 5, count: 6, orders: [{ ticketId: 't1', number: 8, at: '2026-12-02T10:00:00Z', status: 'PAID', total: 3000, items: [{ name: 'Kahve', quantity: 1 }], repeat: null }] } } : []);
  const post = mount([{ ...customersWithAddress[0], last: { items: [{ menuItemId: 'tea', quantity: 1 }], paymentChannel: 'CASH', note: '', createdAt: '2026-12-02T10:00:00Z', ticket: { orderType: 'TAKEAWAY', total: 3000 } } }], undefined, get);
  fireEvent.click(await screen.findByRole('button', { name: 'Geçmiş siparişler' }));
  const list = await screen.findByRole('list', { name: 'Ece geçmiş siparişler' });
  expect(within(list).getByText(/1 × Kahve/)).toBeVisible();
  expect(within(list).queryByRole('button', { name: /Bunu tekrarla/ })).toBeNull();
  expect(get).toHaveBeenLastCalledWith('/customers/client1?page=0&pageSize=5');
  fireEvent.click(screen.getByRole('button', { name: 'Daha eski siparişler' }));
  fireEvent.click(await within(list).findByRole('button', { name: /Bunu tekrarla/ }));
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*60,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({
    items: [{ menuItemId: 'tea', quantity: 2 }], customerId: 'client1', addressId: 'home', orderType: 'DELIVERY', note: 'Zile basma', paymentChannel: 'CASH',
  })));
});

it('geçmiş siparişte sayfa değişince, kapanınca ve hatada önceki sayfanın siparişi seçilemez', async () => {
  const order = (n: number) => ({ ticketId: `t${n}`, number: n, at: '2026-12-01T10:00:00Z', status: 'PAID', total: 6000, items: [{ name: 'Çay', quantity: n }],
    repeat: { items: [{ menuItemId: 'tea', quantity: n }], addressId: null, paymentChannel: 'CASH', note: '', ticket: { orderType: 'TAKEAWAY', total: 6000 } } });
  let fail = false;
  const get = vi.fn(async (path: string) => {
    if (!path.startsWith('/customers/')) return [];
    if (fail) throw new Error('Bağlantı yok');
    return { history: { count: 6, orders: [order(path.includes('page=1') ? 2 : 9)] } };
  });
  mount([{ ...customersWithAddress[0], last: null }], undefined, get);
  const toggle = await screen.findByRole('button', { name: 'Geçmiş siparişler' });
  const again = () => screen.queryByRole('button', { name: 'Bunu tekrarla' });
  fireEvent.click(toggle);
  fireEvent.click(await screen.findByRole('button', { name: 'Daha eski siparişler' }));
  expect(again()).toBeNull();
  expect(await screen.findByText(/2 × Çay/)).toBeVisible();
  fail = true;
  fireEvent.click(screen.getByRole('button', { name: 'Daha yeni siparişler' }));
  const retry = await screen.findByRole('button', { name: 'Tekrar dene' });
  expect(again()).toBeNull();
  fail = false;
  fireEvent.click(retry);
  expect(await screen.findByText(/9 × Çay/)).toBeVisible();
  fail = true;
  fireEvent.click(toggle);
  fireEvent.click(toggle);
  expect(again()).toBeNull();
  await screen.findByRole('button', { name: 'Tekrar dene' });
  expect(again()).toBeNull();
});

it('çevrimiçi tahsilat onayı sepet değişince silinir ve yalnız yeni tutarı iletir', async () => {
  const post = mount();
  await selectAddress();
  const add = await screen.findByRole('button', { name: /Çay/ });
  fireEvent.click(add);
  fireEvent.change(screen.getByRole('combobox', { name: 'Ödeme' }), { target: { value: 'ONLINE' } });
  const submit = screen.getByRole('button', { name: /Siparişi aç/ });
  expect(submit).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /30,00/ }));
  expect(submit).toBeEnabled();
  fireEvent.click(add);
  expect(submit).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: /60,00/ })).not.toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: /60,00/ }));
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders',
    expect.objectContaining({ paymentChannel: 'ONLINE', confirmedOnlineKurus: 6000 })));
});


it.each([false, true])('yanıt kaybında tek işlem kimliği ile kayıtlı siparişi gösterir, değişiklik %s', async changed => {
  const done = vi.fn();
  const post = mount(customersWithAddress, done);
  await selectAddress();
  const tea = await screen.findByRole('button', { name: /Çay/ });
  fireEvent.click(tea);
  const submit = screen.getByRole('button', { name: /Siparişi aç/ });
  post.mockRejectedValueOnce(new TypeError('network'));
  fireEvent.click(submit);
  expect(await screen.findByRole('alert')).toHaveTextContent('doğrulanamadı');
  if (changed) {
    fireEvent.click(tea);
    post.mockRejectedValueOnce(new ApiError(409, 'Çakışma', 'DELIVERY_ORDER_CONFLICT', { deliveryId: 'original' }));
  } else post.mockResolvedValueOnce({ id: 'original', duplicate: true });
  fireEvent.click(submit);
  const review = await screen.findByRole('button', { name: 'Kayıtlı siparişi aç' });
  expect(done).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /Siparişi aç/ })).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent(changed ? 'Değişiklikler uygulanmadı' : 'İkinci bir sipariş oluşturulmadı');
  const requests = post.mock.calls.filter(([path]) => path === '/orders');
  expect(requests).toHaveLength(2);
  expect(requests[0][1]?.clientOpId).toBeTruthy();
  expect(requests[1]).toEqual(['/orders', expect.objectContaining({ clientOpId: requests[0][1]?.clientOpId })]);
  fireEvent.click(review);
  expect(done).toHaveBeenCalledWith('original');
});

it('gel-aldan pakete geçerken seçilen numarayla adresleri getirir, adrese kadar siparişi açmaz', async () => {
  const post = mount();
  fireEvent.click(await screen.findByText('Gel-al seç'));
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeEnabled();
  fireEvent.click(screen.getByText('Paket'));
  expect(screen.getByLabelText('Müşteri ara')).toHaveValue(customersWithAddress[0].phone);
  const submit = await screen.findByRole('button', { name: /Siparişi aç.*30,00/ });
  expect(submit).toBeDisabled();
  fireEvent.submit(submit.closest('form')!);
  expect(post).not.toHaveBeenCalledWith('/orders', expect.anything());
  await selectAddress();
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({
    addressId:'home', customerId:'client1', orderType:'DELIVERY'
  })));
});

it('tekrarda süresi bitmiş adresi taşımadan sepeti ve müşteri aramasını korur', async () => {
  const post = mount([{...customersWithAddress[0], last: {
    addressId:'expired', paymentChannel:'CASH', ticket:{orderType:'DELIVERY', total:3000},
    items:[{menuItemId:'tea', quantity:1}],
  }}]);
  fireEvent.click(await screen.findByText('Aynısını tekrarla'));
  expect(screen.getByRole('button',{name:/Siparişi aç/})).toBeDisabled();
  expect(screen.getByText(/Paket için müşteri adresi/)).toBeVisible();
  await selectAddress();
  fireEvent.click(screen.getByRole('button',{name:/Siparişi aç/}));
  await waitFor(()=>expect(post).toHaveBeenCalledWith('/orders',expect.objectContaining({addressId:'home'})));
});

it('kasa ile aynı ürün kodu ve birincil veya ek barkod aramasını kullanır', async()=>{
  mount();
  const search=screen.getByLabelText('Ürün ara');
  await screen.findByRole('button',{name:/Kahve/});
  for(const value of ['c-01','123456','987654']){
    fireEvent.change(search,{target:{value}});
    expect(screen.getByRole('button',{name:/Çay/})).toBeVisible();
    expect(screen.queryByRole('button',{name:/Kahve/})).toBeNull();
  }
});

it('k4-sadakat 4: kalem notunda yalnız ürünün ya da kategorisinin hazır notları çıkar', async () => {
  const menu = {
    categories: [{ id: 'drinks', name: 'İçecek', color: null, sortOrder: 0 }, { id: 'hot', name: 'Sıcak', color: null, sortOrder: 1, parentId: 'drinks' }, { id: 'food', name: 'Yemek', color: null, sortOrder: 2 }],
    items: [{ id: 'tea', name: 'Çay', categoryId: 'hot', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }],
    notePresets: [{ id: 'n1', text: 'Şekersiz', itemIds: ['tea'] }, { id: 'n2', text: 'Az pişmiş', categoryIds: ['food'] },
      { id: 'n3', text: 'Bol limon', categoryIds: ['drinks'] }, { id: 'n4', text: 'Acele' }],
    optionGroups: [],
  };
  const post = vi.fn(async (path: string) => path === '/customers' ? [] : { id: 'order' });
  const api = { menu: async () => menu, post, get: async () => [] } as unknown as PosApi['delivery'];
  render(<OrderForm api={api} b={{ platforms: [], branch: { phone: true } } as unknown as Board} phone="" remote={false} done={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  fireEvent.click(await screen.findByRole('button', { name: /1 × Çay/ }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByRole('button', { name: 'Şekersiz' })).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Bol limon' })).toBeInTheDocument();
  expect(dialog.getByRole('button', { name: 'Acele' })).toBeInTheDocument();
  expect(dialog.queryByRole('button', { name: 'Az pişmiş' })).toBeNull();
});

function typedOrder(acceptsTypeName = true) {
  const post = vi.fn(async (path: string, _body: unknown) => path === '/customers' ? customersWithAddress : { id: 'order' });
  const menu = {
    items: [{ id: 'tea', name: 'Çay', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }],
    categories: [], notePresets: [], optionGroups: [],
    typePrices: [{ name: 'Ofis', orderTypes: ['Personel'], prices: [{ target: 'item:tea', price: 1800 }] }],
  };
  const api = { menu: async () => menu, post, get: async () => [] } as unknown as PosApi['delivery'];
  const b = { acceptsTypeName, branch: { phone: true }, platforms: [{ platform: 'GETIR', state: 'OPEN' }], labels: { GETIR: 'Getir' } } as unknown as Board;
  const form = (orderTypes: string[]) => <OrderForm api={api} b={b} phone="" remote={false} done={vi.fn()} orderTypes={orderTypes} />;
  const view = render(form(['Personel', 'Şirket']));
  return { post, drop: () => view.rerender(form(['Şirket'])) };
}

it('özel tür telefon siparişini yeniden fiyatlar ve sunucuya türü gönderir', async () => {
  const { post } = typedOrder();
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  const submit = screen.getByRole('button', { name: /Siparişi aç/ });
  expect(submit).toHaveTextContent('₺30,00');
  fireEvent.change(screen.getByLabelText('Sipariş türü'), { target: { value: 'Personel' } });
  expect(submit).toHaveTextContent('₺18,00');
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ typeName: 'Personel', orderType: 'DELIVERY' })));
});

it('özel tür silinince fiyatı sessizce değiştirmez, yeniden seçim ister', async () => {
  const { drop } = typedOrder();
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  const select = screen.getByLabelText('Sipariş türü');
  fireEvent.change(select, { target: { value: 'Personel' } });
  drop();
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeDisabled();
  fireEvent.change(select, { target: { value: '' } });
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeEnabled();
});

it('özel tür platforma ve tekrar telefona geçişte taşınmaz', async () => {
  typedOrder();
  fireEvent.change(screen.getByLabelText('Sipariş türü'), { target: { value: 'Personel' } });
  const source = screen.getByLabelText('Kaynak');
  fireEvent.change(source, { target: { value: 'GETIR' } });
  expect(screen.queryByLabelText('Sipariş türü')).toBeNull();
  fireEvent.change(source, { target: { value: '' } });
  expect(screen.getByLabelText('Sipariş türü')).toHaveValue('');
});

it('özel tür desteği olmayan sunucuda seçim gösterilmez', async () => {
  typedOrder(false);
  await screen.findByRole('button', { name: /Çay/ });
  expect(screen.queryByLabelText('Sipariş türü')).toBeNull();
});

it('özel tür değişince aynı tutarda bile önceki tahsilat onayını taşımaz', async () => {
  const { post } = typedOrder();
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /Çay/ }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Ödeme' }), { target: { value: 'ONLINE' } });
  const check = () => screen.getByRole('checkbox', { name: /tahsil edildiğini/ });
  const submit = screen.getByRole('button', { name: /Siparişi aç/ });
  for (const value of ['Şirket', 'Personel']) {
    fireEvent.click(check());
    expect(submit).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Sipariş türü'), { target: { value } });
    expect(check()).not.toBeChecked();
    expect(submit).toBeDisabled();
  }
  fireEvent.click(check());
  fireEvent.click(submit);
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders',
    expect.objectContaining({ typeName: 'Personel', confirmedOnlineKurus: 1800 })));
});

function zoned(quote: () => Promise<unknown>, done = vi.fn()) {
  const post = vi.fn(async (path: string, _body: unknown) => path === '/customers' ? customersWithAddress :
    path === '/quote' ? quote() : { id: 'saved' });
  const api = { post, get: vi.fn(), menu: async () => ({
    items: [{ id: 'tea', name: 'Çay', price: 3000, groupIds: [], kind: 'ITEM', saleUnit: 'PIECE' }],
    notePresets: [], optionGroups: [],
  }) } as unknown as PosApi['delivery'];
  const b = { platforms: [], acceptsZones: true, zonesActive: true, branch: { phone: true } } as unknown as Board;
  render(<OrderForm api={api} b={b} phone="" remote={false} done={done} />);
  return post;
}
const zone = { zonesActive: true, zone: { id: 'z', name: 'Yakın' }, fee: 2500, minimum: 5000 };

it('bölge denetimi: ücret alt sınıra sayılmaz, çevrimiçi onaya yalnız bir kez eklenir', async () => {
  const post = zoned(async () => zone);
  await selectAddress();
  const add = await screen.findByRole('button', { name: /^Çay/ });
  fireEvent.click(add);
  expect(await screen.findByText(/20,00.*daha/)).toBeVisible();
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeDisabled();
  fireEvent.click(add);
  fireEvent.change(screen.getByRole('combobox', { name: 'Ödeme' }), { target: { value: 'ONLINE' } });
  fireEvent.click(screen.getByRole('checkbox', { name: /85,00.*tahsil/ }));
  fireEvent.click(screen.getByRole('button', { name: /Siparişi aç.*85,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ confirmedOnlineKurus: 8500 })));
  expect(post).toHaveBeenCalledWith('/quote', { addressId: 'home' });
  expect(post.mock.calls.find(([p]) => p === '/orders')![1]).not.toHaveProperty('deliveryFee');
});

it('bölge denetimi: geç gelen ücret gel-al siparişine karışmaz', async () => {
  let resolve!: (v: unknown) => void;
  const post = zoned(() => new Promise(r => { resolve = r; }));
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /^Çay/ }));
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Gel-al' }));
  resolve(zone);
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*30,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ orderType: 'TAKEAWAY' })));
});

it('bölge denetimi: bozuk yanıt ücretsiz sayılmaz, yeniden sorgulanır', async () => {
  const post = zoned(vi.fn().mockResolvedValueOnce({}).mockResolvedValue(zone));
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /^Çay/ }));
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeDisabled();
  fireEvent.click(await screen.findByRole('button', { name: 'Yeniden hesapla' }));
  expect(await screen.findByText(/20,00.*daha/)).toBeVisible();
  expect(post.mock.calls.filter(([p]) => p === '/quote')).toHaveLength(2);
});

it('bölge denetimi: kayıt anında ücret değişince tahsilat onayı düşer ve yeniden hesaplanır', async () => {
  let fee = 2500;
  const post = zoned(async () => ({ ...zone, fee, minimum: 0 }));
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /^Çay/ }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Ödeme' }), { target: { value: 'ONLINE' } });
  fireEvent.click(await screen.findByRole('checkbox', { name: /55,00.*tahsil/ }));
  fee = 3100;
  post.mockRejectedValueOnce(new ApiError(409, 'Ücret değişti', 'DELIVERY_ONLINE_CONFIRMATION'));
  fireEvent.click(screen.getByRole('button', { name: /Siparişi aç/ }));
  expect(await screen.findByRole('checkbox', { name: /61,00.*tahsil/ })).not.toBeChecked();
  expect(screen.getByRole('button', { name: /Siparişi aç/ })).toBeDisabled();
  expect(post.mock.calls.filter(([p]) => p === '/orders')).toHaveLength(1);
});

it('bölge denetimi: kapıda ödemede sunucunun farklı toplamı gösterilir, ikinci sipariş açılmaz', async () => {
  const done = vi.fn();
  const post = zoned(async () => ({ ...zone, minimum: 0 }), done);
  await selectAddress();
  fireEvent.click(await screen.findByRole('button', { name: /^Çay/ }));
  post.mockResolvedValueOnce({ id: 'd', total: 7300, duplicate: false });
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*55,00/ }));
  await waitFor(() => expect(done).toHaveBeenCalledWith('d', expect.stringMatching(/73,00/)));
  expect(post.mock.calls.filter(([p]) => p === '/orders')).toHaveLength(1);
});

const caller = customersWithAddress[0], cola = { items: [{ menuItemId: 'tea', quantity: 2 }], addressId: 'home', paymentChannel: 'CARD', note: 'Zile basma', createdAt: '2026-12-02T10:00:00Z', ticket: { orderType: 'DELIVERY', total: 6000 } };

it('arayan müşterinin tek adresi seçili gelir, son siparişi oradan tekrarlanır', async () => {
  const post = mount([{ ...caller, last: cola }], undefined, undefined, '05000000000');
  expect(await screen.findByRole('button', { name: 'Müşteri değiştir' })).toBeVisible();
  expect(screen.getByText('Ev adresi')).toBeVisible();
  expect(await screen.findByText(/2 × Çay/)).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Aynısını tekrarla' }));
  expect(screen.queryByRole('button', { name: 'Aynısını tekrarla' })).toBeNull();
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*60,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ customerId: 'client1', addressId: 'home', orderType: 'DELIVERY', items: cola.items, paymentChannel: 'CARD', note: 'Zile basma' })));
});

it('müşteri değiştirilince adres kendiliğinden yeniden seçilmez', async () => {
  mount([caller], undefined, undefined, '05000000000');
  fireEvent.click(await screen.findByRole('button', { name: 'Müşteri değiştir' }));
  expect(await screen.findByRole('button', { name: 'Bu adrese gönder' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Müşteri değiştir' })).toBeNull();
});

it.each([
  ['iki adresi', [{ ...caller, addresses: [...caller.addresses, { id: 'is', address: 'İş adresi' }] }], '05000000000'],
  ['başka numarası', [caller], '05001112233'],
  ['aramayla gelmeyen siparişte', [caller], ''],
])('arayanın %s varsa adresi kasiyer seçer', async (_, rows, phone) => {
  mount(rows, undefined, undefined, phone);
  expect((await screen.findAllByRole('button', { name: 'Bu adrese gönder' }))[0]).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Müşteri değiştir' })).toBeNull();
});

it('tek adresi gel-al siparişi olan müşteriye tekrar, seçili adresi değiştirmez', async () => {
  const post = mount([{ ...caller, last: { ...cola, addressId: undefined, ticket: { orderType: 'TAKEAWAY', total: 6000 } } }], undefined, undefined, '05000000000');
  expect(await screen.findByText(/Son sipariş · Gel-al/)).toBeVisible();
  fireEvent.click(await screen.findByRole('button', { name: 'Aynısını tekrarla' }));
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*60,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ addressId: 'home', orderType: 'DELIVERY' })));
});

const two = { ...caller, addresses: [...caller.addresses, { id: 'is', address: 'İş adresi' }], last: cola };
const noteOf = (post: ReturnType<typeof mount>) => (post.mock.calls.find(([path]) => path === '/orders')![1] as { note: string }).note;

it('son sipariş başka adrese gittiyse o adresin notu taşınmaz', async () => {
  const post = mount([two], undefined, undefined, '05000000000');
  fireEvent.click((await screen.findAllByRole('button', { name: 'Bu adrese gönder' }))[1]);
  fireEvent.click(await screen.findByRole('button', { name: 'Aynısını tekrarla' }));
  fireEvent.click(await screen.findByRole('button', { name: /Siparişi aç.*60,00/ }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/orders', expect.objectContaining({ addressId: 'is', items: cola.items })));
  expect(noteOf(post)).toBe('');
});

it('tekrardan sonra başka adres seçilince eski adresin notu silinir, elle yazılan kalır', async () => {
  const post = mount([two]);
  fireEvent.click(await screen.findByRole('button', { name: 'Aynısını tekrarla' }));
  const note = screen.getByRole('textbox', { name: 'Teslim notu' });
  expect(note).toHaveValue('Zile basma');
  fireEvent.click(screen.getByRole('button', { name: 'Müşteri değiştir' }));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Bu adrese gönder' }))[1]);
  expect(note).toHaveValue('');
  fireEvent.change(note, { target: { value: 'Arka kapı' } });
  fireEvent.click(screen.getByRole('button', { name: 'Müşteri değiştir' }));
  fireEvent.click((await screen.findAllByRole('button', { name: 'Bu adrese gönder' }))[0]);
  expect(note).toHaveValue('Arka kapı');
  expect(post).not.toHaveBeenCalledWith('/orders', expect.anything());
});

it('son gidilen adres artık yoksa kalan adres kendiliğinden seçilmez', async () => {
  mount([{ ...caller, last: { ...cola, addressId: 'eski' } }], undefined, undefined, '05000000000');
  expect(await screen.findByRole('button', { name: 'Bu adrese gönder' })).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Müşteri değiştir' })).toBeNull();
});

it('kasiyer gel-al seçtiyse geç gelen yanıt pakete döndürmez', async () => {
  let answer!: (rows: unknown[]) => void;
  mount(new Promise<unknown[]>(r => { answer = r; }) as never, undefined, undefined, '05000000000');
  fireEvent.click(await screen.findByRole('button', { name: 'Gel-al' }));
  answer([caller]);
  expect(await screen.findByRole('button', { name: 'Bu adrese gönder' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Gel-al' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.queryByRole('button', { name: 'Müşteri değiştir' })).toBeNull();
});
