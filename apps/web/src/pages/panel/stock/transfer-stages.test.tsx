/**
 * Sevkiyat aşamaları ve şube fiyatı: hazırlama, plan, gönderme, gönderenin
 * fark kararı, açık işler, önerilen fiyat ve depo çiftinin fiyat kuralı.
 */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import type { TransferDetail, TransferRow } from '../../../lib/stock2';
import { BRANCH_ID, BUSINESS_ID, type FakeRequest, gate, reply } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, lookup, product, productList, signedIn, stockAccess, warehouses, WH_MAIN } from './fixtures';
import { planBody, planOf } from './TransferStages';

const NO = 'TRF-20261212-001';
const row = (over: Partial<TransferRow> = {}): TransferRow => ({
  id: 't-1', documentNo: NO, transferDate: '2026-12-12', status: 'PREPARING', statusLabel: 'Hazırlanıyor', direction: 'OUT',
  sourceBusinessId: BUSINESS_ID, sourceBranchId: BRANCH_ID, sourceBranchName: 'Kadıköy', sourceBusinessName: 'Yılmaz Kafe', sourceWarehouseId: WH_MAIN, sourceWarehouseName: 'Ana depo',
  targetBusinessId: BUSINESS_ID, targetBranchId: 'b-moda', targetBranchName: 'Moda', targetBusinessName: 'Yılmaz Kafe', targetWarehouseId: 'w-moda', targetWarehouseName: 'Moda depo',
  crossBusiness: false, invoiced: false, vatRate: 10, totalAmount: 40_000, lineCount: 1, note: null, sentByName: null, createdAt: '2026-12-12T08:00:00Z',
  receivedAt: null, receivedByName: null, cancelledAt: null, cancelledByName: null, cancelReason: null, hasDifference: false,
  plannedAt: '2026-12-13T06:00:00.000Z', vehicle: '34 ABC 12', route: null, late: false, deliveredLate: false, preparedByName: 'Ayşe', sentAt: null, sourceDecides: true, differenceDecision: null,
  ...over,
});
const line = (over: Partial<TransferDetail['lines'][number]> = {}): TransferDetail['lines'][number] => ({
  id: 'l-un', productId: 'p-un', productName: 'Un', productCode: 'STK-0001', targetProductId: 'p-un', targetProductName: 'Un', quantity: 10, unitId: 'u-kg', unit: 'kg', baseQuantity: 10_000, baseUnit: 'g',
  targetQuantity: 10_000, targetUnit: 'g', unitPrice: 4000, discountBp: 0, lineTotal: 40_000, baseCost: 4, priceSource: 'CARD', suggestedUnitPrice: null, suggestedDiscountBp: null, ...over,
});
const can = { edit: false, receive: false, cancel: false, invoice: false, dispatch: false, plan: false, decideDifference: false };
const detail = (over: Partial<TransferDetail> = {}): TransferDetail => ({ ...row(), lines: [line()], invoices: [], photos: [], requests: [], can, ...over });
const list = (items: TransferRow[] = [], over: object = {}) => ({
  from: null, to: null, items, groups: null, total: { count: items.length, amount: 0, inTransit: 0, preparing: 0, late: 0, pendingDecisions: 0 }, canCreate: true, acceptsPreparing: true, ...over,
});
const targets = {
  items: [{ id: 'w-moda', name: 'Moda depo', branchId: 'b-moda', branchName: 'Moda', businessId: BUSINESS_ID, businessName: 'Yılmaz Kafe', sameBranch: false, crossBusiness: false, canReceive: true, hasPriceRule: false }],
  financeActive: true, acceptsLots: true, acceptsPreparing: true, acceptsPriceSuggestions: true, acceptsPriceRules: true,
};
const PAGE = `/panel/stok/transfer?sube=${BRANCH_ID}`;

function open(routes: Record<string, unknown>, path = PAGE) {
  const user = userEvent.setup({ delay: null });
  const { api } = renderApp(path, {
    ...signedIn,
    routes: { ...baseRoutes(stockAccess()), 'GET /stock/transfers': list([row()]), 'GET /stock/transfers/t-1': detail(), 'GET /stock/transfers/targets': targets, 'GET /stock/products/lookup': lookup, ...routes },
  });
  return { user, api };
}
async function openDetail(routes: Record<string, unknown>) {
  const o = open(routes);
  await o.user.click(await screen.findByText(NO));
  return { ...o, dialog: await screen.findByRole('dialog', { name: `Transfer ${NO}` }) };
}

