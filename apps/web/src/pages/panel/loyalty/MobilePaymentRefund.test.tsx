import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { linesAmount, PartialRefundDialog, type RefundInfo } from './MobilePaymentRefund';

const session = vi.hoisted(() => ({ api: { get: vi.fn(), post: vi.fn() }, accountId: 'a', user: { id: 'u' }, view: false }));
vi.mock('../../../lib/session', () => ({ useSession: () => session }));
const { get, post } = session.api;

const open: RefundInfo = {
  id: 'p1', amount: 10000, refundedAmount: 3000, remaining: 7000, status: 'PAID', ticket: { number: 12, status: 'OPEN' },
  modes: { amount: null, lines: null },
  lines: [{ id: 'l1', name: 'Çay', quantity: 2, total: 6000, refundable: 2 }, { id: 'l2', name: 'Kek', quantity: 1, total: 4000, refundable: 0 }],
  refunds: [{ id: 'r1', amount: 3000, reason: 'Eksik ürün', byName: 'Ayşe', ticketAction: 'REPOST', createdAt: '2026-12-21T10:00:00Z', lines: null }],
};

function mount(info: RefundInfo) {
  get.mockResolvedValue(info);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={qc}><PartialRefundDialog businessId="b1" paymentId="p1" invalidate={['mobile-payments']} onClose={vi.fn()} /></QueryClientProvider>);
}

beforeEach(() => { get.mockReset(); post.mockReset().mockResolvedValue({}); });

it('ödemedeki bahşişin hangi iadede döneceğini yazar; bahşiş yoksa yazmaz', async () => {
  mount({ ...open, tip: 500 });
  expect(await screen.findByText(/Hesabın kalanı bütünüyle iade edilirse .*5,00.* bahşiş de üyeye döner/)).toBeInTheDocument();
  cleanup();
  mount(open);
  expect(await screen.findByText(/Kalan iade edilebilir/)).toBeInTheDocument();
  expect(screen.queryByText(/bahşiş de üyeye döner/)).toBeNull();
});

describe('iadenin tekrarı ve geri dönmeyen para', () => {
  const fill = async (amount: string) => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    fireEvent.change(await dialog.findByRole('textbox', { name: 'İade tutarı (TL)' }), { target: { value: amount } });
    fireEvent.change(dialog.getByRole('textbox', { name: /İade nedeni/ }), { target: { value: 'Tekrar' } });
    return dialog.getByRole('button', { name: 'İade et' });
  };
  const sent = (i: number) => (post.mock.calls[i]![1] as { clientRequestId?: string }).clientRequestId;

  it('yanıtı kaybolan iade pencere kapanıp açılsa da aynı kimlikle, tutar değişince yeni kimlikle gider', async () => {
    post.mockRejectedValue(new ApiError(0, 'Bağlantı koptu'));
    mount({ ...open, acceptsRequestId: true });
    fireEvent.click(await fill('11'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/ikinci kez iade edilmez/)).toBeInTheDocument();
    cleanup();
    mount({ ...open, acceptsRequestId: true });
    fireEvent.click(await fill('11'));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(sent(0)).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent(1)).toBe(sent(0));
    const go = await fill('12');
    await waitFor(() => expect(go).toBeEnabled());
    fireEvent.click(go);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(3));
    expect(sent(2)).not.toBe(sent(0));
  });

  it('sunucu önceki iadeyi döndürürse yeni iade yapılmış gibi yazılmaz; sonraki iade yeni kimlikle gider', async () => {
    post.mockRejectedValueOnce(new ApiError(0, 'Bağlantı koptu')).mockResolvedValueOnce({ duplicate: true, refund: { status: 'DONE' } }).mockResolvedValue({ refund: { status: 'DONE' } });
    mount({ ...open, acceptsRequestId: true });
    const press = async (n: number) => {
      const go = await fill('14');
      await waitFor(() => expect(go).toBeEnabled());
      fireEvent.click(go);
      await waitFor(() => expect(post).toHaveBeenCalledTimes(n));
    };
    await press(1);
    await screen.findByText(/ikinci kez iade edilmez/);
    await press(2);
    expect(await screen.findByText('Bu istek daha önce alınmıştı, ikinci kez yapılmadı.')).toBeInTheDocument();
    expect(screen.queryByText('Kısmi iade yapıldı.')).toBeNull();
    await press(3);
    expect(await screen.findByText('Kısmi iade yapıldı.')).toBeInTheDocument();
    expect(sent(1)).toBe(sent(0));
    expect(sent(2)).not.toBe(sent(0));
  });

  it('kesin ret kimliği bırakır; aynı iade yeni kimlikle denenir', async () => {
    post.mockRejectedValue(new ApiError(409, 'Kart kapalı', 'REFUND_FAILED'));
    mount({ ...open, acceptsRequestId: true });
    const go = await fill('13');
    fireEvent.click(go);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(go).toBeEnabled());
    fireEvent.click(go);
    await waitFor(() => expect(post).toHaveBeenCalledTimes(2));
    expect(sent(1)).not.toBe(sent(0));
  });

  it('para dönmeyen iade nedeniyle yazılır ve yeniden denenir', async () => {
    mount({ ...open, acceptsRequestId: true, refunds: [{ ...open.refunds[0]!, status: 'FAILED', error: 'Kart kapalı' }] });
    expect(await screen.findByText(/Para geri dönmedi: Kart kapalı/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /iadesini yeniden dene/ }));
    await waitFor(() => expect(post).toHaveBeenCalledWith('/mobile-admin/payments/p1/refunds/r1/retry', { businessId: 'b1' }));
  });

  it('süren iadede yeni iade kapalıdır', async () => {
    mount({ ...open, refunds: [{ ...open.refunds[0]!, status: 'PENDING' }] });
    const go = await fill('5');
    expect(screen.getByText(/Ödeme kuruluşu yanıt verince tamamlanır/)).toBeInTheDocument();
    expect(go).toBeDisabled();
  });
});

