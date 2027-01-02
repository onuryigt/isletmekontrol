import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { refundDestination, refundPreview } from './refundPreview';
import type { Ticket, TicketPayment } from '../../../lib/pos';
import { RefundDialog } from './RefundDialog';

const ticket = { currency: 'TRY', number: 12, total: 1500, refundableTotal: 0, lines: [], refunds: [] } as unknown as Ticket;

describe('kısmi iadede servis ücreti', () => {
  const line = (id: string, over: object = {}) => ({ id, name: id, quantity: 2, total: 2000, netTotal: 2000, refundedQuantity: 0, ...over });
  const pick = async (name: string) => {
    await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
    await userEvent.click(screen.getByRole('button', { name: new RegExp(`${name} iade adedi.*(artır|ekle)`, 'i') }));
  };
  const show = (over: object) => render(<RefundDialog ticket={{ ...ticket, total: 4400, refundableTotal: 4400, serviceChargeTotal: 400, ...over } as Ticket} reasons={['Hata']} onSubmit={vi.fn()} onClose={() => {}} />);

  it('servis geri verilmiyorsa tek cümleyle söyler; tam iadede söylemez', async () => {
    show({ lines: [line('Çay'), line('Kek')] });
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
    await pick('Çay');
    expect(screen.getByText('Bu iadede servis ücreti geri verilmez.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /İade et/ })).toHaveTextContent('₺10,00');
  });

  it('servis payı dönüyorsa tutara eklenir, cümle çıkmaz', async () => {
    show({ refundableService: 400, lines: [line('Çay', { refundable: { quantity: 2, amount: 2000, service: 200 } }), line('Kek', { refundable: { quantity: 2, amount: 2000, service: 200 } })] });
    await pick('Çay');
    expect(screen.getByRole('button', { name: /İade et/ })).toHaveTextContent('₺11,00');
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
  });

  it('servis ücreti olmayan adisyonda cümle çıkmaz', async () => {
    show({ total: 4000, refundableTotal: 4000, serviceChargeTotal: 0, lines: [line('Çay'), line('Kek')] });
    await pick('Çay');
    expect(screen.queryByText('Bu iadede servis ücreti geri verilmez.')).not.toBeInTheDocument();
  });
});

it('aynı adlı iki satırda seçenek yazar; kalem belli değilse hiçbiri seçili gelmez', async () => {
  const line = (id: string, option: string) => ({ id, name: 'Kahve', quantity: 1, total: 1000, netTotal: 1000, children: [{ id: id + 'c', name: option, children: [] }] });
  render(<RefundDialog pick={[]} ticket={{ ...ticket, total: 2000, refundableTotal: 2000, lines: [line('a', 'Büyük'), line('b', 'Küçük')] } as unknown as Ticket} reasons={['Hata']} onSubmit={vi.fn()} onClose={() => {}} />);
  expect(screen.getByRole('button', { name: 'Kalem seç' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Büyük')).toBeInTheDocument();
  expect(screen.getByText('Küçük')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /İade et/ })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /Kahve \(Küçük\) iade adedi.*(artır|ekle)/i }));
  expect(screen.getByRole('button', { name: /İade et/ })).toHaveTextContent('₺10,00');
});

describe('iade denemeleri', () => {
  it('bekleyen cihaz iadesinin tutarını gösterir ve tekrar göndermeyi engeller', async () => {
    const submit = vi.fn();
    render(<RefundDialog ticket={{ ...ticket, refundAttempts: [{ id: 'a', seq: 1, amount: 1500, status: 'PENDING' }] }} reasons={['Hata']} onSubmit={submit} onClose={() => {}} />);
    expect(screen.getByText(/iade işlemi bekliyor/)).toHaveTextContent('₺15,00');
    expect(screen.getByText(/Tekrar göndermeyin/)).toHaveTextContent('cihazı kontrol edin');
    expect(screen.queryByText('İade edilecek tutar')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('radio', { name: 'Hata' }));
    expect(screen.getByRole('button', { name: 'İade bekliyor' })).toBeDisabled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('reddedilen denemeyi tutarıyla açıklar', () => {
    render(<RefundDialog ticket={{ ...ticket, refundableTotal: 1500, refundAttempts: [{ id: 'a', seq: 1, amount: 1500, status: 'FAILED' }] }} reasons={[]} onSubmit={vi.fn()} onClose={() => {}} />);
    expect(screen.getByText(/iade cihaz tarafından reddedildi/)).toHaveTextContent('₺15,00');
    expect(screen.getByRole('button', { name: /İade et/ })).toBeEnabled();
  });
});

describe('İade dağılımı', () => {
  const cash = { id: 'a', kind: 'CASH', amount: 10000, refundedAmount: 0, status: 'SUCCESS', createdAt: '2026-12-22T12:00:00Z' } as TicketPayment;
  const card = { ...cash, id: 'b', kind: 'CARD', amount: 6000, refundedAmount: 1000, source: 'TERMINAL', cardLast4: '1234', createdAt: '2026-12-22T12:02:00Z' } as TicketPayment;
  const mixed = { ...ticket, total: 16000, refundedTotal: 1000, refundableTotal: 15000, payments: [card, cash] };
  it.each(['tutar', 'hata'])('geciken %s sebep seçimini korur ve seçimin altında görünür', async durum => {
    let finish!: (result: unknown) => void;
    const response = new Promise<unknown>(resolve => { finish = resolve; });
    const submit = vi.fn();
    const food = { id: 'food', name: 'Tost', quantity: 2, total: 14000 } as Ticket['lines'][number];
    render(<RefundDialog ticket={{ ...mixed, version: 3, lines: [food] }} reasons={['Hata']}
      loadPreview={() => response} onSubmit={submit} onClose={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
    await userEvent.click(screen.getByRole('button', { name: 'Tost iade adedi artır' }));
    const reason = screen.getByRole('radio', { name: 'Hata' });
    await userEvent.click(reason);
    expect(screen.getByRole('button', { name: /Hesaplanıyor/ })).toBeDisabled();
    await act(async () => {
      finish(durum === 'hata' ? {} : {
        version: 3, kind: 'PARTIAL', amount: 7000, service: 0,
        lines: [{ lineId: 'food', quantity: 1, amount: 7000, service: 0 }],
        payments: [{ paymentId: 'a', kind: 'CASH', amount: 7000 }],
      });
      await response;
    });
    const details = durum === 'hata'
      ? await screen.findByText(/İade tutarı doğrulanamadı/)
      : await screen.findByRole('region', { name: 'İade dağılımı' });
    expect(reason.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Hata' })).toBe(reason);
    expect(reason).toHaveAttribute('aria-checked', 'true');
    expect(submit).not.toHaveBeenCalled();
  });

  it('tam ve kısmi iade arasında dağılımı yeniden hesaplar, seçim ödeme göndermez', async () => {
    const submit = vi.fn();
    render(<RefundDialog ticket={{ ...mixed, lines: [{ id: 'food', name: 'Tost', quantity: 1, total: 7000 } as Ticket['lines'][number]] }} reasons={['Hata']} onSubmit={submit} onClose={() => {}} />);
    const preview = () => screen.getByRole('region', { name: 'İade dağılımı' });
    expect(preview()).toHaveTextContent('Nakit₺100,00');
    expect(preview()).toHaveTextContent('Kart •••• 1234₺50,00');
    expect(preview()).toHaveTextContent('Cihaz onayını bekleyin');
    await userEvent.click(screen.getByRole('button', { name: 'Kalem seç' }));
    expect(screen.queryByRole('region', { name: 'İade dağılımı' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Tost iade adedi artır' }));
    expect(preview()).toHaveTextContent('Kart •••• 1234₺50,00Nakit₺20,00');
    expect(submit).not.toHaveBeenCalled();
  });

  it('ödeme sırasını tarihten alır, tahsil edilmeyen satırları atlar', () => {
    const ignored: TicketPayment[] = [{ ...cash, kind: 'STAFF_POINTS' }, { ...cash, kind: 'UNPAID' }, { ...cash, status: 'VOIDED' }, { ...cash, status: 'PENDING' }];
    expect(refundPreview({ ...mixed, payments: [...ignored, card, cash] }, 5001)).toEqual([{ payment: card, amount: 5000 }, { payment: cash, amount: 1 }]);
    expect(refundPreview(mixed, 1)).toEqual([{ payment: card, amount: 1 }]);
  });

  it('belirsiz sıra, eksik tahsilat, ödül veya bozuk kuruş için dağılım uydurmaz', () => {
    for (const row of [{ ...card, createdAt: cash.createdAt }, { ...card, createdAt: '' }, { ...card, kind: 'LOYALTY' as const }, { ...card, amount: 1.5 }, { ...card, refundedAmount: -1 }, { ...card, id: cash.id }]) {
      expect(refundPreview({ ...mixed, payments: [row, cash] }, 5000)).toBeNull();
    }
    expect(refundPreview({ ...mixed, payments: [cash] }, 5000)).toBeNull();
    expect(refundPreview(mixed, 15001)).toBeNull();
    expect(refundPreview({ ...mixed, payments: [cash, { ...card, kind: 'LOYALTY' }] }, 15000)).toHaveLength(2);
  });

  it('yalnız son dört haneyi gösterir, cari ve QR iadelerini ayırır', () => {
    expect(refundDestination({ ...card, cardLast4: '12345678' })).toBe('Kart');
    expect(refundDestination({ ...card, source: 'QR' })).toBe('Banka QR');
    expect(refundDestination({ ...card, kind: 'ACCOUNT', partyName: 'Deniz' })).toBe('Cari hesap · Deniz');
  });

  it('manuel kartta otomatik aktarım sözü vermez', () => {
    render(<RefundDialog ticket={{ ...mixed, payments: [cash, { ...card, source: 'MANUAL' }] }} reasons={[]} onSubmit={vi.fn()} onClose={() => {}} />);
    expect(screen.getByText(/ayrıca doğrulayın/)).toBeVisible();
    expect(screen.queryByText(/Cihaz onayını/)).toBeNull();
  });
});

it.each([['EUR', '€15,00'], [undefined, '15,00'], ['?', '15,00']] as const)('iade yalnız satışın kayıtlı birimini gösterir (%s)', (currency, label) => {
  render(<RefundDialog ticket={{ ...ticket, currency, refundableTotal: 1500 }} reasons={['Hata']} onSubmit={vi.fn()} onClose={() => {}} />);
  const dialog = screen.getByRole('dialog');
  expect(dialog).not.toHaveTextContent('₺');
  expect(screen.getByRole('button', { name: 'İade et · ' + label })).toBeVisible();
  expect(dialog).toHaveTextContent('Toplam ' + label);
});