/** Un: kural 40,00; Süt: kartın küsuratlı şube fiyatı ve %5 indirimi. */
const prices = (over: object = {}) => ({ body }: FakeRequest) => ({
  priceHidden: false,
  markupBp: 1500,
  items: (body as { lines: { productId: string; unitId: string }[] }).lines.map((l) =>
    l.productId === 'p-un'
      ? { ...l, source: 'RULE', unitPrice: l.unitId === 'u-kg' ? 4000 : 4, exactUnitPrice: null, discountBp: 0, unitCost: l.unitId === 'u-kg' ? 3478 : 3.478 }
      : { ...l, source: 'CARD', unitPrice: 1, exactUnitPrice: 1.45, discountBp: 500, unitCost: null },
  ),
  ...over,
});
it('hazırlanan transfer, üstte alan şube seçiliyken de kaynağı, hedefi ve ürünü dolu açılır', async () => {
  const MODA = '7d1f0a34-5b6c-4d7e-8f90-a1b2c3d4e5f6';
  // Seçili şube Moda; mal Kadıköy'den gelecek.
  open(
    { 'GET /stock/warehouses': { branches: [...warehouses.branches, { ...warehouses.branches[0], id: MODA, name: 'Moda' }], items: [...warehouses.items, { ...warehouses.items[0], id: 'w-moda', name: 'Moda depo', branchId: MODA, branchName: 'Moda' }] }, 'GET /stock/transfers/targets': { ...targets, items: [{ ...targets.items[0], branchId: MODA }, { ...targets.items[0], id: 'w-x', name: 'Başka depo', branchId: 'b-x', branchName: 'Başka' }] }, 'POST /stock/transfers/prices': prices() },
    { pathname: '/panel/stok/transfer', search: `?sube=${MODA}`, state: { transfer: { warehouseId: WH_MAIN, branchId: MODA, targetWarehouseId: 'w-moda', productId: 'p-un', unitId: 'u-kg', quantity: 2.5 } } } as never,
  );
  const dialog = within(await screen.findByRole('dialog', { name: 'Depo transferi' }));
  await waitFor(() => expect(dialog.getByLabelText('1. ürün')).toHaveValue('Un'));
  expect(dialog.getByLabelText(/Kaynak depo/)).toHaveTextContent('Ana depo');
  expect(dialog.getByLabelText(/Hedef depo/)).toHaveTextContent('Moda · Moda depo');
  expect(dialog.getByLabelText('1. satır miktar')).toHaveValue('2,5');
});

async function openNew(routes: Record<string, unknown> = {}) {
  const o = open({ 'GET /stock/transfers': list(), 'POST /stock/transfers/prices': prices(), 'POST /stock/transfers': { id: 't-9' }, ...routes });
  await o.user.click((await screen.findAllByRole('button', { name: 'Transfer yap' }))[0]);
  const dialog = await screen.findByRole('dialog', { name: 'Depo transferi' });
  await o.user.click(await within(dialog).findByLabelText(/Hedef depo/));
  await o.user.click(await screen.findByRole('option', { name: 'Moda · Moda depo' }));
  const add = async (n: number, code: string, qty: string) => {
    const picker = within(dialog).getByLabelText(`${n}. ürün`);
    await o.user.click(picker);
    await o.user.paste(code);
    await o.user.keyboard('{Enter}');
    await o.user.type(within(dialog).getByLabelText(`${n}. satır miktar`), qty);
  };
  const sent = () => o.api.find('POST', '/stock/transfers')[0]?.body as Record<string, unknown> & { lines: object[] };
  return { ...o, dialog, add, sent };
}

