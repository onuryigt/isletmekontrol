/** Elle stok girişinde alışılmış mal: tek dokunuşla satır, olağan dışı miktar uyarısı. */
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { BRANCH_ID, reply, type Route } from '../../../test/fakeApi';
import { renderApp } from '../../../test/render';
import { baseRoutes, branchManagerAccess, lookup, signedIn, WH_MAIN } from './fixtures';

const entries = { from: '2026-12-01', to: '2026-12-13', page: 1, pageSize: 100, count: 0, items: [], total: { lineCount: 0, entryCount: 0, amount: 0 }, suppliers: ['Güven Toptan'], canCreate: true };
const usual = {
  warehouseId: WH_MAIN,
  suppliers: [{ name: 'Güven Toptan', deliveries: 6, lastDay: '2026-12-10', items: [
    { productId: 'p-un', seen: 6, unitId: 'u-kg', quantity: 12.5, lastDay: '2026-12-10' },
    { productId: 'p-sut', seen: 4, unitId: 'u-adet', quantity: 24, lastDay: '2026-12-08' },
    { productId: 'p-gizli', seen: 4, unitId: 'u-adet', quantity: 1, lastDay: '2026-12-08' },
  ] }],
  ranges: [{ productId: 'p-un', low: 10_000, high: 25_000, count: 6 }],
};
const open = async (route: Route = usual) => {
  const user = userEvent.setup({ delay: null });
  const utils = renderApp(`/panel/stok/giris?sube=${BRANCH_ID}&depo=${WH_MAIN}`, {
    ...signedIn,
    routes: { ...baseRoutes(branchManagerAccess()), 'GET /stock/entries': entries, 'GET /stock/entries/usual': route, 'GET /stock/products/lookup': lookup, 'POST /stock/entries': { id: 'e-9' } },
  });
  await user.click((await screen.findAllByRole('button', { name: 'Stok girişi yap' }))[0]);
  const dialog = await screen.findByRole('dialog', { name: 'Stok girişi' });
  await within(dialog).findByLabelText('1. ürün');
  return { ...utils, user, dialog };
};

describe('girişte alışılmış mal', () => {
  it('tedarikçi yazılınca gelir, hepsi tek dokunuşla satır olur ve olduğu gibi kaydedilir', async () => {
    const { user, dialog, api } = await open();
    expect(within(dialog).queryByRole('button', { name: /Un · / })).toBeNull();
    await user.type(within(dialog).getByLabelText('Tedarikçi'), 'güven toptan');
    const part = await within(dialog).findByRole('region', { name: 'güven toptan firmasından genelde alınanlar' });
    expect(within(part).getByRole('button', { name: 'Un · 12,5 kg' })).toBeInTheDocument();
    await user.click(within(part).getByRole('button', { name: 'Hepsini ekle (2)' }));
    expect(within(dialog).getByLabelText('1. ürün')).toHaveValue('Un');
    expect(within(dialog).getByLabelText('1. satır miktar')).toHaveValue('12,5');
    expect(within(dialog).getByLabelText('2. satır miktar')).toHaveValue('24');
    expect(within(dialog).getByLabelText('3. ürün')).toHaveValue('');
    expect(within(dialog).queryByRole('region', { name: /genelde/ })).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries')[0]?.body).toMatchObject({ supplierName: 'güven toptan', lines: [{ productId: 'p-un', quantity: 12.5, unitId: 'u-kg', unitPrice: null, brand: 'Söke' }, { productId: 'p-sut', quantity: 24, unitId: 'u-adet' }] }));
  });

  it('biri eklenince kalan eksik olarak hatırlatılır; alışılmışın çok dışındaki miktar söylenir, kayıt durmaz', async () => {
    const { user, dialog, api } = await open();
    await user.type(within(dialog).getByLabelText('Tedarikçi'), 'Güven Toptan');
    await user.click(await within(dialog).findByRole('button', { name: 'Un · 12,5 kg' }));
    const left = within(dialog).getByRole('region', { name: 'Güven Toptan ile genelde bunlar da gelir' });
    expect(within(left).getAllByRole('button')).toHaveLength(1);
    const qty = within(dialog).getByLabelText('1. satır miktar');
    await user.clear(qty);
    await user.type(qty, '75');
    expect(within(dialog).queryByText(/Miktarı ve birimi kontrol edin/)).toBeNull();
    await user.type(qty, '0');
    expect(within(dialog).getByText('Bu depoya genelde 10 ile 25 kg arası girilir. Miktarı ve birimi kontrol edin.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Girişi kaydet' }));
    await waitFor(() => expect(api.find('POST', '/stock/entries')[0]?.body).toMatchObject({ lines: [{ quantity: 750 }] }));
  });

  it('aynı yere hızlı ikinci dokunuş sıradaki ürünü eklemez; başka yere dokunuş ve klavye ekler', async () => {
    const { user, dialog } = await open();
    await user.type(within(dialog).getByLabelText('Tedarikçi'), 'Güven Toptan');
    const tap = (target: Element, x: number) => user.pointer({ keys: '[MouseLeft]', target, coords: { clientX: x, clientY: 50 } });
    await tap(await within(dialog).findByRole('button', { name: 'Un · 12,5 kg' }), 40);
    const milk = within(dialog).getByRole('button', { name: /^Süt · 24/ });
    await tap(milk, 46);
    expect(within(dialog).queryByLabelText('2. satır miktar')).toHaveValue('');
    milk.focus();
    await user.keyboard('{Enter}');
    expect(within(dialog).getByLabelText('2. satır miktar')).toHaveValue('24');
  });

  it('eski sunucuda giriş eskisi gibi yapılır', async () => {
    const { user, dialog, api } = await open(reply(404, { statusCode: 404, message: 'Cannot GET' }));
    await waitFor(() => expect(api.find('GET', '/stock/entries/usual').length).toBeGreaterThan(0));
    await user.type(within(dialog).getByLabelText('Tedarikçi'), 'Güven Toptan');
    expect(within(dialog).queryByText(/genelde|Cannot GET/)).toBeNull();
  });
});
