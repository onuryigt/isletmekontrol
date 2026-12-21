import { CacheProvider } from '@emotion/react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeQueryClient } from '../../App';
import { ColorModeProvider } from '../../lib/colorMode';
import { type AdminPanelState, type ChangePreview, changeOutcomeText, changeStockText, lineChangeBlocker } from '../../lib/posPayments';
import { SessionProvider } from '../../lib/session';
import { QueryClientProvider } from '@tanstack/react-query';
import { ACCOUNT_ID, fakeApi, reply, type Route } from '../../test/fakeApi';
import { freshEmotionCache } from '../../test/emotion';
import { PosLineProductDialog } from './PosLineProductDialog';

const TICKET = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const LINE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BASE = `/pos-admin/tickets/${TICKET}/lines/${LINE}`;
const AYRAN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1';
const MENU = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2';

const candidates = {
  items: [
    { menuItemId: AYRAN, name: 'Ayran', code: 'AY', categoryName: 'İçecek', unitPrice: 2_500, needsSelection: false },
    { menuItemId: MENU, name: 'Öğle menüsü', code: null, categoryName: 'Menü', unitPrice: 20_000, needsSelection: true },
  ],
  current: { unitPrice: 2_000, quantity: 2 },
};

const preview = (over: Partial<ChangePreview> = {}, ticket: Partial<ChangePreview['ticket']> = {}): ChangePreview => ({
  lineId: LINE,
  quantity: 2,
  keepPrice: false,
  from: { menuItemId: 'x', name: 'Çay', unitPrice: 2_000, amount: 4_000 },
  to: { menuItemId: AYRAN, name: 'Ayran', unitPrice: 2_500, listUnitPrice: 2_500, amount: 5_000 },
  lineDiff: 1_000,
  ticket: { status: 'PAID', totalBefore: 34_000, totalAfter: 35_000, diff: 1_000, paid: 34_000, pending: 0, balanceAfter: 1_000, outcome: 'REOPENS', ...ticket },
  stock: { saleDeduction: true, fromRecipe: true, toRecipe: false },
  needsIncrease: true,
  allowed: true,
  ...over,
});

function renderDialog(routes: Record<string, Route>) {
  localStorage.setItem('ik.token', 'tok');
  localStorage.setItem('ik.account', ACCOUNT_ID);
  const api = fakeApi(routes);
  const qc = makeQueryClient();
  qc.setDefaultOptions({ queries: { ...qc.getDefaultOptions().queries, retry: false } });
  const onClose = vi.fn();
  render(
    <CacheProvider value={freshEmotionCache()}>
      <QueryClientProvider client={qc}>
        <ColorModeProvider>
          <SessionProvider fetchImpl={api.fetchImpl}>
            <PosLineProductDialog target={{ ticketId: TICKET, lineId: LINE, name: 'Çay', quantity: 2, amount: 4_000 }} onClose={onClose} />
          </SessionProvider>
        </ColorModeProvider>
      </QueryClientProvider>
    </CacheProvider>,
  );
  return { api, onClose };
}

afterEach(() => localStorage.clear());