describe('sevkiyatı hazırlama', () => {
  it('hazırlanan sevkiyat planıyla gider; teslim ve fatura gönderirken sorulur', async () => {
    const { user, dialog, add, sent } = await openNew();
    await add(1, 'STK-0001', '2');
    expect(within(dialog).getByLabelText(/Hedef şube teslim almış say/)).toBeInTheDocument();
    await user.click(within(dialog).getByLabelText('Önce hazırla, sonra gönder'));
    expect(within(dialog).queryByLabelText(/Hedef şube teslim almış say/)).toBeNull();
    expect(within(dialog).queryByLabelText(/İrsaliye ve faturaları da oluştur/)).toBeNull();
    expect(within(dialog).getByLabelText('Teslimde fark çıkarsa kararı gönderen versin')).toBeChecked();
    fireEvent.change(within(dialog).getByLabelText('Planlanan teslim'), { target: { value: '2026-12-14T09:00' } });
    await user.type(within(dialog).getByLabelText('Araç'), '34 ABC 12');
    await user.click(within(dialog).getByRole('button', { name: 'Sevkiyatı hazırla' }));
    await waitFor(() => expect(sent()).toMatchObject({ prepare: true, plannedAt: new Date('2026-12-14T09:00').toISOString(), vehicle: '34 ABC 12', sourceDecides: true, targetWarehouseId: 'w-moda' }));
    expect(sent()).not.toHaveProperty('receiveNow');
    expect(sent()).not.toHaveProperty('invoiced');
    expect(sent()).not.toHaveProperty('route');
  });

  it('aşamaları bilmeyen sunucuda bölüm görünmez ve yeni alan gitmez', async () => {
    const { user, api, dialog, add, sent } = await openNew({
      'GET /stock/transfers': list([], { acceptsPreparing: undefined }),
      'GET /stock/transfers/targets': { items: targets.items, financeActive: false },
    });
    expect(within(dialog).queryByLabelText('Önce hazırla, sonra gönder')).toBeNull();
    await add(1, 'STK-0002', '2');
    await user.click(within(dialog).getByRole('button', { name: 'Transferi kaydet' }));
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(sent().lines).toEqual([{ productId: 'p-sut', quantity: 2, unitId: 'u-adet', unitPrice: 4500, discountBp: 0 }]);
    for (const key of ['prepare', 'plannedAt', 'vehicle', 'route', 'sourceDecides']) expect(sent()).not.toHaveProperty(key);
    expect(api.find('POST', '/stock/transfers/prices')).toHaveLength(0);
    expect(api.find('GET', '/stock/transfers').every((r) => !r.query.has('includePreparing'))).toBe(true);
    expect(screen.queryByRole('button', { name: 'Fiyat kuralları' })).toBeNull();
  });
});

describe('önerilen fiyat', () => {
  it('dokunulmayan fiyat gönderilmez, elle yazılan gönderilir; öneriye dönülebilir', async () => {
    const { user, dialog, add, sent } = await openNew();
    await add(1, 'STK-0001', '2');
    const un = within(dialog).getByLabelText('1. satır birim fiyat');
    await waitFor(() => expect(un).toHaveValue('0,04'));
    expect(within(dialog).getByText(/^Maliyet .* \+ %15$/)).toBeInTheDocument();
    // Birim değişince dokunulmamış satır yeni birimin önerisini alır.
    await user.click(within(dialog).getAllByLabelText('Birim')[0]);
    await user.click(await screen.findByRole('option', { name: 'kg' }));
    await waitFor(() => expect(un).toHaveValue('40,00'));

    await add(2, 'STK-0002', '100');
    await waitFor(() => expect(within(dialog).getByLabelText('2. satır iskonto')).toHaveValue('5'));
    // Küsuratlı öneri: toplam yuvarlanmış 1 kuruştan değil 1,45 kuruştan hesaplanır (80,00 + 1,38).
    expect(within(dialog).getByText(/81,38/)).toBeInTheDocument();
    const sut = within(dialog).getByLabelText('2. satır birim fiyat');
    await user.clear(sut);
    await user.type(sut, '3');
    expect(within(dialog).getByText(/^Öneri /)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('2. satır iskonto')).toHaveValue('5');
    await user.click(within(dialog).getByRole('button', { name: '2. satırda öneriye dön' }));
    expect(sut).toHaveValue('0,01');
    await user.clear(sut);
    await user.type(sut, '3');

    await user.click(within(dialog).getByRole('button', { name: 'Transferi kaydet' }));
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(sent().lines).toEqual([
      { productId: 'p-un', quantity: 2, unitId: 'u-kg' },
      { productId: 'p-sut', quantity: 100, unitId: 'u-adet', unitPrice: 300, discountBp: 500 },
    ]);
  });

  it('iskontoyu elle kaldırmak yalnız iskontoyu gönderir', async () => {
    const { user, dialog, add, sent } = await openNew();
    await add(1, 'STK-0002', '4');
    await waitFor(() => expect(within(dialog).getByLabelText('1. satır iskonto')).toHaveValue('5'));
    await user.clear(within(dialog).getByLabelText('1. satır iskonto'));
    await user.click(within(dialog).getByRole('button', { name: 'Transferi kaydet' }));
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(sent().lines).toEqual([{ productId: 'p-sut', quantity: 4, unitId: 'u-adet', discountBp: 0 }]);
  });

  it('maliyeti görmeyende fiyat sütunu yoktur', async () => {
    const hidden = ({ body }: FakeRequest) => ({ priceHidden: true, markupBp: null, items: (body as { lines: object[] }).lines.map((l) => ({ ...l, source: null, unitPrice: null, exactUnitPrice: null, discountBp: null })) });
    const { user, dialog, add, sent } = await openNew({ 'POST /stock/transfers/prices': hidden });
    await add(1, 'STK-0002', '4');
    await waitFor(() => expect(within(dialog).queryByLabelText('1. satır birim fiyat')).toBeNull());
    await user.click(within(dialog).getByRole('button', { name: 'Transferi kaydet' }));
    await waitFor(() => expect(sent()).toBeTruthy());
    expect(sent().lines).toEqual([{ productId: 'p-sut', quantity: 4, unitId: 'u-adet' }]);
  });
});