describe('k4-sadakat 6 · kısmi iade penceresi', () => {
  it('kalan tutarı ve geçmişi gösterir, kalanı aşan tutarı göndermez, tutarla iade eder', async () => {
    mount(open);
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    expect(await dialog.findByText(/Kalan iade edilebilir/)).toHaveTextContent('70');
    expect(dialog.getByText(/Eksik ürün/)).toBeInTheDocument();
    const go = dialog.getByRole('button', { name: 'İade et' });
    fireEvent.change(dialog.getByRole('textbox', { name: 'İade tutarı (TL)' }), { target: { value: '80' } });
    fireEvent.change(dialog.getByRole('textbox', { name: /İade nedeni/ }), { target: { value: 'Fazla' } });
    expect(dialog.getAllByText('Kalan iade edilebilir tutarı aşıyor.').length).toBeGreaterThan(0);
    expect(go).toBeDisabled();
    fireEvent.change(dialog.getByRole('textbox', { name: 'İade tutarı (TL)' }), { target: { value: '25,50' } });
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/mobile-admin/payments/p1/refunds', { businessId: 'b1', amount: 2550, reason: 'Fazla' }));
  });

  it('neden yazılmadan göndermez; kalem seçiminde yalnız iade edilebilir kalemler ve seçilen tutar', async () => {
    mount(open);
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    fireEvent.click(await dialog.findByRole('radio', { name: 'Kalem' }));
    expect(dialog.queryByRole('spinbutton', { name: 'Kek iade adedi' })).toBeNull();
    fireEvent.change(dialog.getByRole('spinbutton', { name: 'Çay iade adedi' }), { target: { value: '1' } });
    expect(dialog.getByText(/Seçilen tutar/)).toHaveTextContent('30');
    const go = dialog.getByRole('button', { name: 'İade et' });
    expect(go).toBeDisabled();
    fireEvent.change(dialog.getByRole('textbox', { name: /İade nedeni/ }), { target: { value: 'Soğuk' } });
    fireEvent.click(go);
    await waitFor(() => expect(post).toHaveBeenCalledWith('/mobile-admin/payments/p1/refunds', { businessId: 'b1', lines: [{ lineId: 'l1', quantity: 1 }], reason: 'Soğuk' }));
  });

  it('kapalı adisyonda tutar kapalı, kalem seçimine geçer; gel-al gerekçesi gösterilir', async () => {
    mount({ ...open, ticket: { number: 3, status: 'PAID' }, modes: { amount: 'Adisyon kapandı: kapalı adisyonda tutarla iade yapılmaz; kalem seçin.', lines: null } });
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    expect(await dialog.findByRole('radio', { name: 'Tutar' })).toBeDisabled();
    expect(dialog.getByRole('radio', { name: 'Kalem' })).toBeChecked();
    expect(dialog.getByRole('spinbutton', { name: 'Çay iade adedi' })).toBeInTheDocument();
  });

  it('kısmi iade yapılamayan ödemede sunucunun gerekçesini yazar, gönderme düğmesi kapalı', async () => {
    const why = 'Uygulama siparişinde kısmi iade yapılmaz: siparişi paket panosunda iptal edip tam iade yapın.';
    mount({ ...open, ticket: null, lines: [], modes: { amount: why, lines: why } });
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    expect(await dialog.findByText(why)).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'İade et' })).toBeDisabled();
  });

  it('puanla ödenen payı olan kalem seçilemez: payı ve kasadan iade edileceği yazar', async () => {
    mount({ ...open, ticket: { number: 3, status: 'PAID' }, modes: { amount: 'Kalem seçin.', lines: null }, lines: [{ ...open.lines[0], points: 1500 }, { ...open.lines[1], refundable: 1, points: 0 }] });
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    expect(await dialog.findByText('₺15,00 puan dahil')).toBeInTheDocument();
    expect(dialog.getByRole('spinbutton', { name: 'Çay iade adedi' })).toBeDisabled();
    expect(dialog.getByRole('spinbutton', { name: 'Kek iade adedi' })).toBeEnabled();
    expect(dialog.getByText('Puanla ödenen ürünün iadesini kasadan, adisyondan yapın. Puan üyeye puan olarak döner, para olarak verilmez.')).toBeInTheDocument();
  });

  it('sunucu karışık ödeme derse nedeni ve yapılacak işi düz sözle yazar', async () => {
    post.mockRejectedValue(new ApiError(409, 'Adisyonda uygulama ödemesinden sonra başka ödemeler var.', 'MOBILE_REFUND_MIXED'));
    mount({ ...open, ticket: { number: 3, status: 'PAID' }, modes: { amount: 'Kalem seçin.', lines: null } });
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    fireEvent.change(await dialog.findByRole('spinbutton', { name: 'Çay iade adedi' }), { target: { value: '1' } });
    fireEvent.change(dialog.getByRole('textbox', { name: /İade nedeni/ }), { target: { value: 'Soğuk' } });
    fireEvent.click(dialog.getByRole('button', { name: 'İade et' }));
    expect(await dialog.findByText('Bu adisyonda puan ya da başka bir ödeme daha var. İadeyi kasadan, adisyondan yapın.')).toBeInTheDocument();
  });

  it('sunucu ikinci onay isterse onay penceresi açılır; aynı iade PIN ile yeniden gider', async () => {
    mount(open);
    post.mockRejectedValueOnce(new ApiError(403, 'İade için yönetici onayı gerekli.', 'POS_APPROVAL_REQUIRED', { action: 'REFUND', actionLabel: 'İade', amount: 2550, reasons: ['RULE'], details: ['İşletme kuralı: 20,00 ₺ ve üstü onay ister.'], approvers: [{ membershipId: 'm2', name: 'Banu Yönetici' }] }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Kısmi iade' }));
    fireEvent.change(await dialog.findByRole('textbox', { name: 'İade tutarı (TL)' }), { target: { value: '25,50' } });
    fireEvent.change(dialog.getByRole('textbox', { name: /İade nedeni/ }), { target: { value: 'Fazla' } });
    fireEvent.click(dialog.getByRole('button', { name: 'İade et' }));
    const ask = within(await screen.findByRole('dialog', { name: 'Yönetici onayı' }));
    expect(ask.getByText(/20,00 ₺ ve üstü onay ister/)).toBeInTheDocument();
    expect(ask.queryByRole('button', { name: 'Uzaktan onay iste' })).toBeNull();
    for (const k of '9753') fireEvent.click(ask.getByRole('button', { name: k }));
    fireEvent.click(ask.getByRole('button', { name: 'Onayla' }));
    await waitFor(() => expect(post).toHaveBeenLastCalledWith('/mobile-admin/payments/p1/refunds', { businessId: 'b1', amount: 2550, reason: 'Fazla', approval: { membershipId: 'm2', pin: '9753' } }));
    expect(await screen.findByText('Kısmi iade yapıldı.')).toBeInTheDocument();
  });

  it('kalem tutarı sunucuyla aynı biçimde (adet payı, kuruşa yuvarlanır)', () => {
    expect(linesAmount([{ id: 'x', name: 'X', quantity: 3, total: 1000, refundable: 3 }], { x: 1 })).toBe(333);
  });
});