describe('Ürünü değiştir penceresi', () => {
  it('ürün seçilince önizleme eski/yeni tutarı, farkı, ödeme sonucunu ve stok etkisini gösterir; gerekçe zorunlu; onayda doğru istek gider', async () => {
    const user = userEvent.setup();
    const { api, onClose } = renderDialog({
      [`GET ${BASE}/products`]: candidates,
      [`POST ${BASE}/change-product/preview`]: (req: { body: { keepPrice: boolean } }) => (req.body.keepPrice ? preview({ keepPrice: true, to: { menuItemId: AYRAN, name: 'Ayran', unitPrice: 2_000, listUnitPrice: 2_500, amount: 4_000 }, lineDiff: 0, needsIncrease: false }, { diff: 0, totalAfter: 34_000, balanceAfter: 0, outcome: 'STAYS_CLOSED' }) : preview()),
      [`POST ${BASE}/change-product`]: { ticket: {}, chain: ['REOPEN', 'CHANGE_PRODUCT'] },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü değiştir' });
    expect(within(dialog).getByText('Çay · 2 adet · ₺40,00')).toBeInTheDocument();
    const list = await within(dialog).findByRole('list', { name: 'Ürünler' });
    // Seçim isteyen ürün seçilemez.
    expect(within(list).getByRole('button', { name: /Öğle menüsü/ })).toHaveAttribute('aria-disabled', 'true');
    // Ürün seçilmeden onay pasif.
    expect(within(dialog).getByRole('button', { name: 'Ürünü değiştir' })).toBeDisabled();

    await user.click(within(list).getByRole('button', { name: /Ayran/ }));
    const pv = await within(dialog).findByRole('region', { name: 'Önizleme' });
    await within(pv).findByText('Çay → Ayran');
    const facts = Object.fromEntries(within(pv).getAllByRole('term').map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(facts).toMatchObject({ 'Eski tutar': '₺40,00', 'Yeni tutar': '₺50,00', 'Kalem farkı': '+₺10,00', 'Adisyon toplamı': '₺340,00 → ₺350,00', 'Alınan ödeme': '₺340,00', 'Ödeme farkı': '+₺10,00' });
    expect(within(pv).getByText(/₺10,00 kalanla açık kalır/)).toBeInTheDocument();
    expect(within(pv).getByText(/Çay reçetesinin düşümü geri alınır; Ayran reçetesiz/)).toBeInTheDocument();

    const submit = within(dialog).getByRole('button', { name: 'Ürünü değiştir' });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);
    expect(within(dialog).getByText('Gerekçe seçin.')).toBeInTheDocument();
    expect(api.find('POST', `${BASE}/change-product`)).toHaveLength(0);

    // "Tutarı koru": önizleme yeniden istenir, fark sıfır.
    await user.click(within(dialog).getByRole('checkbox', { name: /tutarını koru/ }));
    await within(pv).findByText(/adisyon kapalı kalır/);
    expect(api.find('POST', `${BASE}/change-product/preview`).at(-1)?.body).toEqual({ menuItemId: AYRAN, keepPrice: true });
    expect(within(pv).getByText(/liste fiyatı ₺25,00/)).toBeInTheDocument();

    await user.click(within(dialog).getByLabelText(/Gerekçe/));
    await user.click(await screen.findByRole('option', { name: 'Yanlış ürün verildi' }));
    await user.type(within(dialog).getByLabelText(/Açıklama/), 'Masa 4');
    await user.click(within(dialog).getByRole('button', { name: 'Ürünü değiştir' }));
    await waitFor(() => expect(api.find('POST', `${BASE}/change-product`)).toHaveLength(1));
    expect(api.find('POST', `${BASE}/change-product`)[0].body).toEqual({ menuItemId: AYRAN, keepPrice: true, reason: 'Yanlış ürün verildi', reasonNote: 'Masa 4' });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('toplam ödenenin altına düşerse ya da artış yetkisi yoksa onay pasif ve nedeni yazılı; sunucu hatası gösterilir', async () => {
    const user = userEvent.setup();
    let mode: 'blocked' | 'denied' = 'blocked';
    renderDialog({
      [`GET ${BASE}/products`]: candidates,
      [`POST ${BASE}/change-product/preview`]: () =>
        mode === 'blocked'
          ? preview({ lineDiff: -1_000, needsIncrease: false }, { totalAfter: 33_000, diff: -1_000, balanceAfter: -1_000, outcome: 'BLOCKED' })
          : preview({ allowed: false }),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü değiştir' });
    await user.click(await within(dialog).findByRole('button', { name: /Ayran/ }));
    const pv = await within(dialog).findByRole('region', { name: 'Önizleme' });
    expect(await within(pv).findByText(/alınan ödemenin \(₺340,00\) altına düşer/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ürünü değiştir' })).toBeDisabled();

    mode = 'denied';
    await user.click(within(dialog).getByRole('checkbox', { name: /tutarını koru/ }));
    expect(await within(pv).findByText(/fiyat artırma yetkisi gerekir/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Ürünü değiştir' })).toBeDisabled();
  });

  it('arama sunucuya gider; eşleşme yoksa boş durum; liste okunamazsa hata', async () => {
    const user = userEvent.setup();
    const { api } = renderDialog({
      [`GET ${BASE}/products`]: (req: { query: URLSearchParams }) => (req.query.get('q') === 'zzz' ? { items: [], current: candidates.current } : req.query.get('q') === 'hata' ? reply(500, { message: 'Sunucu hatası' }) : candidates),
    });
    const dialog = await screen.findByRole('dialog', { name: 'Ürünü değiştir' });
    await within(dialog).findByRole('list', { name: 'Ürünler' });
    await user.type(within(dialog).getByLabelText('Ürün ara'), 'zzz');
    expect(await within(dialog).findByText('"zzz" ile eşleşen satışa açık ürün yok.')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path === `${BASE}/products` && c.query.get('q') === 'zzz')).toBe(true);
    await user.clear(within(dialog).getByLabelText('Ürün ara'));
    await user.type(within(dialog).getByLabelText('Ürün ara'), 'hata');
    expect(await within(dialog).findByText(/Sunucu hatası/)).toBeInTheDocument();
  });
});

describe('ürün değiştirme yardımcıları', () => {
  const panel = (over: Partial<AdminPanelState> = {}): AdminPanelState => ({
    closingLocked: false, editWindowDays: 14, editUntil: null, editable: true, restorable: [],
    can: { addPayment: true, close: true, removeLine: true, reopen: true, voidPayment: true, changeProduct: true }, ...over,
  });
  const line = { id: 'l1', name: 'Çay', quantity: 2, unitPrice: 2_000, total: 4_000 };

  it('pasif nedenleri', () => {
    expect(lineChangeBlocker(line, 'PAID', panel())).toBeNull();
    expect(lineChangeBlocker(line, 'PAID', undefined)).toMatch(/bildirmedi/);
    expect(lineChangeBlocker(line, 'PAID', panel({ can: { ...panel().can, changeProduct: false } }))).toMatch(/fiyat değiştirme yetkisi/);
    expect(lineChangeBlocker(line, 'PAID', panel({ closingLocked: true }))).toMatch(/kasa kapanışı/);
    expect(lineChangeBlocker(line, 'PAID', panel({ editable: false }))).toMatch(/14 gün/);
    expect(lineChangeBlocker(line, 'CANCELLED', panel())).toMatch(/iptal/);
    expect(lineChangeBlocker({ ...line, paidQuantity: 1 }, 'OPEN', panel())).toMatch(/ürün bazlı ödeme/);
    expect(lineChangeBlocker({ ...line, refundedQuantity: 1 }, 'PAID', panel())).toMatch(/iade/);
  });

  it('sonuç ve stok cümleleri', () => {
    expect(changeOutcomeText(preview({}, { status: 'OPEN', outcome: 'OPEN', balanceAfter: 0 })).severity).toBe('success');
    expect(changeOutcomeText(preview({}, { status: 'OPEN', outcome: 'OPEN', balanceAfter: 500 })).text).toMatch(/kalan ₺5,00/);
    expect(changeStockText(preview({ stock: { saleDeduction: false, fromRecipe: true, toRecipe: true } }))).toMatch(/kapalı/);
    expect(changeStockText(preview({ stock: { saleDeduction: true, fromRecipe: true, toRecipe: true } }))).toMatch(/Ayran reçetesi 2 adet için düşülür/);
  });
});