describe('gönderme ve plan', () => {
  it('hazırlananı düzeltirken kayıtlı fiyat korunur; birim değişince öneriye döner', async () => {
    const saved = detail({ can: { ...can, edit: true }, lines: [line(), line({ id: 'l-sut', productId: 'p-sut', productName: 'Süt', quantity: 2, unitId: 'u-adet', unit: 'adet', unitPrice: 300, discountBp: 500, priceSource: 'MANUAL' })] });
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': saved, 'PUT /stock/transfers/t-1': saved, 'POST /stock/transfers/prices': prices() });
    await user.click(within(dialog).getByRole('button', { name: 'Düzenle' }));
    const form = await screen.findByRole('dialog', { name: /Transferi düzenle/ });
    await user.click((await within(form).findAllByLabelText('Birim'))[0]);
    await user.click(await screen.findByRole('option', { name: 'g' }));
    await waitFor(() => expect(within(form).getByLabelText('1. satır birim fiyat')).toHaveValue('0,04'));
    await user.clear(within(form).getByLabelText('Araç'));
    await user.click(within(form).getByRole('button', { name: 'Değişiklikleri kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/transfers/t-1')).toHaveLength(1));
    expect(api.find('PUT', '/stock/transfers/t-1')[0].body).toMatchObject({ vehicle: null });
    expect((api.find('PUT', '/stock/transfers/t-1')[0].body as { lines: object[] }).lines).toEqual([
      { id: 'l-un', productId: 'p-un', quantity: 10, unitId: 'u-g' },
      { id: 'l-sut', productId: 'p-sut', quantity: 2, unitId: 'u-adet', unitPrice: 300, discountBp: 500 },
    ]);
  });

  it('stok yetmezse sorar, onaylanınca zorla gönderir', async () => {
    let posts = 0;
    const { user, api, dialog } = await openDetail({
      'GET /stock/transfers/t-1': detail({ can: { ...can, dispatch: true, plan: true, cancel: true } }),
      'POST /stock/transfers/t-1/dispatch': () => (++posts === 1 ? reply(409, { message: 'Ana depo: Un için stok yetersiz.', code: 'INSUFFICIENT_STOCK' }) : detail({ status: 'IN_TRANSIT' })),
    });
    expect(within(dialog).getByText('Ayşe hazırlıyor. Stok, sevkiyat gönderilince düşer.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    const send = await screen.findByRole('dialog', { name: `Sevkiyatı gönder: ${NO}` });
    await user.click(await within(send).findByLabelText(/İrsaliye ve faturaları da oluştur/));
    await user.click(within(send).getByRole('button', { name: 'Gönder' }));
    await user.click(await within(send).findByRole('button', { name: 'Yine de gönder' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: `Sevkiyatı gönder: ${NO}` })).toBeNull());
    const bodies = api.find('POST', '/stock/transfers/t-1/dispatch').map((r) => r.body);
    expect(bodies[0]).toEqual({ transferDate: expect.any(String), confirmShortLife: false, invoiced: true });
    expect(bodies[1]).toMatchObject({ force: true, invoiced: true });
  });

  it('kısa ömürlü partide sorar', async () => {
    let posts = 0;
    const { user, api, dialog } = await openDetail({
      'GET /stock/transfers/t-1': detail({ can: { ...can, dispatch: true } }),
      'POST /stock/transfers/t-1/dispatch': () => (++posts === 1 ? reply(409, { message: 'Kısa ömür', code: 'LOT_SHORT_LIFE', lotWarnings: [{ lotId: 'x', productName: 'Un', lotNo: 'P-7', expiryDate: '2026-12-15', daysLeft: 3, minDays: 10 }] }) : detail({ status: 'IN_TRANSIT' })),
    });
    await user.click(within(dialog).getByRole('button', { name: 'Gönder' }));
    const send = await screen.findByRole('dialog', { name: `Sevkiyatı gönder: ${NO}` });
    await user.click(within(send).getByRole('button', { name: 'Gönder' }));
    expect(await within(send).findByText(/P-7/)).toBeInTheDocument();
    await user.click(within(send).getByRole('button', { name: 'Kontrol ettim, gönder' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/dispatch')).toHaveLength(2));
    expect(api.find('POST', '/stock/transfers/t-1/dispatch')[1].body).toMatchObject({ confirmShortLife: true });
  });

  it('planda yalnız değişen alan gider, boşaltılan null olur', async () => {
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': detail({ can: { ...can, plan: true } }), 'PATCH /stock/transfers/t-1/plan': detail() });
    await user.click(within(dialog).getByRole('button', { name: 'Planı değiştir' }));
    const plan = await screen.findByRole('dialog', { name: 'Sevkiyat planı' });
    expect(within(plan).getByRole('button', { name: 'Kaydet' })).toBeDisabled();
    await user.clear(within(plan).getByLabelText('Araç'));
    await user.type(within(plan).getByLabelText('Güzergâh'), 'Anadolu yakası');
    await user.click(within(plan).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', '/stock/transfers/t-1/plan')).toHaveLength(1));
    expect(api.find('PATCH', '/stock/transfers/t-1/plan')[0].body).toEqual({ vehicle: null, route: 'Anadolu yakası' });
  });

  it('planBody: dokunulmayan zaman saniyesi yüzünden değişmiş sayılmaz', () => {
    const saved = { plannedAt: '2026-12-13T06:00:42.000Z', vehicle: null, route: null };
    expect(planBody(planOf(saved), saved)).toEqual({});
    expect(planBody({ ...planOf(saved), at: '' }, saved)).toEqual({ plannedAt: null });
  });
});

describe('teslim farkında gönderenin kararı', () => {
  const pending = detail({ status: 'RECEIVED', statusLabel: 'Teslim alındı', hasDifference: true, differenceDecision: 'PENDING', shortageProposal: 'WRITE_OFF', lines: [line({ receivedQuantity: 8, damagedQuantity: 0, differenceReason: 'SHORT' })], can: { ...can, decideDifference: true } });

  it('eksik varsa karar seçilir; öneri seçili gelir', async () => {
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': pending, 'POST /stock/transfers/t-1/difference-decision': pending });
    expect(within(dialog).getByText(/Teslim alanın önerisi: Yolda kayıp say/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Farkı karara bağla' }));
    const decide = await screen.findByRole('dialog', { name: 'Teslim farkını karara bağla' });
    expect(within(decide).getByText('Un: 2 kg eksik')).toBeInTheDocument();
    expect(within(decide).getByLabelText(/Yolda kayıp say/)).toBeChecked();
    await user.click(within(decide).getByLabelText(/Sonraki sevkiyata bırak/));
    await user.type(within(decide).getByLabelText('Karar notu'), 'Araçta kalmış');
    await user.click(within(decide).getByRole('button', { name: 'Kararı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/difference-decision')[0]?.body).toEqual({ shortageAction: 'NEXT_SHIPMENT', note: 'Araçta kalmış' }));
  });

  it('yalnız hasar varsa akıbet sorulmaz ve gönderilmez', async () => {
    const damaged = { ...pending, shortageProposal: null, lines: [line({ receivedQuantity: 10, damagedQuantity: 1, differenceReason: 'DAMAGED' as const })] };
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': damaged, 'POST /stock/transfers/t-1/difference-decision': damaged });
    await user.click(within(dialog).getByRole('button', { name: 'Farkı karara bağla' }));
    const decide = await screen.findByRole('dialog', { name: 'Teslim farkını karara bağla' });
    expect(within(decide).queryByRole('radio')).toBeNull();
    await user.click(within(decide).getByRole('button', { name: 'Kararı kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/difference-decision')[0]?.body).toEqual({}));
  });

  it('teslim kaydı sürerken sayım değiştirilemez, pencere kapanmaz; yanıt gelince biter', async () => {
    const answer = gate(pending);
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': detail({ status: 'IN_TRANSIT', can: { ...can, receive: true } }), 'POST /stock/transfers/t-1/receive': answer.route });
    await user.click(within(dialog).getByRole('button', { name: 'Teslim al' }));
    const receive = await screen.findByRole('dialog', { name: `Teslim al: ${NO}` });
    const body = within(receive).getByLabelText('1. satır gelen miktar').closest('.MuiDialogContent-root');
    expect(body).not.toHaveAttribute('inert');
    await user.click(within(receive).getByRole('button', { name: 'Hepsi tam geldi' }));
    await waitFor(() => expect(body).toHaveAttribute('inert'));
    expect(within(receive).getByRole('button', { name: 'Vazgeç' })).toBeDisabled();
    fireEvent.keyDown(receive, { key: 'Escape' });
    expect(receive).toBeInTheDocument();
    answer.open();
    await waitFor(() => expect(receive).not.toBeInTheDocument());
    expect(api.find('POST', '/stock/transfers/t-1/receive')).toHaveLength(1);
  });

  it.each([
    [true, undefined, {}],
    [false, /Kararı gönderene bırak/, { shortageAction: 'SOURCE_DECIDES' }],
  ])('teslim alan: karar gönderende (%s) ise seçim zorunlu değildir', async (sourceDecides, choose, extra) => {
    const { user, api, dialog } = await openDetail({ 'GET /stock/transfers/t-1': detail({ status: 'IN_TRANSIT', sourceDecides, can: { ...can, receive: true } }), 'POST /stock/transfers/t-1/receive': pending });
    await user.click(within(dialog).getByRole('button', { name: 'Teslim al' }));
    const receive = await screen.findByRole('dialog', { name: `Teslim al: ${NO}` });
    const qty = within(receive).getByLabelText('1. satır gelen miktar');
    await user.clear(qty);
    await user.type(qty, '8');
    expect(!!within(receive).queryByText(/Karar gönderende/)).toBe(sourceDecides);
    if (choose) await user.click(within(receive).getByLabelText(choose));
    await user.click(within(receive).getByRole('button', { name: 'Sayıma göre teslim al' }));
    await waitFor(() => expect(api.find('POST', '/stock/transfers/t-1/receive')[0]?.body).toEqual({ lines: [{ lineId: 'l-un', receivedQuantity: 8 }], ...extra }));
  });
});

describe('açık sevkiyat işleri', () => {
  it('geciken işaretli gelir; süzgeç tarih sınırı göndermez', async () => {
    const { user, api } = open({ 'GET /stock/transfers': ({ query }: FakeRequest) => list(query.get('decision') ? [] : [row({ late: true })]) });
    await user.click(await screen.findByRole('button', { name: 'Geciken 1' }));
    expect(screen.queryByRole('button', { name: /Karar bekleyen/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Geciken 1' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByText('Gecikti').length).toBeGreaterThan(1);
    const late = api.find('GET', '/stock/transfers').filter((r) => r.query.get('late') === 'true');
    expect(late.length).toBeGreaterThan(0);
    expect(late.every((r) => !r.query.has('from') && !r.query.has('to'))).toBe(true);
    expect(api.find('GET', '/stock/transfers').some((r) => r.query.get('includePreparing') === 'true' && r.query.has('from'))).toBe(true);
  });
});

describe('fiyat kuralları', () => {
  it('oran yüzdeyle yazılır, kuralı olan hedef uyarılır, kural silinir', async () => {
    const rule = { id: 'r-1', sourceWarehouseId: WH_MAIN, sourceWarehouseName: 'Ana depo', sourceBranchName: 'Kadıköy', targetWarehouseId: 'w-moda', targetWarehouseName: 'Moda depo', targetBranchName: 'Moda', targetBusinessName: 'Yılmaz Kafe', crossBusiness: false, targetArchived: false, markupBp: 1500, note: 'Bayi', updatedByName: 'Ayşe', updatedAt: '2026-12-12T08:00:00Z', canEdit: true };
    const { user, api } = open({ 'GET /stock/transfer-price-rules': { items: [rule] }, 'PUT /stock/transfer-price-rules': { items: [rule] }, 'DELETE /stock/transfer-price-rules/r-1': reply(204) });
    await user.click(await screen.findByRole('button', { name: 'Fiyat kuralları' }));
    const dialog = await screen.findByRole('dialog', { name: 'Transfer fiyat kuralları' });
    expect(await within(dialog).findByText('Maliyet + %15')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Moda · Moda depo kuralını düzenle' }));
    expect(within(dialog).getByText(/1 hedefin kuralı var/)).toBeInTheDocument();
    const rate = within(dialog).getByLabelText(/Maliyete eklenecek oran/);
    await user.clear(rate);
    await user.click(within(dialog).getByRole('button', { name: 'Kuralı kaydet' }));
    expect(api.find('PUT', '/stock/transfer-price-rules')).toHaveLength(0);
    await user.type(rate, '12,5');
    await user.click(within(dialog).getByRole('button', { name: 'Kuralı kaydet' }));
    await waitFor(() => expect(api.find('PUT', '/stock/transfer-price-rules')[0]?.body).toEqual({ sourceWarehouseId: WH_MAIN, targetWarehouseIds: ['w-moda'], markupBp: 1250, note: 'Bayi' }));
    await user.click(within(dialog).getByRole('button', { name: 'Moda · Moda depo kuralını sil' }));
    await user.click(within(await screen.findByRole('dialog', { name: 'Fiyat kuralını sil' })).getByRole('button', { name: 'Sil' }));
    await waitFor(() => expect(api.find('DELETE', '/stock/transfer-price-rules/r-1')).toHaveLength(1));
  });
});

describe('ürün kartında şube fiyatı', () => {
  it('gram kartında küsuratlı kuruş yazılır; kilogram karşılığı görünür', async () => {
    const p = product({ branchPrice: null, branchDiscountBp: null });
    const user = userEvent.setup({ delay: null });
    const { api } = renderApp('/panel/stok/urunler', {
      ...signedIn,
      routes: { ...baseRoutes(stockAccess()), 'GET /stock/products': productList({ items: [p] }), 'GET /stock/categories': { items: [p.category], canManage: true }, [`GET /stock/products/${p.id}/branch-levels`]: { product: p, branches: [] }, [`PATCH /stock/products/${p.id}`]: p },
    });
    await user.click(await screen.findByRole('button', { name: /düzenle/i }));
    const dialog = await screen.findByRole('dialog', { name: 'Ürün kartını düzenle' });
    expect(await within(dialog).findByLabelText('Şube indirimi (%)')).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Şube fiyatı'), '0,0145');
    expect(within(dialog).getByText(/1 kg = .*14,50/)).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('Şube indirimi (%)'), '5');
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }));
    await waitFor(() => expect(api.find('PATCH', `/stock/products/${p.id}`)[0]?.body).toMatchObject({ branchPrice: 1.45, branchDiscountBp: 500 }));
  });
});

it('dış programın yazdığı e-irsaliye numarası ayrıntıda görünür', async () => {
  const { dialog } = await openDetail({ 'GET /stock/transfers/t-1': detail({ despatch: { number: 'IRS2027000000001', source: 'Lojistik', at: '2027-01-05T06:30:00Z' } }) });
  const line = await within(dialog).findByText(/IRS2027000000001/);
  expect(line).toHaveTextContent(/Lojistik/);
});
