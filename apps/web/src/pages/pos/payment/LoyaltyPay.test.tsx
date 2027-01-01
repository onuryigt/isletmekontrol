import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { LoyaltyPay } from './LoyaltyPay';

const quote = { ticketId: 'tk', member: { balance: 1500 }, program: { type: 'POINTS' },
  canPay: true, remaining: 3000, suggestedAmount: 1500 };
function mount(loadQuote: () => Promise<unknown>, selectedLineIds?: string[]) {
  const pay = vi.fn().mockResolvedValue(undefined);
  render(<LoyaltyPay ticketId="tk" customer="Üye" amount={2000} onPay={pay} onClose={vi.fn()} loadQuote={loadQuote} selectedLineIds={selectedLineIds} />);
  return pay;
}
const submit = () => screen.getByRole('button', { name: /puanla öde$/ });

describe('Puan tahsilatı', () => {
  it('işletmenin kendi kademesi ve üst kademeye kalan harcama yazılır', async () => {
    mount(async () => ({ ...quote, tier: null, memberTier: { name: 'Müdavim', rateBp: 500, spend: 80000, resetMonths: 12, next: { name: 'Yıldız', threshold: 100000, left: 20000 } } }));
    expect(await screen.findByText(/Yıldız için ₺200,00 harcama kaldı/)).toHaveTextContent('Müdavim');
    cleanup();
    mount(async () => ({ ...quote, tier: null, memberTier: { name: 'Yıldız', rateBp: 700, spend: 180000, resetMonths: null, next: null } }));
    expect(await screen.findByText(/En üst kademe/)).toHaveTextContent('Yıldız');
  });
  it('geç gelen bakiye elle yazılan tutarı değiştirmez', async () => {
    let resolve!: (value: unknown) => void;
    const pay = mount(() => new Promise(done => { resolve = done; }));
    expect(submit()).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Puanla ödenecek tutar'), { target: { value: '4,25' } });
    await act(async () => resolve(quote));
    await act(async () => { fireEvent.click(submit()); });
    expect(pay).toHaveBeenCalledWith({ amount: 425 });
  });
  it('ödül listesi geç gelirse elle girilen tutarı farklı bir ürüne aktarmaz', async () => {
    let resolve!: (value: unknown) => void;
    const pay = mount(() => new Promise(done => { resolve = done; }));
    fireEvent.change(screen.getByLabelText('Puanla ödenecek tutar'), { target: { value: '4,25' } });
    await act(async () => resolve({ ...quote, rewards: [{ lineId: 'a', name: 'Su', amount: 500, cost: 10 }] }));
    expect(submit()).toBeDisabled();
    expect(screen.getByRole('button', { name: /Su/ })).toHaveAttribute('aria-pressed', 'false');
    expect(pay).not.toHaveBeenCalled();
  });
  it.each([{ ...quote, rewards: [null] }, { ...quote, ticketId: 'other' }, {}, null, { ...quote, canPay: undefined }])('geçersiz veya başka adisyona ait yanıt ödeme açmaz %j', async value => {
    const pay = mount(async () => value);
    expect(await screen.findByText(/Sadakat bilgisi alınamadı/)).toBeVisible();
    expect(submit()).toBeDisabled();
    expect(pay).not.toHaveBeenCalled();
  });
  it('açan düğmeye ikinci dokunuş pencereyi kapatmaz, biraz sonra dışına dokunmak kapatır', async () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      render(<LoyaltyPay ticketId="tk" customer="Üye" amount={2000} onPay={vi.fn()} onClose={onClose} loadQuote={async () => quote} />);
      const outside = screen.getByRole('dialog').parentElement!;
      const tap = () => { fireEvent.mouseDown(outside); fireEvent.click(outside); };
      tap();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(800); });
      tap();
      expect(onClose).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('açan düğmeye ikinci dokunuş Vazgeç ya da ödeme düğmesine denk gelirse sayılmaz', async () => {
    vi.useFakeTimers();
    try {
      const onClose = vi.fn();
      const pay = vi.fn().mockResolvedValue(undefined);
      render(<LoyaltyPay ticketId="tk" customer="Üye" amount={2000} onPay={pay} onClose={onClose} loadQuote={async () => quote} />);
      await act(async () => {});
      const tap = async (el: HTMLElement) => { await act(async () => { fireEvent.pointerDown(el); fireEvent.click(el, { detail: 1 }); }); };
      const cancel = screen.getByRole('button', { name: 'Vazgeç' });
      expect(submit()).toBeEnabled();
      await tap(submit());
      await tap(cancel);
      expect(pay).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(800); });
      await tap(submit());
      expect(pay).toHaveBeenCalledOnce();
      await tap(cancel);
      expect(onClose).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
  });
  it('yenilenen kalan tutar aşılamaz', async () => {
    mount(async () => ({ ...quote, remaining: 500, suggestedAmount: 500 }));
    await waitFor(() => expect(submit()).toBeEnabled());
    fireEvent.change(screen.getByLabelText('Puanla ödenecek tutar'), { target: { value: '5,01' } });
    expect(submit()).toBeDisabled();
  });
  it('yalnız seçilen ürünlerden tutara sığan ödülü önerir', async () => {
    const pay = mount(async () => ({ ...quote, rewards: [
      { lineId: 'a', name: 'Su', amount: 500, cost: 10 },
      { lineId: 'b', name: 'Kahve', amount: 2300, cost: 20 },
      { lineId: 'c', name: 'Çay', amount: 700, cost: 15 },
    ] }), ['b', 'c']);
    expect(await screen.findByRole('button', { name: /Çay/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Su/ })).toBeDisabled();
    await act(async () => { fireEvent.click(submit()); });
    expect(pay).toHaveBeenCalledWith({ lineId: 'c', amount: 700 });
  });
});
